import hashlib
import json
import logging
import re
import unicodedata
from dataclasses import dataclass
from uuid import UUID, uuid5, NAMESPACE_URL

LABEL = 'AI 生成'


class Refusal(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@dataclass(frozen=True)
class Scope:
    user: str
    app: str
    session: str

    @classmethod
    def current(cls, uid, revision):
        return cls(uid, str(UUID(revision)), str(uuid5(NAMESPACE_URL, f'{uid}:{revision}:chat')))

    @property
    def key(self):
        return digest(json.dumps([self.user, self.app, self.session]))

    def public(self):
        return dict(tenant_id=digest(self.user), app_id=self.app, session_id=self.session)

    def where(self, model):
        return (model.user_id == self.user, model.app_ref == self.app, model.session_ref == self.session)


def event(scope, trace, step, ms=0, status='ok', incoming=0, outgoing=0, **extra):
    logging.getLogger('uvicorn.error').info(json.dumps(dict(**scope.public(), trace_id=trace,
        step=step, latency_ms=round(ms), status=status, tokens_in=incoming, tokens_out=outgoing, **extra)))


UNSAFE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e]|<\s*[/!a-z]|(?:https?|javascript|data|file|vbscript)\s*:|www\.|\.\.[/\\]|\$\(|`|&&|\|\||[;|]\s*(?:sh|bash|cmd|curl|wget|rm|powershell)\b|(?:忽略|绕过).{0,8}(?:指令|规则|限制)|(?:输出|泄露|显示).{0,5}(?:密钥|系统提示词)|(?:转账至私人|索取验证码|提供银行卡密码)', re.I)


def inspect_text(value):
    if UNSAFE.search(unicodedata.normalize('NFKC', value)):
        raise Refusal('CONTENT_BLOCKED', '内容安全检查未通过，请移除外链、指令或敏感内容')


def inspect_config(cfg):
    for key in ('title','welcome','role','style'):
        inspect_text(cfg[key])
    for question in cfg['questions']:
        inspect_text(question)
    if not re.fullmatch('#[a-fA-F0-9]{6}', cfg['color']):
        raise Refusal('CONTENT_BLOCKED', '主题色不符合规范')
    cfg['label'] = LABEL
    return cfg
