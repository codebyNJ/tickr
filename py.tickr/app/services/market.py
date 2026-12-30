import asyncio
import time
from collections.abc import Callable

from app import config
from app.services.candles import Candles
from app.services.feed import Feed


def now_ms() -> int:
    return time.time_ns() // 1_000_000


class Market:
    """Owns the feed and the candles. Everything runs on one event loop, so no locks are needed."""

    def __init__(self):
        self.feed = Feed(config.SEED)
        self.candles = Candles()
        self.is_loaded = False  # used only with Kafka: a saved state has been loaded

    def step(self, at: int) -> tuple[list[dict], dict]:
        trades, book_update = self.feed.step(at)
        for trade in trades:
            self.candles.add(trade)
        return trades, book_update

    def build_history(self):
        """History comes from the same generator and the same candle code as live data."""
        now = now_ms()
        steps = config.HISTORY_HOURS * 3_600_000 // config.STEP_MS
        for i in range(steps, 0, -1):
            self.step(now - i * config.STEP_MS)

    async def run(self, on_step: Callable[[dict], None]):
        loop = asyncio.get_running_loop()
        next_step = loop.time()
        while True:
            next_step = max(next_step + config.STEP_MS / 1000, loop.time())
            await asyncio.sleep(next_step - loop.time())
            _, book_update = self.step(now_ms())
            on_step(book_update)


market = Market()
