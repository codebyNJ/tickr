"""The market can be split in two: one engine moves it and writes every step to Kafka,
and any number of servers read those steps and serve browsers."""

import asyncio
import json
import os
import traceback
from collections.abc import Callable

from aiokafka import AIOKafkaConsumer, AIOKafkaProducer, TopicPartition
from aiokafka.admin import AIOKafkaAdminClient, NewTopic
from aiokafka.errors import TopicAlreadyExistsError

from app import config
from app.services.market import Market, now_ms

PARTITION = TopicPartition(config.KAFKA_TOPIC, 0)


def state_message(market: Market) -> dict:
    return {
        "type": "state",
        "generator": market.feed.get_generator(),
        "tradeId": market.feed.trade_id,
        "snapshot": market.feed.snapshot(),
        "candles": market.candles.lists,
        "trades": market.candles.recent,
    }


def step_message(market: Market, at: int) -> dict:
    trades, update = market.step(at)
    return {"type": "step", "generator": market.feed.get_generator(), "trades": trades, "update": update}


def apply_message(market: Market, message: dict) -> dict | None:
    """Takes one message from the log and returns its book update, or None if there is nothing new.

    Kafka may deliver a message twice, and steps before the first state cannot be used.
    """
    if message["type"] == "state":
        if not market.is_loaded:
            market.feed.load_state(message)
            market.candles.load_state(message)
            market.is_loaded = True
        return None
    if not market.is_loaded or message["update"]["seq"] <= market.feed.book_seq:
        return None
    market.feed.apply_step(message)
    for trade in message["trades"]:
        market.candles.add(trade)
    return message["update"]


async def open_log() -> tuple[AIOKafkaConsumer, int]:
    """Returns a reader and the next free offset.

    The reader starts far enough back to include at least one saved state.
    It uses no consumer group, so every server gets every message.
    """
    admin = AIOKafkaAdminClient(bootstrap_servers=config.KAFKA_BROKER)
    await admin.start()
    try:
        await admin.create_topics([NewTopic(config.KAFKA_TOPIC, num_partitions=1, replication_factor=1)])
    except TopicAlreadyExistsError:
        pass
    finally:
        await admin.close()

    reader = AIOKafkaConsumer(bootstrap_servers=config.KAFKA_BROKER, fetch_max_wait_ms=100)
    await reader.start()
    reader.assign([PARTITION])
    low = (await reader.beginning_offsets([PARTITION]))[PARTITION]
    high = (await reader.end_offsets([PARTITION]))[PARTITION]
    reader.seek(PARTITION, max(low, high - 2 * config.STEPS_BETWEEN_STATES))
    return reader, high if high > low else 0


async def run_engine(market: Market):
    """Continues the stored market, or starts a new one. Only one engine may run per symbol.

    It waits for Kafka to store each step before making the next one, so browsers never see
    something that could be lost.
    """
    reader, end = await open_log()
    while end and await reader.position(PARTITION) < end:
        apply_message(market, json.loads((await reader.getone()).value))
    await reader.stop()

    if market.is_loaded:
        print(f"Engine continues after step {market.feed.book_seq}", flush=True)
    else:
        market.build_history()
        print("Engine starts a new market", flush=True)

    producer = AIOKafkaProducer(bootstrap_servers=config.KAFKA_BROKER, enable_idempotence=True)
    await producer.start()

    async def append(message: dict):
        value = json.dumps(message, separators=(",", ":")).encode()
        await producer.send_and_wait(config.KAFKA_TOPIC, value, key=config.SYMBOL.encode())

    loop = asyncio.get_running_loop()
    next_step = loop.time()
    step = 0
    while True:
        if step % config.STEPS_BETWEEN_STATES == 0:
            await append(state_message(market))
        await append(step_message(market, now_ms()))
        step += 1
        next_step = max(next_step + config.STEP_MS / 1000, loop.time())
        await asyncio.sleep(next_step - loop.time())


async def follow_engine(market: Market, on_step: Callable[[dict], None]) -> asyncio.Task:
    """Returns once the market is loaded, so the server never answers with an empty one."""
    reader, _ = await open_log()

    async def read_next():
        book_update = apply_message(market, json.loads((await reader.getone()).value))
        if book_update:
            on_step(book_update)

    async def follow():
        try:
            while True:
                await read_next()
        except Exception:
            traceback.print_exc()
            os._exit(1)  # Docker starts the process again and it continues from the log

    while not market.is_loaded:
        await read_next()
    return asyncio.create_task(follow())
