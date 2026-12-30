const express = require('express')
const marketController = require('./market.controller')

const router = express.Router()

router.get('/book', marketController.getBook)
router.get('/candles', marketController.getCandles)

module.exports = router
