'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const DEFAULT_MULTIPLIER = 2

module.exports = {
  name: 'Speed',
  description: 'Run faster using velocity',

  onPlayer (player, relay) {
    if (player._speedEnabled === undefined) player._speedEnabled = false
    if (player._speedMultiplier === undefined) player._speedMultiplier = DEFAULT_MULTIPLIER
    player._speedRid = null

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._speedRid = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (!player._speedEnabled || data.name !== 'player_auth_input' || !data.params || !player._speedRid) return
      const params = data.params
      const flags = params.input_data
      if (typeof flags !== 'object') return
      const mv = params.move_vector || { x: 0, z: 0 }
      const fwd = mv.z !== undefined ? mv.z : (mv.y || 0), strafe = mv.x || 0
      if (Math.abs(fwd) < 0.1 && Math.abs(strafe) < 0.1) return
      if (flags.jumping || flags.want_up || flags.ascend) return
      const speed = player._speedMultiplier * 0.3
      const yawRad = -(params.yaw || 0) * Math.PI / 180
      const vx = (Math.sin(yawRad) * fwd + Math.cos(yawRad) * strafe) * speed
      const vz = (Math.cos(yawRad) * fwd - Math.sin(yawRad) * strafe) * speed
      player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._speedRid), velocity: { x: vx, y: -0.08, z: vz }, tick: 0n })
      if (params.input_data) { params.input_data.sprinting = true; params.input_data.sprint_down = true }
    })
  },

  onEnable (relay) {
    registerCommand('speed', 'Speed (.speed on/off/value <1-5>)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._speedEnabled = true; sendMsg(player, theme.toggle('Speed', true, `(${player._speedMultiplier}x)`)) }
      else if (arg === 'off') { player._speedEnabled = false; sendMsg(player, theme.toggle('Speed', false)) }
      else if (arg === 'value') {
        const v = parseFloat(args[1]); if (isNaN(v) || v < 1 || v > 5) { sendMsg(player, theme.error('1-5')); return }
        player._speedMultiplier = v; sendMsg(player, theme.line('Speed', `§f${v}x`))
      } else sendMsg(player, theme.line('Speed', `.speed on/off/value <1-5>`))
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
