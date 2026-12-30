const config = require('../config')

const { tiers } = config
const WORST = tiers.length - 1

// One of these per connection. `level` is an index into config.tiers (0 = best).
function createTierState(now) {
  return { level: 0, forcedLevel: null, badReports: 0, goodReports: 0, lastReportAt: now }
}

function moveTo(state, level) {
  state.level = level
  state.badReports = 0
  state.goodReports = 0
}

const fits = (report, tier, margin = 1) =>
  report.latency <= tier.maxLatency * margin && report.jitter <= tier.maxJitter * margin

// Several reports in a row must agree before the tier moves, one tier at a time.
// A report between "good enough to stay" and "good enough to step up" resets both counts.
function addReport(state, report, now) {
  state.lastReportAt = now

  const isBad = !fits(report, tiers[state.level])
  const isGood = state.level > 0 && fits(report, tiers[state.level - 1], config.stepUpMargin)

  state.badReports = isBad ? state.badReports + 1 : 0
  state.goodReports = isGood ? state.goodReports + 1 : 0

  if (state.badReports >= config.badReportsToStepDown) moveTo(state, state.level + 1)
  else if (state.goodReports >= config.goodReportsToStepUp) moveTo(state, state.level - 1)
}

// No news is bad news: silence moves the connection down.
function checkMissingReports(state, now) {
  if (now - state.lastReportAt < config.reportTimeoutMs) return
  state.lastReportAt = now
  moveTo(state, Math.min(state.level + 1, WORST))
}

// null returns to automatic. Returns false for a tier that does not exist.
function forceTier(state, name) {
  const level = tiers.findIndex((tier) => tier.name === name)
  if (level === -1 && name !== null) return false
  state.forcedLevel = name === null ? null : level
  return true
}

// The automatic level keeps running underneath a forced one.
const getActiveTier = (state) => tiers[state.forcedLevel ?? state.level]

function describeTier(state) {
  const active = getActiveTier(state)
  return {
    type: 'tier',
    tier: active.name,
    automaticTier: tiers[state.level].name,
    isForced: state.forcedLevel !== null,
    updatesPerSecond: 1000 / (active.everySteps * config.stepMs),
  }
}

module.exports = { createTierState, addReport, checkMissingReports, forceTier, getActiveTier, describeTier }
