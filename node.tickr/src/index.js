const http = require('http')
const app = require('./app')
const config = require('./config')
const { buildHistory, startMarket } = require('./services/market.service')
const { attachMarketSocket } = require('./socket/market.socket')

buildHistory()

const server = http.createServer(app)
const { onMarketStep } = attachMarketSocket(server)
startMarket(onMarketStep)

server.listen(config.port, () => {
  console.log(`REST       http://localhost:${config.port}/api/v1/market`)
  console.log(`WebSocket  ws://localhost:${config.port}/ws`)
})
