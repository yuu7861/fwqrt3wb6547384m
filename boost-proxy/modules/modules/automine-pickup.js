'use strict'

const { startPickupPhase } = require('../core/automine/orchestrator')
const { runPickupTick } = require('../core/automine/pickup')
const { STAGE, signalStageComplete } = require('../core/automine/stages')

module.exports = {
  name: 'AutoMinePickup',
  description: 'AutoMine item pickup sweep + next cluster (starts on cluster_complete)',

  onPlayer (player) {
    player.on('automine:stage', (stage) => {
      if (!player._automineEnabled) return
      if (stage === STAGE.CLUSTER_COMPLETE) {
        startPickupPhase(player)
      }
    })

    player.on('serverbound', (data) => {
      if (!player._automineEnabled || player._amPhase !== STAGE.PICKUP) return
      if (data.name !== 'player_auth_input' || !data.params?.position) return

      player._amPos = { ...data.params.position }
      const result = runPickupTick(player, data.params)
      if (result.done) {
        console.log('[AutoMine] pickup done — next cluster')
        player._amPhase = STAGE.PICKUP_COMPLETE
        signalStageComplete(player, STAGE.PICKUP_COMPLETE)
      }
    })
  }
}