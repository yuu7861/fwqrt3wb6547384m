'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { instantFlight } = require('../core/instant-tp')

const DEFAULT_SPEED = 3
const FLY_SPEED = 9

module.exports = {
  name: 'CamTP',
  description: 'Freecam noclip, TPs on disable',

  onPlayer (player, relay) {
    player._camtpSpeed = DEFAULT_SPEED
    player._camtpPos = null
    player._camtpHome = null
    player._camtpPhase = 'off'
    player._camtpDest = null

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._runtimeId = data.params.runtime_entity_id
      }
      if (player._camtpPhase === 'freecam' || player._camtpPhase === 'flying') {
        if (data.name === 'correct_player_movement' || data.name === 'move_player') {
          des.canceled = true
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position && player._camtpPhase === 'off') {
        player._lastRealPos = { ...data.params.position }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input') return
      if (!player._runtimeId) return
      const params = data.params

      // 3x timerbypass during the flying phase only — makes the instant-tp
      // bursts complete in 1/3 the wall time without breaking freecam mode.
      if (player._camtpPhase === 'flying') {
        if (player._camtpVirtualTicks == null) player._camtpVirtualTicks = params.ticks_alive || 0
        if (Math.abs(player._camtpVirtualTicks - (params.ticks_alive || 0)) > 5000 &&
            player._camtpVirtualTicks < (params.ticks_alive || 0)) {
          player._camtpVirtualTicks = params.ticks_alive || 0
        }
        player._camtpVirtualTicks += 3
        params.ticks_alive = Math.floor(player._camtpVirtualTicks)
      } else {
        player._camtpVirtualTicks = null
      }

      if (player._camtpPhase === 'flying' && player._camtpDest) {
        const reached = instantFlight(player, params, player._camtpDest, player._runtimeId, { arriveDistance: 1.5 })
        if (reached) {
          player._camtpPhase = 'off'; player._camtpDest = null
          sendMsg(player, theme.line('CamTP', '§aArrived'))
        }
        return
      }

      if (player._camtpPhase !== 'freecam') return
      if (player._camtpHome) {
        params.position.x = player._camtpHome.x; params.position.y = player._camtpHome.y; params.position.z = player._camtpHome.z
        if (params.delta) { params.delta.x = 0; params.delta.y = 0; params.delta.z = 0 }
      }
      const flags = params.input_data
      if (!flags || typeof flags !== 'object') return
      const speed = player._camtpSpeed * 0.4
      let vy = 0
      if (flags.ascend || flags.jumping || flags.want_up || flags.jump_current_raw) vy = speed
      else if (flags.descend || flags.sneaking || flags.want_down || flags.sneak_current_raw) vy = -speed
      const yaw = params.yaw || 0, yawRad = -yaw * Math.PI / 180
      const mv = params.move_vector || { x: 0, z: 0 }
      const fwd = mv.z !== undefined ? mv.z : (mv.y || 0), strafe = mv.x || 0
      let vx = 0, vz = 0
      if (Math.abs(fwd) > 0.1 || Math.abs(strafe) > 0.1) {
        vx = (Math.sin(yawRad) * fwd + Math.cos(yawRad) * strafe) * speed
        vz = (Math.cos(yawRad) * fwd - Math.sin(yawRad) * strafe) * speed
      }
      if (player._camtpPos) { player._camtpPos.x += vx; player._camtpPos.y += vy; player._camtpPos.z += vz }
      if (vx !== 0 || vy !== 0 || vz !== 0) {
        player.queue('move_player', { runtime_id: Number(player._runtimeId), position: { x: player._camtpPos.x, y: player._camtpPos.y, z: player._camtpPos.z }, pitch: params.pitch||0, yaw, head_yaw: yaw, mode: 'respawn', on_ground: false, ridden_runtime_id: 0, teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n })
      }
    })
  },

  onEnable (relay) {
    registerCommand('camtp', 'Freecam noclip TP (.camtp on/off/speed <n>)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') {
        if (player._camtpPhase === 'freecam') { sendMsg(player, theme.line('CamTP', 'already active')); return }
        const pos = player._lastRealPos || { x: 0, y: 64, z: 0 }
        player._camtpHome = { x: pos.x, y: pos.y, z: pos.z }
        player._camtpPos = { x: pos.x, y: pos.y, z: pos.z }
        player._camtpPhase = 'freecam'
        sendMsg(player, theme.toggle('CamTP', true, '— fly, then off to TP'))
      } else if (arg === 'off') {
        if (player._camtpPhase === 'freecam') {
          const dest = { ...player._camtpPos }
          player._camtpDest = dest; player._camtpPhase = 'flying'
          player._camtpHome = null; player._camtpPos = null
          sendMsg(player, theme.line('CamTP', `§7Flying to §f${Math.floor(dest.x)}, ${Math.floor(dest.y)}, ${Math.floor(dest.z)}`))
        } else if (player._camtpPhase === 'flying') {
          player._camtpPhase = 'off'; player._camtpDest = null
          if (player._runtimeId) player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._runtimeId), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
          sendMsg(player, theme.toggle('CamTP', false))
        } else {
          sendMsg(player, theme.line('CamTP', '§7not active'))
        }
      } else if (arg === 'speed') {
        const val = parseFloat(args[1])
        if (isNaN(val) || val <= 0 || val > 10) { sendMsg(player, theme.error('.camtp speed <1-10>')); return }
        player._camtpSpeed = val; sendMsg(player, theme.line('CamTP', `speed §f${val}`))
      } else {
        sendMsg(player, theme.line('CamTP', '.camtp on/off/speed <n>'))
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
