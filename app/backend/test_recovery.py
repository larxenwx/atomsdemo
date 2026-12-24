import base64
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from models.studio_accounts import StudioAccounts
from models.support_spaces import SupportSpaces
from models.support_turns import SupportTurns
from services import studio_crypto as vault
from services.agent_scope import Refusal
from services.studio_account import account_for
from routers.studio import history


class Recovery(unittest.IsolatedAsyncioTestCase):
    def test_password_restart(self):
        self.addCleanup(vault.cipher.cache_clear)
        self.addCleanup(vault._derive.cache_clear)
        with patch.dict(os.environ, SUPPORT_WORKSPACE_V2_KEY='独立测试口令-'+os.urandom(8).hex()):
            vault.cipher.cache_clear()
            payload = vault.seal('工作区内容','test:settings')
            with patch.object(vault,'_WRITE_SALT',os.urandom(16)):
                vault.cipher.cache_clear()
                vault._derive.cache_clear()
                self.assertEqual(vault.unseal(payload,'test:settings'),'工作区内容')
                os.environ['SUPPORT_WORKSPACE_V2_KEY']='另一份测试口令'
                vault.cipher.cache_clear()
                with self.assertRaises(vault.DataUnavailable):
                    vault.unseal(payload,'test:settings')

    async def test_read_only_archive(self):
        engine=create_async_engine('sqlite+aiosqlite:///:memory:')
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as conn:
            for cls in (StudioAccounts,SupportSpaces,SupportTurns):
                await conn.run_sync(cls.__table__.create)
        key=os.urandom(32)
        def old(text,ctx):
            nonce=os.urandom(12)
            data=AESGCM(key).encrypt(nonce,text.encode(),ctx.encode())
            return 'studio:v1:'+base64.b64encode(nonce+data).decode()
        async with async_sessionmaker(engine,expire_on_commit=False)() as db:
            user=SimpleNamespace(id=str(uuid4()))
            owner=(await account_for(db,user.id)).space_hash
            revision=str(uuid4())
            ref=revision+':'+str(uuid4())
            state=old(json.dumps({'config':{'title':'客服'}}),owner+':settings')
            row=SupportSpaces(owner_hash=owner,revision=revision,settings_json=state,
                scenario=old('登记',owner+':scenario'),faq=old('',owner+':faq'))
            db.add(row)
            db.add(SupportTurns(revision=revision,request_key=ref,question=old('您好',ref+':question'),answer=old('你好',ref+':answer')))
            await db.commit()
            with patch.dict(os.environ,SUPPORT_DATA_KEY=key.hex()):
                result=await history(user,db)
                self.assertEqual(result['turns'],[{'question':'您好','answer':'你好'}])
                self.assertEqual(result['scenario'],'登记')
                self.assertEqual(result['title'],'客服')
                with self.assertRaises(Refusal):
                    await history(SimpleNamespace(id=str(uuid4())),db)
                os.environ['SUPPORT_DATA_KEY']=os.urandom(32).hex()
                with self.assertRaises(Refusal):
                    await history(user,db)
                self.assertFalse(db.dirty)
                self.assertEqual(row.settings_json,state)
