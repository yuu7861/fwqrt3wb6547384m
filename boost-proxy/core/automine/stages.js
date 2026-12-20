'use strict'

const STAGE = {
  IDLE: 'idle',
  FLYING: 'flying',
  VERIFY: 'verify',
  HEAD_CLEAR: 'headclear',
  DIG_DOWN: 'digdown',
  PREMINE_COMPLETE: 'premine_complete',
  CLUSTER: 'cluster',
  CLUSTER_COMPLETE: 'cluster_complete',
  PICKUP: 'pickup',
  PICKUP_COMPLETE: 'pickup_complete'
}

function signalStageComplete (player, stage) {
  player._amLastStageComplete = stage
  console.log(`[AutoMine] stage complete: ${stage}`)
  if (typeof player.emit === 'function') {
    player.emit('automine:stage', stage)
  }
}

function initStageRouter (player) {
  if (player._amStageRouterInit) return
  player._amStageRouterInit = true

  player.on('automine:stage', (stage) => {
    if (!player._automineEnabled) return
    const { getState, doNextVein } = require('./orchestrator')
    if (!getState(player).active) return
    if (stage === STAGE.PICKUP_COMPLETE) {
      player._amPhase = STAGE.IDLE
      player._amNextAt = 0
      player._amMineAnchor = null
      doNextVein(player)
    }
  })
}

module.exports = {
  STAGE,
  signalStageComplete,
  initStageRouter
}