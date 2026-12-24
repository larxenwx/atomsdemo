"""只读打开当前登录账号原绑定的应用及其消息，不写入当前工作区。"""
import json
from sqlalchemy import select
from models.studio_accounts import StudioAccounts
from models.support_spaces import SupportSpaces
from models.support_turns import SupportTurns
from services.agent_scope import Scope, Refusal, digest
from services.studio_crypto import DataUnavailable, open_legacy


async def archive(db, uid):
    account = await db.scalar(select(StudioAccounts).where(
        StudioAccounts.user_id == uid, StudioAccounts.identity_hash == digest('account:' + uid)))
    space = None
    if account:
        space = await db.scalar(select(SupportSpaces).where(SupportSpaces.owner_hash == account.space_hash))
    if not space:
        raise Refusal('NO_ARCHIVE', '当前账号没有关联的旧工作区')
    owner = space.owner_hash
    state = json.loads(open_legacy(space.settings_json, owner + ':settings'))
    scope = Scope.current(uid, space.revision)
    if state.get('scope', scope.public()) != scope.public():
        raise DataUnavailable()
    revision = scope.key if 'scope' in state else space.revision
    rows = await db.scalars(select(SupportTurns).where(
        SupportTurns.revision == revision, SupportTurns.request_key.startswith(revision + ':'))
        .order_by(SupportTurns.id))
    turns = []
    for row in rows:
        key = row.request_key
        turns.append(dict(question=open_legacy(row.question, key + ':question'),
                          answer=open_legacy(row.answer, key + ':answer') if row.answer else ''))
    config = state.get('config') or {}
    return dict(title=config.get('title', ''), welcome=config.get('welcome', ''),
                questions=config.get('questions', []), scenario=open_legacy(space.scenario, owner + ':scenario'),
                faq=open_legacy(space.faq, owner + ':faq'), turns=turns)
