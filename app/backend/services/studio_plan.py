import calendar
from datetime import datetime, timedelta, timezone

BEIJING = timezone(timedelta(hours=8))



def today():
    return datetime.now(BEIJING).date().isoformat()


def extend_month(expiration, now):
    start = datetime.fromtimestamp(max(expiration, now), BEIJING)
    month = start.month % 12 + 1
    year = start.year + int(month == 1)
    day = min(start.day, calendar.monthrange(year, month)[1])
    return int(start.replace(year=year, month=month, day=day).timestamp())


def entitlement(account):
    active = account.expires_at > datetime.now(BEIJING).timestamp()
    return dict(member=active, expires=account.expires_at, day=today(),
                remaining=int(account.used_day != today()))


def restriction(access, tuning):
    if access['member']:
        return None
    if tuning:
        return '调优仅限会员使用，请先开通会员'
    if not access['remaining']:
        return '今日免费次数已用完，明日零点恢复，或开通会员继续生成'
    return None
