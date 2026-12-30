import os
from dataclasses import dataclass
from math import inf

PORT = int(os.getenv("PORT", "4100"))
SEED = int(os.getenv("SEED", "42"))
HISTORY_HOURS = int(os.getenv("HISTORY_HOURS", "24"))
CORS_ORIGIN = os.getenv("CORS_ORIGIN", "*")

# all:    one process does everything, no Kafka needed
# engine: moves the market and writes every step to Kafka
# server: reads the steps from Kafka and serves browsers. Run as many as you need
ROLE = os.getenv("ROLE", "all")
KAFKA_BROKER = os.getenv("KAFKA_BROKER", "localhost:9092")
KAFKA_TOPIC = "market"
# The engine saves the full state every 600 steps (1 minute), so a new process reads at most a minute of steps.
STEPS_BETWEEN_STATES = 600

SYMBOL = "BTC-USD"

# The market moves one step every 100 ms.
STEP_MS = 100

# Interval name -> length in milliseconds.
INTERVALS = {"10s": 10_000, "1m": 60_000, "5m": 300_000}
MAX_CANDLES = 500
MAX_TRADES = 30


@dataclass(frozen=True)
class Tier:
    name: str
    every_steps: int
    max_latency: float
    max_jitter: float


# Best to worst. A chart update is sent every `every_steps` market steps.
# A connection fits a tier while latency and jitter stay under its limits.
TIERS = [
    Tier("full", every_steps=1, max_latency=150, max_jitter=50),
    Tier("degraded", every_steps=5, max_latency=400, max_jitter=150),
    Tier("minimal", every_steps=20, max_latency=inf, max_jitter=inf),
]
BAD_REPORTS_TO_STEP_DOWN = 3
GOOD_REPORTS_TO_STEP_UP = 5
# To step up, a report must be under 80% of the better tier's limits.
STEP_UP_MARGIN = 0.8
# Every 5 s without a report moves the connection down one tier.
REPORT_TIMEOUT_MS = 5000

# The web app sends about 2 messages a second.
MAX_MESSAGES_PER_SECOND = 20
MAX_CLIENTS = int(os.getenv("MAX_CLIENTS", "5000"))
