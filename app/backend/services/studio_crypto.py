"""工作区字段加密。版本与盐随密文保存，旧密钥仅用于只读访问。"""
import base64
import json
import os
from functools import lru_cache

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

PREFIX = 'studio:v2:'
LEGACY = 'studio:v1:'
PASSWORD = PREFIX + 'scrypt1:'
_WRITE_SALT = os.urandom(16)


class DataUnavailable(Exception):
    pass


class KeyUnavailable(DataUnavailable):
    pass


def raw_key(encoded):
    try:
        if len(encoded) == 64:
            key = bytes.fromhex(encoded)
        elif len(encoded) == 32:
            key = encoded.encode('ascii')
        else:
            key = base64.b64decode(encoded + '=' * (-len(encoded) % 4), altchars=b'-_', validate=True)
    except ValueError:
        return None
    return key if len(key) == 32 else None


@lru_cache(maxsize=16)
def _derive(secret, salt):
    return AESGCM(Scrypt(salt=salt, length=32, n=2**15, r=8, p=3).derive(secret.encode('utf-8')))


@lru_cache(maxsize=1)
def cipher():
    secret = os.environ.get('SUPPORT_WORKSPACE_V2_KEY', '')
    if not secret.strip():
        raise KeyUnavailable('新版工作区密钥尚未加载，请检查服务端配置')
    key = raw_key(secret.strip())
    return (AESGCM(key), None) if key else (_derive(secret, _WRITE_SALT), _WRITE_SALT)


def seal(value, context):
    aes, salt = cipher()
    nonce = os.urandom(12)
    payload = aes.encrypt(nonce, value.encode(), context.encode())
    header = PASSWORD if salt else PREFIX
    return header + base64.b64encode((salt or b'') + nonce + payload).decode('ascii')


def _open(aes, raw, context):
    try:
        return aes.decrypt(raw[:12], raw[12:], context.encode()).decode()
    except (InvalidTag, ValueError, OverflowError) as exc:
        raise DataUnavailable() from exc


def _decode(value, prefix):
    if not value.startswith(prefix):
        raise DataUnavailable()
    try:
        return base64.b64decode(value[len(prefix):], validate=True)
    except ValueError as exc:
        raise DataUnavailable() from exc


def unseal(value, context):
    aes, salt = cipher()
    if value.startswith(PASSWORD):
        raw = _decode(value, PASSWORD)
        if len(raw) < 44 or salt is None:
            raise DataUnavailable()
        if raw[:16] != salt:
            aes = _derive(os.environ['SUPPORT_WORKSPACE_V2_KEY'], raw[:16])
        return _open(aes, raw[16:], context)
    if salt is not None:
        raise DataUnavailable()
    return _open(aes, _decode(value, PREFIX), context)


def open_legacy(value, context):
    key = raw_key(os.environ.get('SUPPORT_DATA_KEY', '').strip())
    if not key:
        raise KeyUnavailable('旧工作区需要原始 32 字节密钥。新密码不能解密旧数据，原记录未修改。')
    return _open(AESGCM(key), _decode(value, LEGACY), context)


def save_state(space, state):
    space.settings_json = seal(json.dumps(state, ensure_ascii=False), space.owner_hash + ':settings')


def save_draft(space, scenario, faq):
    space.scenario = seal(scenario, space.owner_hash + ':scenario')
    space.faq = seal(faq, space.owner_hash + ':faq')


def read_state(space):
    raw = space.settings_json
    if raw.startswith(PREFIX):
        return json.loads(unseal(raw, space.owner_hash + ':settings'))
    if raw.startswith('studio:'):
        raise DataUnavailable()
    state = json.loads(raw)
    if not isinstance(state, dict) or not isinstance(state.get('config'), dict):
        raise DataUnavailable()
    save_draft(space, space.scenario, space.faq)
    save_state(space, state)
    return state


def read_turn(turn):
    key = turn.request_key
    if not turn.question.startswith(PREFIX):
        if turn.question.startswith('studio:'):
            raise DataUnavailable()
        turn.question = seal(turn.question, key + ':question')
        if turn.answer:
            turn.answer = seal(turn.answer, key + ':answer')
    return dict(uid=key.split(':')[-1], question=unseal(turn.question, key + ':question'),
                answer=unseal(turn.answer, key + ':answer') if turn.answer else '')
