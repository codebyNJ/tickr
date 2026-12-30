const { setTimeout: sleep } = require('timers/promises')
const config = require('../config')
const feed = require('./feed.service')
const candleService = require('./candle.service')

function runStep(time) {
  const { trades, bookUpdate } = feed.step(time)
  trades.forEach(candleService.addTrade)
  return { trades, bookUpdate }
}

// History comes from the same generator and the same candle code as live data.
function buildHistory() {
  const now = Date.now()
  const steps = (config.historyHours * 3_600_000) / config.stepMs
  for (let i = steps; i > 0; i--) runStep(now - i * config.stepMs)
}

// ---- Role "all": everything in this process ----

function startMarket(onStep) {
  buildHistory()
  setInterval(() => onStep(runStep(Date.now()).bookUpdate), config.stepMs)
}

// ---- Roles "engine" and "server": the market goes through Kafka ----

let isLoaded = false

const getStateMessage = () => ({ type: 'state', ...feed.getState(), ...candleService.getState() })

function getStepMessage({ trades, bookUpdate }) {
  return { type: 'step', generator: feed.getGenerator(), trades, update: bookUpdate }
}

// Applies one message from the log. Returns the book update, or null if there is nothing new:
// Kafka may deliver a message twice, and steps before the first state cannot be used.
function applyMessage(message) {
  if (message.type === 'state') {
    if (isLoaded) return null
    feed.loadState(message)
    candleService.loadState(message)
    isLoaded = true
    return null
  }
  if (!isLoaded || message.update.seq <= feed.getBookSnapshot().seq) return null
  feed.applyStep(message)
  message.trades.forEach(candleService.addTrade)
  return message.update
}

// Only one engine may run per symbol. It waits for Kafka to store each step before making
// the next one, so browsers never see something that could be lost.
async function runEngine() {
  const log = require('./log.service')
  await log.replay(await log.openLog(), applyMessage)
  if (isLoaded) console.log(`Engine continues after step ${feed.getBookSnapshot().seq}`)
  else {
    buildHistory()
    console.log('Engine starts a new market')
  }

  await log.producer.connect()
  let nextStep = Date.now()
  for (let i = 0; ; i++) {
    if (i % config.stepsBetweenStates === 0) await log.append(getStateMessage())
    await log.append(getStepMessage(runStep(Date.now())))
    nextStep = Math.max(nextStep + config.stepMs, Date.now())
    await sleep(nextStep - Date.now())
  }
}

// Resolves once the market is loaded, so the server never answers with an empty one.
async function followEngine(onStep) {
  const log = require('./log.service')
  const offsets = await log.openLog()
  await new Promise((resolve, reject) => {
    log.follow(offsets, (message) => {
      const bookUpdate = applyMessage(message)
      if (bookUpdate) onStep(bookUpdate)
      if (isLoaded) resolve()
    }).catch(reject)
  })
}

module.exports = { startMarket, runEngine, followEngine, getStateMessage, getStepMessage, applyMessage, runStep }
