from app import config


class Candles:
    """Turns every trade into OHLCV candles, whatever tier the clients are on."""

    def __init__(self):
        self.lists: dict[str, list[dict]] = {name: [] for name in config.INTERVALS}  # oldest first
        self.recent: list[dict] = []  # newest last

    def add(self, trade: dict):
        self.recent.append(trade)
        if len(self.recent) > config.MAX_TRADES:
            self.recent.pop(0)

        price = trade["price"]
        for interval, length in config.INTERVALS.items():
            candles = self.lists[interval]
            time = trade["time"] // length * length
            if candles:
                # If the server clock steps back, the trade joins the newest candle
                # instead of reopening an old one.
                time = max(time, candles[-1]["time"])

            if candles and candles[-1]["time"] == time:
                last = candles[-1]
                last["high"] = max(last["high"], price)
                last["low"] = min(last["low"], price)
                last["close"] = price
                last["volume"] += trade["qty"]
                last["lastTradeId"] = trade["id"]
            else:
                candles.append({
                    "time": time,
                    "open": price,
                    "high": price,
                    "low": price,
                    "close": price,
                    "volume": trade["qty"],
                    "lastTradeId": trade["id"],
                })
                if len(candles) > config.MAX_CANDLES:
                    candles.pop(0)

    def load_state(self, state: dict):
        self.lists = state["candles"]
        self.recent = state["trades"]

    def since(self, interval: str, time: int) -> list[dict]:
        return [c for c in self.lists[interval] if c["time"] >= time]

    def trades_after(self, trade_id: int) -> list[dict]:
        return [t for t in self.recent if t["id"] > trade_id]

    def day_stats(self) -> dict | None:
        """Open, high, low and volume of the last 24 hours, built from the 5m candles."""
        day = self.lists["5m"][-288:]
        if not day:
            return None
        return {
            "open": day[0]["open"],
            "high": max(c["high"] for c in day),
            "low": min(c["low"] for c in day),
            "volume": sum(c["volume"] for c in day),
        }
