'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { queueEntityAttack } = require('../core/ka-entities')

const BURST_GUARD_MS = 250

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
    player._lbreachPos = { x: 0, y: 0, z: 0 }
    player._lbreachRot = { pitch: 0, yaw: 0 }
    player._lbreachRid = null
    player._lbreachGuardUntil = 0

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._lbreachPos = data.params.position
        player._lbreachRot = { pitch: data.params.pitch || 0, yaw: data.params.yaw || 0 }
      }
    })

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._lbreachRid = data.params.runtime_entity_id
        return
      }

      if (player._lbreachEnabled && Date.now() < player._lbreachGuardUntil) {
        if (data.name === 'correct_player_movement') {
          des.canceled = true
          return
        }
        if (data.name === 'move_player' && data.params && String(data.params.runtime_id) === String(player._lbreachRid)) {
          const live = player._lbreachPos
          if (live && data.params.position) {
            const p = data.params.position
            const big = Math.abs(p.x - live.x) > 200 || Math.abs(p.y - live.y) > 200 || Math.abs(p.z - live.z) > 200
            if (!big) {
              des.canceled = true
              return
            }
          }
        }
      }

      if (data.name === 'change_dimension' || data.name === 'transfer' || data.name === 'respawn') {
        player._lbreachGuardUntil = 0
      }
    })

    player._lbreachInterval = setInterval(() => {
      if (!player._lbreachEnabled || !player.upstream || !player._lbreachRid) return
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
          closest = { rid, x: ent.x, y: ent.y, z: ent.z }
        }
      }
      if (!closest) return
      player._lbreachLastAttack = now
      if (player._lbreachDebug) sendMsg(player, theme.line('lbreach', `Hit: ${closest.rid} @ ${minDist.toFixed(1)}m`))
      if (player._lbreachHitlogs) sendMsg(player, theme.line('lbreach', `hit: ${closest.rid}`))

      player._lbreachGuardUntil = now + BURST_GUARD_MS
      const start = { ...player._lbreachPos }
      const end = { x: closest.x, y: closest.y, z: closest.z }
      const dist = Math.sqrt(Math.pow(end.x - start.x, 2) + Math.pow(end.y - start.y, 2) + Math.pow(end.z - start.z, 2))
      const steps = Math.max(1, Math.floor(dist / 3.0))

      for (let i = 0; i <= steps; i++) {
        const r = i / steps
        sendPos(player, { x: start.x + (end.x - start.x) * r, y: start.y + (end.y - start.y) * r, z: start.z + (end.z - start.z) * r })
      }

      queueEntityAttack(player, closest.rid, end, { x: 0, y: 0, z: 0 })

      try {
        player.queue('animate', { action_id: 'swing_arm', runtime_entity_id: BigInt(player._lbreachRid), data: 0, has_swing_source: false })
      } catch (e) {}

      for (let i = steps; i >= 0; i--) {
        const r = i / steps
        sendPos(player, { x: start.x + (end.x - start.x) * r, y: start.y + (end.y - start.y) * r, z: start.z + (end.z - start.z) * r })
      }

      const live = player._lbreachPos
      if (live && (live.x !== start.x || live.y !== start.y || live.z !== start.z)) sendPos(player, live)
    }, 1000 / 60)

    player.on('close', () => clearInterval(player._lbreachInterval))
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

function sendPos (player, p) {
  try {
    player.upstream.queue('move_player', {
      runtime_id: Number(player._lbreachRid),
      position: { x: p.x, y: p.y + 0.1, z: p.z },
      pitch: player._lbreachRot.pitch,
      yaw: player._lbreachRot.yaw,
      head_yaw: player._lbreachRot.yaw,
      mode: 'teleport',
      on_ground: true,
      ridden_runtime_id: 0n,
      teleport: { cause: 'unknown', source_entity_type: 0 },
      tick: 0n
    })
  } catch (e) {}

  const authBase = {
    pitch: player._lbreachRot.pitch,
    yaw: player._lbreachRot.yaw,
    head_yaw: player._lbreachRot.yaw,
    move_vector: { x: 0, z: 0 },
    input_data: {},
    input_mode: 'mouse',
    play_mode: 'normal',
    interaction_model: 'touch',
    interact_rotation: { x: 0, z: 0 },
    tick: 0n,
    delta: { x: 0, y: 0, z: 0 },
    analogue_move_vector: { x: 0, z: 0 },
    camera_orientation: { x: 0, y: 0, z: 1 },
    raw_move_vector: { x: 0, z: 0 }
  }

  try { player.upstream.queue('player_auth_input', { ...authBase, position: p }) } catch (e) {}
  try { player.upstream.queue('player_auth_input', { ...authBase, position: { x: p.x, y: p.y + 0.1, z: p.z } }) } catch (e) {}
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }