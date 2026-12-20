'use strict'

/** @deprecated Use orchestrator.js — kept for any stale imports */
const {
  startAutomine,
  stopAutomine,
  doNextVein,
  initLegacyState
} = require('./orchestrator')

function startNextCluster (player) {
  doNextVein(player)
  return !!(player._amCluster?.length)
}

function cancelAutoMine (player) {
  stopAutomine(player)
}

function handleAuthInput () {}

module.exports = {
  startNextCluster,
  handleAuthInput,
  cancelAutoMine,
  initAutoMineState: initLegacyState
}