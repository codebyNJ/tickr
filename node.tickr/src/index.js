const http = require('http')
const app = require('./app')
const config = require('./config')
const { followEngine, runEngine, startMarket } = require('./services/market.service')
const { attachMarketSocket } = require('./socket/market.socket')

async function main() {
  if (config.role === 'engine') return runEngine()

  const server = http.createServer(app)
  const { onMarketStep } = attachMarketSocket(server)
  await (config.role === 'server' ? followEngine(onMarketStep) : startMarket(onMarketStep))

  server.listen(config.port, () => {
    console.log(`REST       http://localhost:${config.port}/api/v1/market`)
    console.log(`WebSocket  ws://localhost:${config.port}/ws`)
  })
}

// Stop on any error. Docker starts the process again and it continues from the log.
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
