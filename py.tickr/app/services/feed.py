from app import config

# All prices are whole cents and all quantities are whole 0.0001 BTC units.
# Whole numbers add up exactly, so volume and OHLC never pick up rounding errors.
START_PRICE = 6_400_000
PRICE_STEP = 50
BOOK_LEVELS = 20


class Feed:
    """Makes the market: trades and the order book."""

    def __init__(self, seed: int):
        self.seed = seed & 0xFFFFFFFF
        self.fair_price = float(START_PRICE)
        self.activity = 2.0  # drifts between quiet (1.2) and busy (4), so volume varies over time
        self.trade_id = 0
        self.book_seq = 0
        self.book: dict[str, dict[int, int]] = {"bid": {}, "ask": {}}  # price -> quantity

    def random(self) -> float:
        """Small seeded generator (mulberry32). Same seed = same market every run."""
        self.seed = t = (self.seed + 0x6D2B79F5) & 0xFFFFFFFF
        t = (t ^ (t >> 15)) * (1 | t) & 0xFFFFFFFF
        t = ((t + (t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF) ^ t
        return (t ^ (t >> 14)) / 2**32

    def random_qty(self, largest: int) -> int:
        """Small sizes are common, large ones are rare."""
        r = self.random()
        return 1 + int(r * r * r * largest)

    def set_level(self, changes: list, side: str, price: int, qty: int):
        if qty > 0:
            self.book[side][price] = qty
        else:
            self.book[side].pop(price, None)
        changes.append((side, price, qty))

    def move_book(self, changes: list):
        """Moves the book so it surrounds the fair price, and changes one size on each side."""
        best_bid = int(self.fair_price / PRICE_STEP) * PRICE_STEP
        ranges = {
            "bid": range(best_bid - (BOOK_LEVELS - 1) * PRICE_STEP, best_bid + 1, PRICE_STEP),
            "ask": range(best_bid + PRICE_STEP, best_bid + BOOK_LEVELS * PRICE_STEP + 1, PRICE_STEP),
        }
        for side, prices in ranges.items():
            levels = self.book[side]
            for price in [p for p in levels if p not in prices]:
                self.set_level(changes, side, price, 0)
            for price in prices:
                if price not in levels:
                    self.set_level(changes, side, price, self.random_qty(30_000))
            changed = prices[int(self.random() * BOOK_LEVELS)]
            self.set_level(changes, side, changed, self.random_qty(30_000))

    def make_trade(self, changes: list, time: int) -> dict:
        """A buyer takes from the lowest ask, a seller takes from the highest bid."""
        side = "buy" if self.random() < 0.5 else "sell"
        book_side = "ask" if side == "buy" else "bid"
        price = min(self.book["ask"]) if side == "buy" else max(self.book["bid"])
        available = self.book[book_side][price]
        qty = min(self.random_qty(8_000), available)

        self.set_level(changes, book_side, price, available - qty)
        self.trade_id += 1
        return {"id": self.trade_id, "time": time, "price": price, "qty": qty, "side": side}

    def step(self, time: int) -> tuple[list[dict], dict]:
        """One step of the market: the price drifts, the book follows, some trades happen."""
        changes: list = []
        self.fair_price *= 1 + (self.random() + self.random() + self.random() - 1.5) * 0.00004
        self.move_book(changes)

        self.activity = min(4, max(1.2, self.activity + (self.random() - 0.5) * 0.06))
        trades = [self.make_trade(changes, time) for _ in range(int(self.random() * self.activity))]

        self.book_seq += 1
        return trades, {"type": "book", "seq": self.book_seq, "changes": changes}

    def get_generator(self) -> dict:
        return {"seed": self.seed, "fairPrice": self.fair_price, "activity": self.activity}

    def set_generator(self, generator: dict):
        self.seed = generator["seed"]
        self.fair_price = generator["fairPrice"]
        self.activity = generator["activity"]

    def load_state(self, state: dict):
        self.set_generator(state["generator"])
        self.trade_id = state["tradeId"]
        self.book_seq = state["snapshot"]["seq"]
        self.book = {"bid": dict(state["snapshot"]["bids"]), "ask": dict(state["snapshot"]["asks"])}

    def apply_step(self, step: dict):
        """Repeats a step made by the engine."""
        self.set_generator(step["generator"])
        if step["trades"]:
            self.trade_id = step["trades"][-1]["id"]
        self.book_seq = step["update"]["seq"]
        for side, price, qty in step["update"]["changes"]:
            self.set_level([], side, price, qty)

    def snapshot(self) -> dict:
        return {
            "symbol": config.SYMBOL,
            "seq": self.book_seq,
            "bids": sorted(self.book["bid"].items(), reverse=True),
            "asks": sorted(self.book["ask"].items()),
        }
