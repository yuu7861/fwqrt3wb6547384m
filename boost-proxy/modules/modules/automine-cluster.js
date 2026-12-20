'use strict'

const { amInstantFlight } = require('../core/automine/flight-tp')
const {
  runMiningTick,
  injectBreakActions,
  handleBreakConfirm,
  buildRepositionDest
} = require('../core/automine/ore-miner')
const { startClusterPhase, finishClusterPhase } = require('../core/automine/orchestrator')
const { STAGE } = require('../core/automine/stages')
const { repositionSafe } = require('../core/automine/lava-hazards')

module.exports = {
  name: 'AutoMineCluster',
  description: 'AutoMine zip-style cluster ore mining (starts on premine_complete)',

  onPlayer (player) {
    player.on('automine:stage', (stage) => {
      if (!player._automineEnabled) return
      if (stage === STAGE.PREMINE_COMPLETE) {
        startClusterPhase(player)
      }
    })

    player.on('serverbound', (data) => {
      if (!player._automineEnabled || player._amPhase !== STAGE.CLUSTER) return
      if (data.name !== 'player_auth_input' || !data.params?.position) return

      const params = data.params
      const onClusterDone = () => finishClusterPhase(player)
      const result = runMiningTick(player, params)

      if (Array.isArray(result) && result.length) {
        injectBreakActions(player, params, result)
      }

      if (result?.reposition) {
        const dest = buildRepositionDest(player, result.reposition)
        const from = player._amMineAnchor || params.position
        if (!repositionSafe(player._amLavaMap, from, dest)) {
          console.log('[AutoMine] reposition blocked by lava')
          return
        }
        amInstantFlight(player, params, dest)
        player._amMineAnchor = { x: dest.x, y: dest.y, z: dest.z }
        player._amPos = { ...player._amMineAnchor }
        player._amRepositioning = true
      }

      if (result?.done) {
        onClusterDone()
      }
    })

    player.on('clientbound', (data) => {
      if (!player._automineEnabled || player._amPhase !== STAGE.CLUSTER) return
      if (data.name === 'level_event' || data.name === 'update_block') {
        handleBreakConfirm(player, data)
      }
    })
  }
}