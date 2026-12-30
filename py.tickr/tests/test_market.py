import json

from app.services.candles import Candles
from app.services.engine import apply_message, state_message, step_message
from app.services.feed import Feed
from app.services.market import Market
from app.services.tier import TierState

START = 1_800_000_000_000


def send_reports(state: TierState, latency: float, count: int):
    for _ in range(count):
        state.add_report(latency, 5, START)


def test_tier_steps_down_only_after_three_bad_reports_in_a_row():
    state = TierState(START)
    send_reports(state, 300, 2)
    send_reports(state, 20, 1)
    send_reports(state, 300, 2)
    assert state.active.name == "full"
    send_reports(state, 300, 1)
    assert state.active.name == "degraded"


def test_tier_steps_up_only_after_five_clearly_good_reports():
    state = TierState(START)
    send_reports(state, 300, 3)
    send_reports(state, 140, 20)  # under the 150 ms limit, but not by enough
    assert state.active.name == "degraded"
    send_reports(state, 20, 4)
    assert state.active.name == "degraded"
    send_reports(state, 20, 1)
    assert state.active.name == "full"


def test_missing_reports_step_the_tier_down_every_five_seconds():
    state = TierState(START)
    state.check_missing_reports(START + 4999)
    assert state.active.name == "full"
    state.check_missing_reports(START + 5000)
    assert state.active.name == "degraded"
    state.check_missing_reports(START + 10_000)
    assert state.active.name == "minimal"


def test_forced_tier_hides_the_automatic_one():
    state = TierState(START)
    assert state.force("minimal")
    assert not state.force("turbo")
    assert state.active.name == "minimal"
    state.force(None)
    assert state.active.name == "full"


def test_candles_add_up_even_when_the_clock_steps_back():
    candles = Candles()
    candles.add({"id": 1, "time": START + 60_100, "price": 100, "qty": 1})
    candles.add({"id": 2, "time": START + 60_200, "price": 130, "qty": 2})
    candles.add({"id": 3, "time": START + 59_900, "price": 90, "qty": 3})  # clock stepped back over the minute
    candles.add({"id": 4, "time": START + 60_300, "price": 110, "qty": 4})
    assert candles.lists["1m"] == [
        {"time": START + 60_000, "open": 100, "high": 130, "low": 90, "close": 110, "volume": 10, "lastTradeId": 4}
    ]


def test_seed_42_always_makes_the_same_market_in_every_language():
    feed = Feed(42)
    last = None
    for _ in range(10_000):
        trades, _ = feed.step(START)
        last = trades[-1] if trades else last
    assert last == {"id": 5897, "time": START, "price": 6411100, "qty": 1388, "side": "buy"}


def test_a_server_rebuilds_the_same_market_from_the_log():
    def send(message: dict) -> dict:
        return json.loads(json.dumps(message))

    engine, server = Market(), Market()
    assert apply_message(server, send(step_message(engine, START))) is None  # no state yet
    apply_message(server, send(state_message(engine)))
    for i in range(700):
        step = send(step_message(engine, START + i * 100))
        apply_message(server, step)
    assert apply_message(server, step) is None  # delivered twice
    assert send(state_message(server)) == send(state_message(engine))
