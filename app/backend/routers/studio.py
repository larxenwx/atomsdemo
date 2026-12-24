import asyncio
import json
import time
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from dependencies.auth import get_current_user
from models.support_turns import SupportTurns as Turn
from services.agent_budget import usage
from services.agent_gateway import Grant, invoke
from services.agent_jobs import (ACTIVE, describe, find, job_scope, refund, reserve_job, summary)
from services.agent_scope import LABEL, Scope, Refusal, digest, event, inspect_text
from services.agent_space import workspace, match, public_state, turn_query, chat_messages
from services.studio_crypto import DataUnavailable, KeyUnavailable, save_state, save_draft, read_turn, seal, unseal
from services.studio_plan import entitlement
from services.studio_archive import archive
from services.studio_library import remember, library, activate
from services.support_ai import SPEC, BOUNDARY, outside_scope


class StudioRoute(APIRoute):
    def get_route_handler(self):
        handler=super().get_route_handler()
        async def guarded(request):
            try:
                response=await asyncio.wait_for(handler(request),95)
            except HTTPException:
                raise
            except Refusal as exc:
                response=JSONResponse({'problem':str(exc),'code':exc.code})
            except KeyUnavailable as exc:
                response=JSONResponse({'problem':str(exc),'code':'WORKSPACE_KEY'})
            except DataUnavailable:
                response=JSONResponse({'problem':'无法读取当前工作区，请核对原始密钥；数据未重置','code':'DATA_UNAVAILABLE'})
            except Exception:
                response=JSONResponse({'problem':'服务暂时不可用，请稍后重试','code':'UNAVAILABLE'})
            response.headers['Cache-Control']='no-store'
            return response
        return guarded


router=APIRouter(prefix='/api/v1/studio',route_class=StudioRoute)


class Isolation(BaseModel):
    tenant_id: str
    app_id: str
    session_id: str


class Scoped(BaseModel):
    revision: UUID
    scope: Isolation


class Draft(Scoped):
    scenario: str=Field(max_length=1000)
    faq: str=Field(max_length=6000)


class Generate(Draft):
    uid: UUID
    tuning: bool=False
    instruction: str=Field(default='',max_length=600)


class Chat(Scoped):
    uid: UUID
    question: str=Field(min_length=1,max_length=1200)


class Task(Scoped):
    uid: UUID


class Review(Scoped):
    approved: bool
    trace: str


async def report(db,scope):
    return dict(**await summary(db,scope),session_cost=await usage(db,scope))


@router.post('/archive')
async def history(user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    try:
        return await archive(db,user.id)
    except KeyUnavailable:
        raise
    except DataUnavailable as exc:
        raise Refusal('ARCHIVE_UNAVAILABLE','旧密钥不匹配或记录不完整，原记录未修改') from exc


class OpenApp(Scoped):
    app_id: UUID


@router.post('/apps')
async def apps(data:Scoped,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    _,space,state,scope=await workspace(db,user.id)
    match(scope,data)
    items=await library(db,space,state,scope)
    await db.commit()
    return {'items':items}


@router.post('/open')
async def open_app(data:OpenApp,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    _,space,state,scope=await workspace(db,user.id)
    match(scope,data)
    target=Scope.current(user.id,str(data.app_id))
    preview=await activate(db,space,state,scope,target)
    if preview is not None:
        turns=await visible_turns(db,target)
        await db.commit()
        return dict(readonly=True,config=preview,turns=turns)
    return await load(user,db)


async def visible_turns(db,scope):
    rows=(await db.scalars(turn_query(scope).order_by(Turn.id))).all()
    turns=[read_turn(row) for row in rows]
    for turn in turns:
        if turn['answer']:
            try:
                inspect_text(turn['answer'])
            except Refusal:
                turn['answer']=LABEL+' · 此条历史回复已被安全策略隐藏'
    return turns


@router.post('/load')
async def load(user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    account,space,state,scope=await workspace(db,user.id,True)
    turns=await visible_turns(db,scope)
    result=dict(**public_state(state,scope),turns=turns,access=entitlement(account),
                scenario=unseal(space.scenario,space.owner_hash+':scenario'),
                faq=unseal(space.faq,space.owner_hash+':faq'),report=await report(db,scope),
                active=state.get('_job',{}).get('ref'),review=state.get('review',''))
    if state.get('_last_ref'):
        await db.flush()
        last=await db.scalar(find(user.id,state['_last_ref']))
        if last and (job_scope(last)==scope or json.loads(last.stats).get('source')==scope.public()):
            result['task']=describe(last)
    await db.commit()
    return result


@router.post('/draft')
async def draft(data:Draft,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    _,space,state,scope=await workspace(db,user.id)
    match(scope,data)
    if state.get('_job'):
        raise Refusal('WORKSPACE_BUSY','任务处理中，请稍后保存')
    inspect_text(data.scenario+'\n'+data.faq)
    if state.get('generated') and 'active_scenario' not in state:
        await remember(db,space,state,scope)
    save_draft(space,data.scenario,data.faq)
    await db.commit()
    return {'saved':True}


@router.post('/review')
async def review(data:Review,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    _,space,state,scope=await workspace(db,user.id)
    match(scope,data)
    if not state.get('generated') or state.get('_job') or state.get('trace_id')!=data.trace:
        raise Refusal('STALE_REVIEW','请刷新并复核最新生成结果')
    state['review']='已复核' if data.approved else '已退回'
    save_state(space,state)
    await db.commit()
    event(scope,data.trace,'human_review',status=state['review'])
    return {'review':state['review']}


@router.post('/task')
async def task(data:Task,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    account,_,state,current=await workspace(db,user.id)
    match(current,data)
    await db.flush()
    job=await db.scalar(find(user.id,str(data.uid)).execution_options(populate_existing=True))
    if not job or (job_scope(job)!=current and json.loads(job.stats).get('source')!=current.public()):
        raise Refusal('NOT_FOUND','任务尚未登记')
    result=dict(**describe(job),access=entitlement(account))
    await db.commit()
    return result


async def execute(db,uid,data,kind):
    started=time.monotonic()
    chat=kind=='chat'
    ref=str(data.uid)
    fingerprint=digest(kind+data.model_dump_json())
    account,space,state,current=await workspace(db,uid)
    await db.flush()
    job=await db.scalar(find(uid,ref).with_for_update())
    if job:
        if job.fingerprint!=fingerprint:
            raise Refusal('ID_CONFLICT','请求号已绑定其他内容，请使用新请求')
        if job.phase in ACTIVE:
            raise Refusal('IN_PROGRESS','请求正在处理中，请稍后查询')
        if job.phase=='done':
            if job_scope(job)!=current:
                raise Refusal('STALE_RESULT','任务已完成，当前应用已切换，请刷新')
            result=json.loads(unseal(job.payload,job.job_key+':result'))
            result.update(access=entitlement(account),cached=True)
            await db.commit()
            return result
    match(current,data)
    if chat:
        if not state.get('generated') or not data.question.strip():
            raise Refusal('EMPTY','请先生成应用并填写问题')
        if state.get('review')=='已退回':
            raise Refusal('REJECTED','配置已退回，请修改后重新生成')
        inspect_text(data.question)
    else:
        if not data.scenario.strip() or (data.tuning and (not state.get('generated') or not data.instruction.strip())):
            raise Refusal('EMPTY','请填写场景及必要的调优要求')
        inspect_text('\n'.join([data.scenario,data.faq,data.instruction]))
    if not chat and (outside_scope(data.scenario) or (data.tuning and outside_scope(data.instruction))):
        raise Refusal('UNSUPPORTED_SCOPE',BOUNDARY)
    scope=job_scope(job) if job else (Scope.current(uid,str(uuid4())) if kind=='generate' else current)
    if kind=='generate':
        await remember(db,space,state,current)
    job,stats=reserve_job(db,account,space,state,scope,ref,kind,fingerprint,job)
    state['_last_ref']=ref
    ticket,trace=job.ticket,job.trace_ref
    save_state(space,state)
    if chat:
        key=scope.key+':'+ref
        turn=await db.scalar(turn_query(scope).where(Turn.request_key==key))
        if not turn:
            turn=Turn(revision=scope.key,request_key=key,question=seal(data.question,key+':question'),answer='')
            db.add(turn)
            await db.flush()
        elif read_turn(turn)['question']!=data.question:
            raise Refusal('ID_CONFLICT','消息编号冲突')
        messages=await chat_messages(db,scope,state,data.question,turn)
    else:
        save_draft(space,data.scenario,data.faq)
        extra=f"\n原配置：{state['config']}\n调优：{data.instruction}" if data.tuning else ''
        messages=[{'role':'system','content':SPEC},{'role':'user','content':f'需求：{data.scenario}\n资料：{data.faq}{extra}'}]
    await db.commit()
    event(scope,trace,'reserve',(time.monotonic()-started)*1000)

    async def phase(value):
        running=await db.scalar(find(uid,ref).with_for_update().execution_options(populate_existing=True))
        if running.ticket!=ticket or running.phase not in ACTIVE or job_scope(running)!=scope:
            raise Refusal('EXPIRED','任务已过期')
        running.phase=value
        running.stats=json.dumps(stats)
        await db.commit()

    async def finalize(output,code='',error=''):
        db_start=time.monotonic()
        account,space,state,source=await workspace(db,uid)
        active=state.get('_job',{})
        if active.get('ticket')!=ticket or source!=current:
            await db.commit()
            raise Refusal('EXPIRED','任务已过期，请刷新工作区')
        locked=await db.scalar(find(uid,ref).with_for_update().execution_options(populate_existing=True))
        if locked.ticket!=ticket or job_scope(locked)!=scope:
            raise Refusal('EXPIRED','任务已被替换')
        state.pop('_job',None)
        stats.update(latency_ms=round((time.monotonic()-started)*1000),code=code,error=error)
        if error:
            refund(db,account,locked,stats)
        else:
            locked.phase='done'
        if chat:
            if output:
                row=await db.scalar(turn_query(scope).where(Turn.request_key==key).with_for_update())
                row.answer=seal(LABEL+' · '+output,key+':answer')
            response=dict(answer=LABEL+' · '+output if output else '',error=error)
        else:
            state['metrics']=dict(seconds=stats['latency_ms']/1000,tokens=stats['tokens_in']+stats['tokens_out'],error=error)
            if output:
                space.revision=scope.app
                state.update(config=output,generated=True,active_scenario=data.scenario,active_faq=data.faq,scope=scope.public(),
                             trace_id=trace,review='待复核')
                await remember(db,space,state,scope)
            response=public_state(state,scope if output else current)
        save_state(space,state)
        locked.stats=json.dumps(stats)
        await db.flush()
        response.update(task=describe(locked),report=await report(db,scope),access=entitlement(account),
                        review=state.get('review',''),code=code)
        if not error:
            locked.payload=seal(json.dumps(response),locked.job_key+':result')
        await db.commit()
        event(scope,trace,'commit',(time.monotonic()-db_start)*1000,locked.phase,stats['tokens_in'],stats['tokens_out'],code=code)
        return response

    grant=Grant(scope,trace,'chat' if chat else 'generate',stats['book']=='vip')
    try:
        if chat and outside_scope(data.question):
            output='我只能回答当前业务的咨询问题，不能开发应用、编写代码或代办业务。'
        else:
            output=await asyncio.wait_for(invoke(db,grant,messages,stats,phase),75)
        event(scope,trace,'output_review')
        return await finalize(output)
    except asyncio.CancelledError:
        await db.rollback()
        await finalize(None,'CANCELLED','请求已中止，请稍后重试')
        raise
    except Exception as exc:
        await db.rollback()
        if isinstance(exc,Refusal):
            return await finalize(None,exc.code,str(exc))
        return await finalize(None,'TIMEOUT' if isinstance(exc,asyncio.TimeoutError) else 'UNAVAILABLE',
                              '本次处理未完成，请稍后重试')


@router.post('/generate')
async def generate(data:Generate,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,user.id,data,'tune' if data.tuning else 'generate')


@router.post('/chat')
async def chat(data:Chat,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,user.id,data,'chat')
