import asyncio
import heapq
import itertools
import time
from contextlib import asynccontextmanager
from services.agent_scope import Refusal


class Lane:
    def __init__(self, limit, wait=8):
        self.limit, self.wait = limit, wait
        self.active = 0
        self.pending = []
        self.serial = itertools.count()

    def dispatch(self):
        while self.pending and self.active < self.limit:
            _, _, future = heapq.heappop(self.pending)
            if not future.done():
                self.active += 1
                future.set_result(True)

    @asynccontextmanager
    async def slot(self, vip, stats):
        if len(self.pending) >= self.limit * 4:
            raise Refusal('QUEUE_FULL','队列已满，请稍后重试')
        start = time.monotonic()
        future = asyncio.get_running_loop().create_future()
        item = (not vip, next(self.serial), future)
        heapq.heappush(self.pending, item)
        self.dispatch()
        stats['depth'] = len(self.pending)
        try:
            try:
                await asyncio.wait_for(asyncio.shield(future), self.wait)
            except asyncio.TimeoutError as exc:
                raise Refusal('QUEUE_TIMEOUT','排队超时，请稍后重试') from exc
            finally:
                stats['wait_ms'] = round((time.monotonic()-start)*1000)
            yield
        finally:
            if future.done() and not future.cancelled():
                self.active -= 1
            elif item in self.pending:
                self.pending.remove(item)
                heapq.heapify(self.pending)
                future.cancel()
            self.dispatch()


lanes = {'generate': Lane(4), 'chat': Lane(8)}
