'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const {
  bindKaEntityTracking,
  isValidTarget,
  queueEntityAttack,
  sendAuraBurstPos,
  kaEq
} = require('../core/ka-entities')

const BURST_GUARD_MS = 250
module.exports = {
  name: 'BoostAura',
  description: '100 block killaura',

  onPlayer (player, relay) {
    player._boostauraEnabled = false
    player._boostauraDebug = false
    player._boostauraReach = 100.0
    player._boostauraDelay = 250
    player._boostauraLastAttack = 0
    player._boostauraPos = player._boostauraPos || { x: 0, y: 0, z: 0 }
    player._boostauraRot = player._boostauraRot || { pitch: 0, yaw: 0 }
    player._boostauraGuardUntil = 0
    player._kaEntities = player._kaEntities || new Map()
    bindKaEntityTracking(player)

    player.on('clientbound', (data, des) => {
      const myRid = player._boostauraRid || player._kaRid || player._kaRuntimeId

      if (data.name === 'entity_event' && data.params &&
          data.params.event_id === 'death_smoke_cloud' &&
          kaEq(data.params.runtime_entity_id, myRid)) {
        player._boostauraEnabled = false
        player._boostauraGuardUntil = 0
      }
      if (data.name === 'change_dimension' || data.name === 'transfer' || data.name === 'respawn') {
        player._boostauraEnabled = false
        player._boostauraGuardUntil = 0
      }

      if (player._boostauraEnabled && Date.now() < player._boostauraGuardUntil) {
        if (data.name === 'correct_player_movement') {
          des.canceled = true
          return
        }
        if (data.name === 'move_player' && data.params &&
            kaEq(data.params.runtime_id, myRid)) {
          const live = player._boostauraPos
          if (live && data.params.position) {
            const p = data.params.position
            const big = Math.abs(p.x - live.x) > 200 ||
                        Math.abs(p.y - live.y) > 200 ||
                        Math.abs(p.z - live.z) > 200
            if (!big) {
              des.canceled = true
              return
            }
          }
        }
      }

      if (data.name === 'change_dimension' || data.name === 'transfer' || data.name === 'respawn') {
        player._boostauraGuardUntil = 0
      }
    })

    player._boostauraInterval = setInterval(() => {
      if (!player._boostauraEnabled) return
      const myRid = player._boostauraRid || player._kaRid || player._kaRuntimeId
      if (!player.upstream || myRid == null) return

      const now = Date.now()
      if (now - player._boostauraLastAttack < player._boostauraDelay) return

      let closest = null
      let minDist = player._boostauraReach
      for (const [rid, ent] of player._kaEntities) {
        const hit = isValidTarget(player, rid, ent, myRid, player._boostauraReach)
        if (!hit) continue
        if (hit.dist < minDist) {
          minDist = hit.dist
          closest = { rid: hit.rid, x: ent.x, y: ent.y, z: ent.z }
        }
      }
      if (!closest) return
      player._boostauraLastAttack = now
      if (player._boostauraDebug) {
        sendMsg(player, theme.line('BoostAura', `Hit ${closest.rid} @ ${minDist.toFixed(1)}m (${player._kaEntities.size} tracked)`))
      }

      player._boostauraGuardUntil = now + BURST_GUARD_MS

      const start = { x: player._boostauraPos.x, y: player._boostauraPos.y, z: player._boostauraPos.z }
      const end   = { x: closest.x, y: closest.y, z: closest.z }
      const dist  = Math.sqrt(
        Math.pow(end.x - start.x, 2) +
        Math.pow(end.y - start.y, 2) +
        Math.pow(end.z - start.z, 2)
      )
      const steps = Math.max(1, Math.floor(dist / 3.0))

      for (let i = 0; i <= steps; i++) {
        const r = i / steps
        sendAuraBurstPos(player, {
          x: start.x + (end.x - start.x) * r,
          y: start.y + (end.y - start.y) * r,
          z: start.z + (end.z - start.z) * r
        })
      }

      queueEntityAttack(player, closest.rid, end, { x: closest.x, y: closest.y, z: closest.z })

      const swingPkt = {
        action_id: 'swing_arm',
        runtime_entity_id: BigInt(myRid),
        data: 0,
        has_swing_source: true,
        swing_source: 'interact'
      }
      try { player.upstream.queue('animate', swingPkt) } catch (e) {}
      try { player.queue('animate', swingPkt) } catch (e) {}

      for (let i = steps; i >= 0; i--) {
        const r = i / steps
        sendAuraBurstPos(player, {
          x: start.x + (end.x - start.x) * r,
          y: start.y + (end.y - start.y) * r,
          z: start.z + (end.z - start.z) * r
        })
      }

      const live = player._boostauraPos
      if (live && (live.x !== start.x || live.y !== start.y || live.z !== start.z)) {
        sendAuraBurstPos(player, live)
        try {
          player.queue('move_player', {
            runtime_id: Number(myRid),
            position: { x: live.x, y: live.y, z: live.z },
            pitch: player._boostauraRot.pitch,
            yaw: player._boostauraRot.yaw,
            head_yaw: player._boostauraRot.yaw,
            mode: 'teleport',
            on_ground: true,
            ridden_runtime_id: 0,
            teleport: { cause: 'unknown', source_entity_type: 0 },
            tick: 0n
          })
        } catch (e) {}
      }
    }, 1000 / 60)

    player.on('close', () => clearInterval(player._boostauraInterval))
  },

  onEnable (relay) {
    registerCommand('boostaura', '100 block killaura (.boostaura on/off/range/debug)', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      if (cmd === 'on') {
        player._boostauraEnabled = true
        sendMsg(player, theme.toggle('BoostAura', true, `(${player._boostauraReach} blocks)`))
      } else if (cmd === 'off') {
        player._boostauraEnabled = false
        player._boostauraGuardUntil = 0
        sendMsg(player, theme.toggle('BoostAura', false))
      } else if (cmd === 'range') {
        player._boostauraReach = parseFloat(args[1]) || 100.0
        sendMsg(player, theme.line('BoostAura', `Range: ${player._boostauraReach}`))
      } else if (cmd === 'debug') {
        player._boostauraDebug = !player._boostauraDebug
        const n = player._kaEntities
          ? [...player._kaEntities.values()].filter(e => e.type === 'player').length
          : 0
        sendMsg(player, theme.line('BoostAura', `Debug ${player._boostauraDebug ? '§aON' : '§cOFF'} §7· §f${n} §7players tracked`))
      } else {
        sendMsg(player, theme.line('BoostAura', '.boostaura on/off/range <n>/debug'))
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }