from uuid import uuid4
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from models.studio_accounts import StudioAccounts as Account
from services.agent_scope import digest


def workspace_owner(account):
    # 新工作区不修改历史绑定，也不因密钥配置变化而重建。
    return digest(f'workspace:v2:{account.user_id}:{account.space_hash}')


async def account_for(db, uid, lock=False):
    identity=digest('account:'+uid)
    query=select(Account).where(Account.identity_hash==identity,Account.user_id==uid)
    if lock:
        query=query.with_for_update().execution_options(populate_existing=True)
    account=await db.scalar(query)
    if account:
        return account
    await db.execute(insert(Account).values(user_id=uid,identity_hash=identity,
                     space_hash=digest(uuid4().hex),expires_at=0,used_day='').on_conflict_do_nothing())
    return await db.scalar(query)
