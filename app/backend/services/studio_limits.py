"""每个工作进程的独立容量限制与跨进程工作区租约。"""
import asyncio
import time
from contextlib import asynccontextmanager
from uuid import uuid4


class Busy(Exception):
    pass


class Capacity:
    def __init__(self, limit):
        self.limit = limit
        self.used = 0

    @asynccontextmanager
    async def slot(self):
        # 同一事件循环内，检查与占用之间没有 await。
        if self.used >= self.limit:
            raise Busy('服务繁忙，请稍后重试')
        self.used += 1
        try:
            yield
        finally:
            self.used -= 1


generations = Capacity(4)
conversations = Capacity(8)


def claim(state):
    if state.get('_lease', {}).get('until', 0) > time.time():
        raise Busy('当前工作区正在处理请求，请稍后重试')
    ticket = uuid4().hex
    state['_lease'] = {'ticket': ticket, 'until': time.time() + 100}
    return ticket


def release(state, ticket):
    if state.get('_lease', {}).get('ticket') != ticket:
        raise Busy('当前任务已过期，请刷新工作区')
    del state['_lease']


async def run_model(operation):
    try:
        return await asyncio.wait_for(operation, timeout=82)
    except asyncio.TimeoutError:
        return None, 0, '本次请求超时，请重试'
    except Exception:
        return None, 0, '模型服务暂不可用，请重试'
