import time
from uuid import UUID
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from core.database import get_db
from dependencies.auth import get_current_user
from models.studio_orders import StudioOrders as Order
from models.support_spaces import SupportSpaces as Space
from models.agent_entries import AgentEntries as Entry
from services.agent_scope import Scope, digest
from services.studio_account import account_for, workspace_owner
from services.studio_plan import entitlement, extend_month, today

router = APIRouter(prefix='/api/v1/membership')


class Simulation(BaseModel):
    uid: UUID


@router.post('/status')
async def status(user=Depends(get_current_user), db: AsyncSession=Depends(get_db)):
    account = await account_for(db, user.id)
    await db.commit()
    return entitlement(account)


@router.post('/simulate')
async def simulate(data: Simulation, user=Depends(get_current_user), db: AsyncSession=Depends(get_db)):
    account = await account_for(db, user.id, lock=True)
    revision = await db.scalar(select(Space.revision).where(Space.owner_hash == workspace_owner(account)))
    if not revision:
        return {'problem':'请先加载工作区'}
    ref = digest(f'{user.id}:demo:{data.uid}')
    prior = await db.scalar(select(Order.id).where(Order.user_id==user.id, Order.order_ref==ref))
    if not prior:
        scope = Scope.current(user.id, revision)
        account.expires_at = extend_month(account.expires_at, int(time.time()))
        db.add(Order(user_id=user.id, order_ref=ref, checkout_id='demo:'+ref, status='simulated', amount_fen=0))
        db.add(Entry(user_id=user.id, app_ref=scope.app, session_ref=scope.session, entry_key=ref,
                     request_ref=str(data.uid), trace_ref=str(data.uid), book='purchase', event='demo', units=0, day=today()))
    await db.commit()
    return dict(**entitlement(account), simulated=True)
