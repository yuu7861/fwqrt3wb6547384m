'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'lbreach',
  description: '100 block killaura',

  onPlayer (player, relay) {
    player._lbreachEnabled = false
    player._lbreachDebug = false
    player._lbreachHitlogs = false
    player._lbreachReach = 100.0
    player._lbreachDelay = 250
    player._lbreachLastAttack = 0
    player._lbreachPos = { x: 0, y: 0, z: 0 }
    player._lbreachRot = { pitch: 0, yaw: 0 }

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._lbreachPos = data.params.position
        player._lbreachRot = { pitch: data.params.pitch || 0, yaw: data.params.yaw || 0 }
      }
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._lbreachRid = Number(data.params.runtime_entity_id)
      }
    })

    player._lbreachInterval = setInterval(() => {
      if (!player._lbreachEnabled) return
      const now = Date.now()
      if (now - player._lbreachLastAttack < player._lbreachDelay) return

      let closest = null
      let minDist = player._lbreachReach
      for (const [rid, ent] of player._kaEntities || []) {
        if (ent.type !== 'player') continue
        const dx = ent.x - player._lbreachPos.x
        const dy = ent.y - player._lbreachPos.y
        const dz = ent.z - player._lbreachPos.z
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (dist < minDist) {
          minDist = dist
          closest = { rid: Number(rid), x: ent.x, y: ent.y, z: ent.z }
        }
      }
      if (!closest) return
      player._lbreachLastAttack = now
      if (player._lbreachDebug) sendMsg(player, theme.line('lbreach', `Hit player: ${closest.rid}`))
      if (player._lbreachHitlogs) sendMsg(player, theme.line('lbreach', `hit: ${closest.rid}`))

      const start = { ...player._lbreachPos }
      const end = { x: closest.x, y: closest.y, z: closest.z }
      const dist = Math.sqrt(Math.pow(end.x - start.x, 2) + Math.pow(end.y - start.y, 2) + Math.pow(end.z - start.z, 2))
      const steps = Math.max(1, Math.floor(dist / 3.0))

      for (let i = 0; i <= steps; i++) {
        const r = i / steps
        sendPos(player, { x: start.x + (end.x - start.x) * r, y: start.y + (end.y - start.y) * r, z: start.z + (end.z - start.z) * r })
      }

      try {
        player.upstream.queue('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_use_on_entity',
            actions: [],
            transaction_data: {
              entity_runtime_id: BigInt(closest.rid),
              action_type: 'attack',
              hotbar_slot: 0,
              held_item: { network_id: 0 },
              player_pos: end,
              click_pos: { x: 0, y: 0, z: 0 }
            }
          }
        })
        player.queue('animate', { action_id: 'swing_arm', runtime_entity_id: BigInt(player._lbreachRid || 1), data: 0, has_swing_source: false })
      } catch (e) {}

      for (let i = steps; i >= 0; i--) {
        const r = i / steps
        sendPos(player, { x: start.x + (end.x - start.x) * r, y: start.y + (end.y - start.y) * r, z: start.z + (end.z - start.z) * r })
      }
    }, 1000 / 60)

    player.on('close', () => clearInterval(player._lbreachInterval))
  },

  onEnable () {
    registerCommand('lbreach', 'Toggle LbReach or configure settings', (player, args) => {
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
        player._lbreachEnabled = !player._lbreachEnabled
        sendMsg(player, theme.toggle('lbreach', player._lbreachEnabled))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'LbReachAction',
        values: ['range', 'debug', 'hitlogs'],
        optional: true
      }
    })
  }
}

function sendPos (player, p) {
  try {
    player.upstream.queue('move_player', {
      runtime_id: 0, position: { x: p.x, y: p.y + 0.1, z: p.z },
      pitch: player._lbreachRot.pitch, yaw: player._lbreachRot.yaw, head_yaw: player._lbreachRot.yaw,
      mode: 'teleport', on_ground: true, ridden_runtime_id: 0n,
      teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n
    })
  } catch (e) {}

  const authBase = {
    pitch: player._lbreachRot.pitch, yaw: player._lbreachRot.yaw, head_yaw: player._lbreachRot.yaw,
    move_vector: { x: 0, z: 0 }, input_data: {}, input_mode: 'mouse',
    play_mode: 'normal', interaction_model: 'touch', interact_rotation: { x: 0, z: 0 },
    tick: 0n, delta: { x: 0, y: 0, z: 0 }, analogue_move_vector: { x: 0, z: 0 },
    camera_orientation: { x: 0, y: 0, z: 1 }, raw_move_vector: { x: 0, z: 0 }
  }
  try { player.upstream.queue('player_auth_input', { ...authBase, position: p }) } catch (e) {}
  try { player.upstream.queue('player_auth_input', { ...authBase, position: { x: p.x, y: p.y + 0.1, z: p.z } }) } catch (e) {}
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }