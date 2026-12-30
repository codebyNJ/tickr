const config = {
  port: Number(process.env.PORT ?? 4100),
  seed: Number(process.env.SEED ?? 42),
  historyHours: Number(process.env.HISTORY_HOURS ?? 24),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',

  // all:    one process does everything, no Kafka needed
  // engine: moves the market and writes every step to Kafka
  // server: reads the steps from Kafka and serves browsers. Run as many as you need
  role: process.env.ROLE ?? 'all',
  kafkaBroker: process.env.KAFKA_BROKER ?? 'localhost:9092',
  kafkaTopic: 'market',
  // The engine saves the full state every 600 steps (1 minute), so a new process reads at most a minute of steps.
  stepsBetweenStates: 600,

  // Markets in the watchlist. Prices are in cents. With Kafka only the default one runs.
  symbols: {
    'BTC-USD': { startPrice: 6_400_000, priceStep: 50 },
    'ETH-USD': { startPrice: 320_000, priceStep: 5 },
    'SOL-USD': { startPrice: 18_000, priceStep: 1 },
    'LTC-USD': { startPrice: 8_500, priceStep: 1 },
  },
  defaultSymbol: 'BTC-USD',
  stepsBetweenQuotes: 10,

  // The market moves one step every 100 ms.
  stepMs: 100,

  // Interval name -> length in milliseconds.
  intervals: { '10s': 10_000, '1m': 60_000, '5m': 300_000 },
  maxCandles: 500,
  maxTrades: 30,

  // Best to worst. A chart update is sent every `everySteps` market steps.
  // A connection fits a tier while latency and jitter stay under its limits.
  tiers: [
    { name: 'full', everySteps: 1, maxLatency: 150, maxJitter: 50 },
    { name: 'degraded', everySteps: 5, maxLatency: 400, maxJitter: 150 },
    { name: 'minimal', everySteps: 20, maxLatency: Infinity, maxJitter: Infinity },
  ],
  badReportsToStepDown: 3,
  goodReportsToStepUp: 5,
  // To step up, a report must be under 80% of the better tier's limits.
  stepUpMargin: 0.8,
  // Every 5 s without a report moves the connection down one tier.
  reportTimeoutMs: 5000,

  // The web app sends about 2 messages a second.
  maxMessagesPerSecond: 20,
  maxClients: Number(process.env.MAX_CLIENTS ?? 5000),
}

module.exports = config
