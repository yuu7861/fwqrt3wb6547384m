'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'AirJump',
  description: 'Jump in mid-air',

  onPlayer (player, relay) {
    if (player._airjumpEnabled === undefined) player._airjumpEnabled = false
    player._airjumpRid = null; player._airjumpLastJump = false

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._airjumpRid = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (!player._airjumpEnabled || data.name !== 'player_auth_input' || !data.params || !player._airjumpRid) return
      const flags = data.params.input_data
      if (!flags || typeof flags !== 'object') return
      const jumping = flags.jumping || flags.jump_down || flags.want_up
      if (jumping && !player._airjumpLastJump) {
        const mv = data.params.move_vector || { x: 0, z: 0 }
        const fwd = mv.z !== undefined ? mv.z : (mv.y || 0), strafe = mv.x || 0
        const yawRad = -(data.params.yaw || 0) * Math.PI / 180, speed = 0.3
        const vx = (Math.sin(yawRad) * fwd + Math.cos(yawRad) * strafe) * speed
        const vz = (Math.cos(yawRad) * fwd - Math.sin(yawRad) * strafe) * speed
        player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._airjumpRid), velocity: { x: vx, y: 0.42, z: vz }, tick: 0n })
      }
      player._airjumpLastJump = jumping
    })
  },

  onEnable (relay) {
    registerCommand('airjump', 'Jump in mid-air (.airjump on/off)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._airjumpEnabled = true; sendMsg(player, theme.toggle('AirJump', true)) }
      else if (arg === 'off') { player._airjumpEnabled = false; sendMsg(player, theme.toggle('AirJump', false)) }
      else sendMsg(player, theme.line('AirJump', `is ${theme.status(player._airjumpEnabled)}`))
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
