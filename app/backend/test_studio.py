import asyncio
import base64
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from services import studio_crypto as vault
from services.studio_limits import Busy, claim, release, conversations, generations, run_model


class StorageTests(unittest.TestCase):
    def setUp(self):
        key = base64.b64encode(os.urandom(32)).decode()
        env = patch.dict(os.environ, SUPPORT_WORKSPACE_V2_KEY=key)
        env.start()
        self.addCleanup(env.stop)
        vault.cipher.cache_clear()
        self.addCleanup(vault.cipher.cache_clear)

    def test_migration_roundtrip(self):
        space = SimpleNamespace(owner_hash='test', scenario='资产场景', faq='登记流程',
                                settings_json='{"config":{"title":"资产客服"}}')
        turn = SimpleNamespace(request_key='request:1', question='登记流程是什么', answer='提交表单')
        for _ in range(2):
            self.assertEqual(vault.read_state(space)['config']['title'], '资产客服')
            self.assertEqual(vault.read_turn(turn), dict(question='登记流程是什么', answer='提交表单', uid='1'))
            self.assertEqual(vault.unseal(space.faq, 'test:faq'), '登记流程')
            self.assertEqual(vault.unseal(space.scenario, 'test:scenario'), '资产场景')
            for value in (space.scenario, space.faq, space.settings_json, turn.question, turn.answer):
                self.assertTrue(value.startswith(vault.PREFIX))

    def test_random_nonce_and_binding(self):
        value = vault.seal('您好', 'a')
        self.assertNotEqual(value, vault.seal('您好', 'a'))
        with self.assertRaises(vault.DataUnavailable):
            vault.unseal(value, 'b')

    def test_key_encodings(self):
        key = os.urandom(32)
        value = base64.urlsafe_b64encode(key).decode().rstrip('=')
        os.environ['SUPPORT_WORKSPACE_V2_KEY'] = value
        payload = vault.seal('历史会话', 'test')
        vault.cipher.cache_clear()
        os.environ['SUPPORT_WORKSPACE_V2_KEY'] = key.hex()
        self.assertEqual(vault.unseal(payload, 'test'), '历史会话')

    def test_missing_key(self):
        os.environ.pop('SUPPORT_WORKSPACE_V2_KEY')
        with self.assertRaises(vault.DataUnavailable):
            vault.seal('数据', '场景')


class ConcurrentTests(unittest.IsolatedAsyncioTestCase):
    async def test_limits(self):
        gate = asyncio.Event()
        async def work(pool):
            async with pool.slot():
                await gate.wait()
        running = [asyncio.create_task(work(pool)) for pool in (generations, conversations)
                   for _ in range(pool.limit)]
        await asyncio.sleep(0)
        self.assertEqual((generations.used, conversations.used), (4, 8))
        for pool in (generations, conversations):
            with self.assertRaises(Busy):
                await work(pool)
        gate.set()
        await asyncio.gather(*running)
        self.assertEqual((generations.used, conversations.used), (0, 0))

    async def test_failure_and_lease(self):
        async def broken():
            raise RuntimeError('内部错误')
        async with generations.slot():
            self.assertIsNone((await run_model(broken()))[0])
        self.assertEqual(generations.used, 0)
        first, second = {}, {}
        ticket = claim(first)
        with self.assertRaises(Busy):
            claim(first)
        claim(second)
        release(first, ticket)
        self.assertTrue(claim(first))
