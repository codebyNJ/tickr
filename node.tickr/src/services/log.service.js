const { randomUUID } = require('crypto')
const { Kafka, logLevel } = require('kafkajs')
const config = require('../config')

const topic = config.kafkaTopic
const kafka = new Kafka({ brokers: [config.kafkaBroker], logLevel: logLevel.ERROR })
const producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 })

async function openLog() {
  const admin = kafka.admin()
  await admin.connect()
  const topics = await admin.listTopics()
  if (!topics.includes(topic)) await admin.createTopics({ topics: [{ topic, numPartitions: 1 }] })
  const [{ low, high }] = await admin.fetchTopicOffsets(topic)
  await admin.disconnect()
  return { low: Number(low), high: Number(high) }
}

// Waits until Kafka has stored the message.
async function append(message) {
  await producer.send({ topic, messages: [{ key: config.defaultSymbol, value: JSON.stringify(message) }] })
}

// Reads from far enough back to include at least one saved state, then keeps following.
// A group name used only once means every server gets every message.
async function follow({ low, high }, onMessage) {
  const consumer = kafka.consumer({ groupId: `tickr-${randomUUID()}`, maxWaitTimeInMs: 100 })
  consumer.on(consumer.events.CRASH, () => process.exit(1))
  await consumer.connect()
  await consumer.subscribe({ topic })
  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ message }) => onMessage(JSON.parse(message.value), Number(message.offset)),
  })
  const start = Math.max(low, high - 2 * config.stepsBetweenStates)
  consumer.seek({ topic, partition: 0, offset: String(start) })
  return consumer
}

// Reads what is already stored, then stops.
async function replay(offsets, onMessage) {
  if (offsets.high === offsets.low) return
  let consumer
  await new Promise((resolve, reject) => {
    follow(offsets, (message, offset) => {
      onMessage(message)
      if (offset >= offsets.high - 1) resolve()
    }).then((started) => { consumer = started }, reject)
  })
  await consumer.disconnect()
}

module.exports = { producer, openLog, append, follow, replay }
