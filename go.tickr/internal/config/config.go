package config

import (
	"math"
	"os"
	"strconv"
)

const (
	Symbol = "BTC-USD"

	KafkaTopic = "market"
	// The engine saves the full state every 600 steps (1 minute), so a new process reads at most a minute of steps.
	StepsBetweenStates = 600

	// The market moves one step every 100 ms.
	StepMs = 100

	MaxCandles = 500
	MaxTrades  = 30

	BadReportsToStepDown = 3
	GoodReportsToStepUp  = 5
	// To step up, a report must be under 80% of the better tier's limits.
	StepUpMargin = 0.8
	// Every 5 s without a report moves the connection down one tier.
	ReportTimeoutMs = 5000

	// The web app sends about 2 messages a second.
	MaxMessagesPerSecond = 20
)

var (
	Port         = env("PORT", "4100")
	Seed         = envInt("SEED", 42)
	HistoryHours = envInt("HISTORY_HOURS", 24)
	CorsOrigin   = env("CORS_ORIGIN", "*")
	MaxClients   = envInt("MAX_CLIENTS", 5000)

	// all:    one process does everything, no Kafka needed
	// engine: moves the market and writes every step to Kafka
	// server: reads the steps from Kafka and serves browsers. Run as many as you need
	Role        = env("ROLE", "all")
	KafkaBroker = env("KAFKA_BROKER", "localhost:9092")
)

// Interval name -> length in milliseconds.
var Intervals = map[string]int64{"10s": 10_000, "1m": 60_000, "5m": 300_000}

type Tier struct {
	Name       string
	EverySteps int
	MaxLatency float64
	MaxJitter  float64
}

// Best to worst. A chart update is sent every EverySteps market steps.
// A connection fits a tier while latency and jitter stay under its limits.
var Tiers = []Tier{
	{Name: "full", EverySteps: 1, MaxLatency: 150, MaxJitter: 50},
	{Name: "degraded", EverySteps: 5, MaxLatency: 400, MaxJitter: 150},
	{Name: "minimal", EverySteps: 20, MaxLatency: math.Inf(1), MaxJitter: math.Inf(1)},
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func envInt(name string, fallback int) int {
	if value, err := strconv.Atoi(os.Getenv(name)); err == nil {
		return value
	}
	return fallback
}
