import asyncio
import random
import time
from dataclasses import dataclass
from math import ceil

from schemas.aihub import ChatMessage, GenTxtRequest
from services.aihub import AIHubService
from services.agent_budget import reserve, settle, usage, SESSION_SOFT
from services.agent_queue import lanes
from services.agent_scope import Scope, Refusal, event, inspect_text
from services.support_ai import validate


@dataclass(frozen=True)
class Grant:
    scope: Scope
    trace: str
    kind: str
    vip: bool


async def provider(messages, quote):
    service = AIHubService()
    try:
        return await service.gentxt(GenTxtRequest(model='deepseek-v3.2' if quote['economy'] else 'gemini-2.5-pro',
            max_tokens=quote['cap'], stream=False, messages=[ChatMessage(**m) for m in messages]))
    finally:
        if service.client:
            await service.client.close()


async def invoke(db, grant, messages, stats, phase, adapter=provider):
    scope, trace = grant.scope, grant.trace
    chat = grant.kind=='chat'
    if chat and await usage(db,scope) >= SESSION_SOFT:
        messages = [messages[0], messages[-1]]
        stats['truncated'] = True
    await db.commit()
    async with lanes[grant.kind].slot(grant.vip,stats):
        event(scope,trace,'queue',stats['wait_ms'],depth=stats['depth'])
        await phase('running')
        repaired=False
        for attempt in range(3):
            if attempt:
                await asyncio.sleep(0.5*2**(attempt-1)+random.uniform(0,0.35))
            quote = await reserve(db,scope,messages,attempt)
            stats['retries'] = attempt
            stats['tier'] = '经济' if quote['economy'] else '标准'
            start = time.monotonic()
            result = None
            try:
                result = await asyncio.wait_for(adapter(messages,quote), timeout=19)
            except Exception as exc:
                stats['last_error'] = 'TIMEOUT' if isinstance(exc,asyncio.TimeoutError) else 'UPSTREAM'
            elapsed = round((time.monotonic()-start)*1000)
            stats['model_ms'] += elapsed
            text = (result.content or '').strip() if result else ''
            counts = (result.usage or {}) if result else {}
            incoming = int(counts.get('prompt_tokens') or ceil(sum(len(m['content']) for m in messages)/2))
            outgoing = int(counts.get('completion_tokens') or ceil(len(text)/2))
            stats['tokens_in'] += incoming
            stats['tokens_out'] += outgoing
            if result:
                stats['cost'] += await settle(db,quote,incoming,outgoing)
            else:
                stats['cost'] += quote['cost']
                stats['estimated'] = True
            if not counts:
                stats['estimated'] = True
            event(scope,trace,'model',elapsed,'ok' if text else 'failed',incoming,outgoing,attempt=attempt)
            if not text:
                continue
            if chat:
                inspect_text(text)
                stats['length'] = len(text)
                stats['uncertain'] = any(w in text for w in ('不确定','无法确认','不知道','不清楚','无法回答'))
                return text
            try:
                return validate(text)
            except ValueError:
                stats['last_error'] = 'FORMAT'
                if repaired:
                    break
                repaired=True
                messages = [*messages,{'role':'user','content':'上一版格式不合格，请严格按指定字段、数量和颜色返回纯 JSON。'}]
    raise Refusal('MODEL_UNAVAILABLE','模型暂时未返回合格内容，已释放额度，请稍后重试')
