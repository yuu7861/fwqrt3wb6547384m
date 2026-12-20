'use strict'

const { initLegacyState, stopAutomine } = require('./orchestrator')

function initAutoMineState (player) {
  initLegacyState(player)
}

function resetClusterState (player) {
  player._amBreakQueue = []
}

function cancelAutoMine (player) {
  stopAutomine(player)
}

module.exports = { initAutoMineState, resetClusterState, cancelAutoMine }