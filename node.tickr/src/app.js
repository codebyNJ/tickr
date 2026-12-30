const express = require('express')
const cors = require('cors')
const config = require('./config')
const routesV1 = require('./routes/v1')

const app = express()

app.use(cors({ origin: config.corsOrigin }))
app.get('/health', (req, res) => res.json({ ok: true }))
app.use('/api/v1', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
}, routesV1)
app.use((req, res) => res.status(404).json({ error: 'Not found' }))

module.exports = app
