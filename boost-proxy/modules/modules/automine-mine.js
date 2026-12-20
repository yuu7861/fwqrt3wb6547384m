'use strict'

const { amInstantFlight } = require('../core/automine/flight-tp')
const { doNextVein } = require('../core/automine/orchestrator')
const { STAGE, signalStageComplete } = require('../core/automine/stages')
const { miningSiteSafe, lavaInPath, isClusterLavaSafe } = require('../core/automine/lava-hazards')

const VERIFY_MS = 500

function syncPlayerPos (player, params) {
  if (player._amMineAnchor) {
    player._amPos = { ...player._amMineAnchor }
  } else if (player._lastPosition) {
    player._amPos = { ...player._lastPosition }
  } else {
    player._amPos = { ...params.position }
  }
}

module.exports = {
  name: 'AutoMineMine',
  description: 'AutoMine TP to cluster centroid + verify (hands off to zip cluster miner)',

  onPlayer (player) {
    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position) return

      if (!player._automineEnabled) {
        player._amPos = data.params.position
        return
      }

      if (player._amPhase === STAGE.IDLE && Date.now() >= (player._amNextAt || 0)) {
        doNextVein(player)
      }

      const params = data.params
      const phase = player._amPhase

      if (phase === STAGE.FLYING && player._amTarget) {
        const dest = player._amTarget
        const lavaMap = player._amLavaMap
        const from = player._amPos || player._lastPosition || params.position
        const cluster = player._amCluster
        if (lavaMap?.size && cluster?.length) {
          if (!isClusterLavaSafe(cluster, dest, lavaMap, from)) {
            console.log('[AutoMine] lava blocked TP — next vein')
            player._amTarget = null
            player._amPhase = STAGE.IDLE
            doNextVein(player)
            syncPlayerPos(player, params)
            return
          }
        }
        amInstantFlight(player, params, dest)
        player._amMineAnchor = { x: dest.x, y: dest.y, z: dest.z }
        player._amTarget = null
        player._amPhase = STAGE.VERIFY
        player._amVerifyAt = Date.now() + VERIFY_MS
        syncPlayerPos(player, params)
        return
      }

      if (phase === STAGE.VERIFY) {
        if (Date.now() < (player._amVerifyAt || 0)) {
          syncPlayerPos(player, params)
          return
        }

        const anc = player._amAnchor
        if (anc && !player._oreMap?.has(`${anc.x},${anc.y},${anc.z}`)) {
          console.log(`[AutoMine] anchor gone @ ${anc.x},${anc.y},${anc.z} — next vein`)
          doNextVein(player)
          syncPlayerPos(player, params)
          return
        }

        const anchor = player._amMineAnchor || params.position
        const lavaMap = player._amLavaMap
        const from = player._amPos || player._lastPosition
        const cluster = player._amCluster
        if (lavaMap?.size && anchor && cluster?.length) {
          if (!isClusterLavaSafe(cluster, anchor, lavaMap, from)) {
            console.log('[AutoMine] lava at verify — skipping cluster')
            doNextVein(player)
            syncPlayerPos(player, params)
            return
          }
        }

        player._amPhase = STAGE.PREMINE_COMPLETE
        signalStageComplete(player, STAGE.PREMINE_COMPLETE)
        syncPlayerPos(player, params)
        return
      }

      syncPlayerPos(player, params)
    })
  }
}