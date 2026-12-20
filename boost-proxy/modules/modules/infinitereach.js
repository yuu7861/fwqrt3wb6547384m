'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { bindKaEntityTracking, isValidTarget, kaEq } = require('../core/ka-entities')
const { runLbreachBurst } = require('../core/lbreach-burst')

const BURST_GUARD_MS = 120

module.exports = {
  name: 'lbreach',
  description: '100 block killaura',

  onPlayer (player, relay) {
    if (player._lbreachEnabled === undefined) player._lbreachEnabled = false
    player._lbreachDebug = false
    player._lbreachHitlogs = false
    player._lbreachReach = 100.0
    player._lbreachDelay = 250
    player._lbreachLastAttack = 0
    player._lbreachGuardUntil = 0

    if (!player._kaEntities) player._kaEntities = new Map()
    bindKaEntityTracking(player)

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._lbreachRid = data.params.runtime_entity_id
        player._kaRuntimeId = player._lbreachRid
        return
      }

      if (data.name === 'change_dimension' || data.name === 'transfer' || data.name === 'respawn' || (data.name === 'play_status' && data.params?.status === 'player_spawn')) {
        player._lbreachGuardUntil = 0
      }

      const myRid = player._lbreachRid || player._kaRid || player._kaRuntimeId

      if (player._lbreachEnabled && Date.now() < player._lbreachGuardUntil) {
        if (data.name === 'correct_player_movement') {
          des.canceled = true
          return
        }
        if (data.name === 'move_player' && data.params && kaEq(data.params.runtime_id, myRid)) {
          const live = player._kaPos
          if (live && data.params.position) {
            const pos = data.params.position
            const big = Math.abs(pos.x - live.x) > 200 || Math.abs(pos.y - live.y) > 200 || Math.abs(pos.z - live.z) > 200
            if (!big) {
              des.canceled = true
              return
            }
          }
        }
      }
    })

    player._lbreachInterval = setInterval(() => {
      if (!player._lbreachEnabled || !player.upstream) return
      const myRid = player._lbreachRid || player._kaRid || player._kaRuntimeId
      if (myRid == null) return

      const now = Date.now()
      if (now - player._lbreachLastAttack < player._lbreachDelay) return

      let closest = null
      let minDist = player._lbreachReach

      for (const [rid, ent] of player._kaEntities) {
        const hit = isValidTarget(player, rid, ent, myRid, player._lbreachReach)
        if (!hit) continue

        if (hit.dist < minDist) {
          minDist = hit.dist
          closest = { rid: hit.rid, x: ent.x, y: ent.y, z: ent.z, name: ent.name || '' }
        }
      }

      if (!closest) return

      player._lbreachLastAttack = now
      player._lbreachGuardUntil = now + BURST_GUARD_MS

      const liveStart = player._kaPos
      if (!liveStart) return

      const end = { x: closest.x, y: closest.y, z: closest.z }

      const attacked = runLbreachBurst(player, closest.rid, end, {
        forceBurst: true,
        startPos: liveStart,
        entityMap: player._kaEntities
      })

      if (attacked) {
        if (player._lbreachDebug) {
          sendMsg(player, theme.line('lbreach', `Hit: ${closest.name || closest.rid} @ ${minDist.toFixed(1)}m`))
        }
        if (player._lbreachHitlogs) {
          sendMsg(player, theme.line('lbreach', `hit: ${closest.rid}`))
        }
      }
    }, 1000 / 60)

    player.on('close', () => {
      if (player._lbreachInterval) {
        clearInterval(player._lbreachInterval)
        player._lbreachInterval = null
      }
    })
  },

  onEnable (relay) {
    registerCommand('lbreach', '100 block killaura', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      if (cmd === 'range') {
        player._lbreachReach = parseFloat(args[1]) || 100.0
        sendMsg(player, theme.line('lbreach', `Range: ${player._lbreachReach}`))
      } else if (cmd === 'debug') {
        player._lbreachDebug = !player._lbreachDebug
        sendMsg(player, theme.line('lbreach', `Debug: ${player._lbreachDebug}`))
      } else if (cmd === 'hitlogs') {
        player._lbreachHitlogs = !player._lbreachHitlogs
        sendMsg(player, theme.line('lbreach', `Hitlogs: ${player._lbreachHitlogs}`))
      } else {
        if (!player._disablerEnabled) {
          sendMsg(player, theme.error('enable .disabler on before lbreach'))
          return
        }
        player._lbreachEnabled = !player._lbreachEnabled
        if (!player._lbreachEnabled) {
          player._lbreachGuardUntil = 0
        }
        sendMsg(player, theme.toggle('lbreach', player._lbreachEnabled))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'LBreachAction',
        values: ['range', 'debug', 'hitlogs'],
        optional: true
      },
      value: {
        type: 'float',
        optional: true
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }