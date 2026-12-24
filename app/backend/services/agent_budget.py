import time
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from models.agent_meters import AgentMeters as Meter
from services.agent_scope import Refusal, digest
from services.studio_plan import today

# 以百万分之一元计，使用演示单价而非供应商账单。
USER_LIMIT, GLOBAL_LIMIT, SESSION_SOFT = 2000000, 50000000, 200000


async def locked(db, labels):
    rows = {}
    for label in sorted(labels):
        await db.execute(insert(Meter).values(bucket_key=label, units=0).on_conflict_do_nothing())
        rows[label] = await db.scalar(select(Meter).where(Meter.bucket_key==label)
                                       .with_for_update().execution_options(populate_existing=True))
    return rows


async def usage(db, scope):
    return (await db.scalar(select(Meter.units).where(Meter.bucket_key=='session:'+scope.key))) or 0


def check(rows, limits):
    for label, (amount, maximum, code) in limits.items():
        if rows[label].units + amount > maximum:
            raise Refusal(code, '模型资源暂时受限，请稍后重试' if code not in ('DAY_USER','DAY_GLOBAL') else '今日模型预算已达上限，请明日再试')
    for label, (amount, _, _) in limits.items():
        rows[label].units += amount


async def reserve(db, scope, messages, attempt):
    minute, day = int(time.time()//60), today()
    tenant = digest(scope.user)
    global_key, user_key = 'global:'+day, f'user:{tenant}:{day}'
    session = 'session:'+scope.key
    rpm, tpm, retry = [f'{k}:{minute}' for k in ('rpm','tpm','retry')]
    local = f'client:{tenant}:{minute}'
    rows = await locked(db, [global_key,user_key,session,rpm,tpm,retry,local])
    economy = rows[global_key].units >= GLOBAL_LIMIT*0.8 or attempt == 2
    maximum = 900 if economy else 1400
    rates = (1, 2) if economy else (3, 9)
    incoming = sum(len(m['content'].encode())+24 for m in messages)+64
    cost = incoming*rates[0]+maximum*rates[1]
    limits = {global_key:(cost,GLOBAL_LIMIT,'DAY_GLOBAL'),user_key:(cost,USER_LIMIT,'DAY_USER'),
              session:(cost,1500000000,'SESSION_LIMIT'),rpm:(1,60,'RPM'),tpm:(incoming+maximum,180000,'TPM'),
              local:(1,12,'USER_RPM'),retry:(int(attempt>0),12,'RETRY_BUDGET')}
    check(rows,limits)
    await db.commit()
    return dict(keys=(global_key,user_key,session), tpm=tpm, cap=maximum, rates=rates,
                economy=economy, cost=cost, tokens=incoming+maximum)


async def settle(db, reservation, incoming, outgoing):
    first, second = reservation['rates']
    cost = incoming*first+outgoing*second
    rows = await locked(db, [*reservation['keys'],reservation['tpm']])
    for label in reservation['keys']:
        rows[label].units += cost-reservation['cost']
    rows[reservation['tpm']].units += incoming+outgoing-reservation['tokens']
    await db.commit()
    return cost
