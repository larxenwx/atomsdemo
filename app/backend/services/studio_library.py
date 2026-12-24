"""每个账号的应用快照与只读历史结果。调用方已锁定当前工作区。"""
import json
from sqlalchemy import select
from models.support_spaces import SupportSpaces as Space
from models.agent_jobs import AgentJobs as Job
from services.agent_scope import Scope, Refusal, inspect_text
from services.studio_crypto import DataUnavailable, read_state, save_state, save_draft, unseal


def snapshot_key(space, scope):
    return space.owner_hash + ':' + scope.key


async def remember(db, space, state, scope):
    if not state.get('generated'):
        return
    key = snapshot_key(space, scope)
    saved = await db.scalar(select(Space).where(Space.owner_hash == key, Space.revision == scope.app))
    if not saved:
        saved = Space(owner_hash=key, revision=scope.app)
        db.add(saved)
    data = {k:v for k,v in state.items() if k not in ('_job', '_last_ref')}
    if 'active_scenario' not in data:
        data['active_scenario'] = unseal(space.scenario, space.owner_hash + ':scenario')
        state['active_scenario'] = data['active_scenario']
        save_state(space,state)
    save_draft(saved, data['active_scenario'], data.get('active_faq',''))
    save_state(saved, data)
    await db.flush()


def historical(job, scope):
    result = json.loads(unseal(job.payload, job.job_key + ':result'))
    if result.get('scope') != scope.public():
        raise DataUnavailable()
    cfg = result['config']
    for value in [cfg['title'],cfg['welcome'],*cfg['questions']]:
        inspect_text(value)
    return {key:cfg[key] for key in ('title','welcome','questions')}


def successful(uid):
    return select(Job).where(Job.user_id==uid, Job.phase=='done', Job.kind.in_(['generate','tune']))


async def library(db, space, state, current):
    items = {}
    def add(scope, title, readonly=False):
        items[scope.app] = dict(id=scope.app, title=title, readonly=readonly)
    if state.get('generated'):
        add(current,state['config']['title'])
    prefix=space.owner_hash+':'
    rows=await db.scalars(select(Space).where(Space.owner_hash.startswith(prefix)).order_by(Space.updated_at.desc()))
    for saved in rows:
        if saved.revision in items:
            continue
        scope=Scope.current(current.user,saved.revision)
        if saved.owner_hash!=snapshot_key(space,scope):
            continue
        try:
            data=read_state(saved)
            if data.get('scope')==scope.public():
                add(scope,data['config']['title'])
        except DataUnavailable:
            continue
    # 每个旧应用仅读取最后一次成功的生成/调优结果，不把聊天当成新应用。
    from sqlalchemy import func
    latest=successful(current.user).with_only_columns(func.max(Job.id)).group_by(Job.app_ref)
    jobs=await db.scalars(successful(current.user).where(Job.id.in_(latest),Job.app_ref.not_in(list(items))).order_by(Job.id.desc()))
    for job in jobs:
        scope=Scope.current(current.user,job.app_ref)
        if job.session_ref!=scope.session:
            continue
        try:
            add(scope,historical(job,scope)['title'],True)
        except (DataUnavailable,Refusal,KeyError,ValueError,TypeError):
            continue
    return list(items.values())


async def activate(db, space, state, current, target):
    if state.get('_job'):
        raise Refusal('WORKSPACE_BUSY','任务处理中，暂时不能切换应用')
    if target==current:
        return None
    saved=await db.scalar(select(Space).where(Space.owner_hash==snapshot_key(space,target),Space.revision==target.app))
    if not saved:
        job=await db.scalar(successful(current.user).where(*target.where(Job)).order_by(Job.id.desc()).limit(1))
        if not job:
            raise Refusal('NOT_FOUND','未找到该应用')
        return historical(job,target)
    data=read_state(saved)
    if data.get('scope')!=target.public() or not data.get('generated'):
        raise Refusal('SCOPE_MISMATCH','应用范围不匹配')
    await remember(db,space,state,current)
    space.revision=target.app
    save_state(space,data)
    save_draft(space,data['active_scenario'],data.get('active_faq',''))
    await db.flush()
    return None
