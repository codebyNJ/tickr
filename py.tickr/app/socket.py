import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app import config
from app.services.market import market, now_ms
from app.services.tier import TierState

MAX_WAITING_MESSAGES = 300

router = APIRouter()


def to_json(message: dict) -> str:
    return json.dumps(message, separators=(",", ":"))


def is_positive_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value < float("inf")


class Client:
    """One connection. Messages wait in a queue, so a slow client never holds up the others."""

    def __init__(self, socket: WebSocket):
        self.socket = socket
        self.queue: asyncio.Queue[str] = asyncio.Queue(MAX_WAITING_MESSAGES)
        self.closed = asyncio.Event()
        self.tier = TierState(now_ms())
        self.last_tier_sent: dict | None = None
        self.interval: str | None = None
        self.last_trade_id = 0
        self.last_candle_time = 0
        self.skip_next_book_update = False
        self.pong_delay = 0.0
        self.counting_since = 0
        self.message_count = 0
        self.close_code = 1000

    def send_text(self, text: str):
        try:
            self.queue.put_nowait(text)
        except asyncio.QueueFull:
            # Too far behind: let it reconnect and start from a fresh snapshot.
            self.close()

    def close(self, code: int = 1000):
        self.close_code = code
        self.closed.set()

    def send(self, message: dict):
        self.send_text(to_json(message))

    def send_tier_if_changed(self):
        message = self.tier.describe()
        if message != self.last_tier_sent:
            self.last_tier_sent = message
            self.send(message)

    def subscribe(self, interval: str):
        trades = market.candles.trades_after(0)
        candles = market.candles.lists[interval]
        self.interval = interval
        self.last_trade_id = trades[-1]["id"] if trades else 0
        self.last_candle_time = candles[-1]["time"] if candles else 0
        stats = market.candles.day_stats()
        self.send({"type": "subscribed", "interval": interval, "trades": trades, "stats": stats})

    def send_chart(self):
        """Sends every candle touched since the last update.

        If a candle closed in between, its final values go out together with the new one,
        so slow tiers lose nothing.
        """
        trades = market.candles.trades_after(self.last_trade_id)
        if not trades:
            return
        candles = market.candles.since(self.interval, self.last_candle_time)
        self.last_trade_id = trades[-1]["id"]
        self.last_candle_time = candles[-1]["time"]
        self.send({
            "type": "chart",
            "interval": self.interval,
            "candles": candles,
            "trades": trades,
            "stats": market.candles.day_stats(),
        })

    def handle_step(self, step: int, book_text: str):
        if self.skip_next_book_update:
            self.skip_next_book_update = False
        else:
            self.send_text(book_text)

        self.tier.check_missing_reports(now_ms())
        self.send_tier_if_changed()
        if self.interval and step % self.tier.active.every_steps == 0:
            self.send_chart()

    def is_sending_too_much(self, now: int) -> bool:
        if now - self.counting_since >= 1000:
            self.counting_since = now
            self.message_count = 0
        self.message_count += 1
        return self.message_count > config.MAX_MESSAGES_PER_SECOND

    def handle_message(self, text: str):
        if self.is_sending_too_much(now_ms()):
            return self.close(1008)

        try:
            message = json.loads(text)
        except ValueError:
            return self.send({"type": "error", "error": "Message is not valid JSON"})
        if not isinstance(message, dict):
            return self.send({"type": "error", "error": "Unknown message type"})

        match message.get("type"):
            case "subscribe":
                interval = message.get("interval")
                if not isinstance(interval, str) or interval not in config.INTERVALS:
                    return self.send({"type": "error", "error": "Unknown interval"})
                self.subscribe(interval)

            case "ping":
                pong = {"type": "pong", "id": message.get("id")}
                if self.pong_delay > 0:
                    asyncio.get_running_loop().call_later(self.pong_delay, self.send, pong)
                else:
                    self.send(pong)

            case "report":
                latency, jitter = message.get("latency"), message.get("jitter")
                if not is_positive_number(latency) or not is_positive_number(jitter):
                    return self.send({"type": "error", "error": "latency and jitter must be numbers"})
                self.tier.add_report(latency, jitter, now_ms())
                self.send_tier_if_changed()

            case "forceTier":
                if not self.tier.force(message.get("tier")):
                    return self.send({"type": "error", "error": "Unknown tier"})
                self.send_tier_if_changed()

            case "debug":
                self.run_debug_action(message)

            case _:
                self.send({"type": "error", "error": "Unknown message type"})

    def run_debug_action(self, message: dict):
        """Debug actions only touch the connection that asked for them."""
        match message.get("action"):
            case "skipBookUpdate":
                self.skip_next_book_update = True
            case "sendMalformed":
                self.send_text('{"type":"chart","candles":[{"time":"oops"')
            case "disconnect":
                self.close()
            case "delayPongs":
                ms = message.get("ms")
                self.pong_delay = min(ms, 5000) / 1000 if is_positive_number(ms) else 0
            case _:
                self.send({"type": "error", "error": "Unknown debug action"})

    async def read_messages(self):
        while True:
            self.handle_message(await self.socket.receive_text())

    async def write_messages(self):
        while True:
            await self.socket.send_text(await self.queue.get())


clients: set[Client] = set()
step_count = 0


def on_market_step(book_update: dict):
    """Encodes the book update once and hands it to every client."""
    global step_count
    step_count += 1
    book_text = to_json(book_update)
    for client in clients:
        client.handle_step(step_count, book_text)


# Dead connections are found by the server's own ping (see main.py).
@router.websocket("/ws")
async def market_socket(socket: WebSocket):
    await socket.accept()
    if len(clients) >= config.MAX_CLIENTS:
        return await socket.close(1013)

    client = Client(socket)
    clients.add(client)
    client.send_tier_if_changed()

    tasks = [
        asyncio.create_task(client.read_messages()),
        asyncio.create_task(client.write_messages()),
        asyncio.create_task(client.closed.wait()),
    ]
    try:
        # Whichever ends first (browser left, write failed, or we decided to drop it) ends the rest.
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            error = task.exception()
            if error and not isinstance(error, (WebSocketDisconnect, RuntimeError)):
                raise error
    finally:
        clients.discard(client)
        for task in tasks:
            task.cancel()
        if client.closed.is_set():
            await socket.close(client.close_code)
