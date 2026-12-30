const express = require('express')

const router = express.Router()

router.use('/market', require('./market/market.route'))

module.exports = router
