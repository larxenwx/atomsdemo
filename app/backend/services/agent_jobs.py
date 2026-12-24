import json
import time
from uuid import uuid4
from sqlalchemy import select
from models.agent_jobs import AgentJobs as Job
from models.agent_entries import AgentEntries as Entry
from services.agent_scope import Scope, Refusal, digest, event
from services.studio_crypto import save_state
from services.studio_plan import entitlement, restriction, today

ACTIVE = ('queued','running')


def job_scope(job):
    return Scope(job.user_id, job.app_ref, job.session_ref)


def find(uid, ref):
    return select(Job).where(Job.user_id==uid, Job.job_key==digest(f'{uid}:{ref}'))


def ledger(db, job, stats, action):
    free = stats['book']=='free'
    amount = int(free) * (-1 if action=='refund' else 1)
    db.add(Entry(user_id=job.user_id,app_ref=job.app_ref,session_ref=job.session_ref,
                 request_ref=job.request_ref,trace_ref=job.trace_ref,day=stats['day'],
                 entry_key=digest(f'{job.job_key}:{job.ticket}:{action}'),book=stats['book'],
                 event=action,units=amount))


def refund(db, account, job, stats):
    if job.phase not in ACTIVE:
        return
    if stats['book']=='free' and account.used_day==stats['day']:
        account.used_day=''
    if job.kind!='chat':
        ledger(db,job,stats,'refund')
    job.phase='failed'


async def recover(db, account, space, state):
    active = state.get('_job')
    if not active or active['until']>time.time():
        return
    job = await db.scalar(find(account.user_id,active['ref']).with_for_update())
    if job and job.ticket==active['ticket'] and job.phase in ACTIVE:
        stats=json.loads(job.stats)
        refund(db,account,job,stats)
        stats.update(code='EXPIRED',error='任务过期，额度已释放，请重试')
        job.stats=json.dumps(stats)
        event(job_scope(job),job.trace_ref,'expire',status='failed')
    state.pop('_job',None)
    save_state(space,state)


def reserve_job(db, account, space, state, scope, ref, kind, fingerprint, job):
    if state.get('_job'):
        raise Refusal('WORKSPACE_BUSY','当前工作区有任务在处理，请稍后重试')
    access=entitlement(account)
    if kind!='chat':
        denied=restriction(access,kind=='tune')
        if denied:
            raise Refusal('VIP_REQUIRED' if kind=='tune' else 'FREE_EXHAUSTED',denied)
    if not job:
        job=Job(user_id=scope.user,app_ref=scope.app,session_ref=scope.session,
                job_key=digest(f'{scope.user}:{ref}'),request_ref=ref,trace_ref=str(uuid4()),
                kind=kind,fingerprint=fingerprint,payload='')
        db.add(job)
    job.phase='queued'
    job.ticket=uuid4().hex
    stats=dict(source=state['scope'],day=access['day'],book='vip' if access['member'] else 'free',tokens_in=0,tokens_out=0,
               retries=0,model_ms=0,wait_ms=0,depth=0,cost=0,started=time.time(),code='',error='')
    if kind!='chat':
        if not access['member']:
            account.used_day=stats['day']
        ledger(db,job,stats,'reserve')
    job.stats=json.dumps(stats)
    state['_job']=dict(ref=ref,ticket=job.ticket,until=time.time()+100)
    save_state(space,state)
    return job,stats


def describe(job):
    return dict(task_id=job.request_ref,trace_id=job.trace_ref,phase=job.phase,
                scope=job_scope(job).public(),stats=json.loads(job.stats))


async def summary(db, scope):
    rows=(await db.scalars(select(Job).where(*scope.where(Job),Job.phase.in_(['done','failed']))
                           .order_by(Job.id.desc()).limit(100))).all()
    data=[json.loads(row.stats) for row in rows]
    count=len(data)
    chats=[s for s in data if s.get('length')]
    lengths=[s['length'] for s in chats[1:]]
    return dict(count=count,failed=sum(row.phase=='failed' for row in rows),
                average=round(sum(s.get('latency_ms',0) for s in data)/max(1,count)),
                retries=[sum(s.get('retries')==i for s in data) for i in range(3)],
                uncertain=sum(bool(s.get('uncertain')) for s in chats),
                short=bool(lengths and chats[0]['length']<0.35*sum(lengths)/len(lengths)))
