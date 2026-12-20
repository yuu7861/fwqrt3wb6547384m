'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'Phase',
  description: 'Walk through thin walls',

  onPlayer (player, relay) {
    if (player._phaseEnabled === undefined) player._phaseEnabled = false
    player._phaseRid = null; player._phaseStuck = 0; player._phaseLastPos = null

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._phaseRid = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (!player._phaseEnabled || data.name !== 'player_auth_input' || !data.params?.position || !player._phaseRid) return
      const pos = data.params.position, flags = data.params.input_data
      if (typeof flags !== 'object') return
      const mv = data.params.move_vector || { x: 0, z: 0 }
      const fwd = mv.z !== undefined ? mv.z : (mv.y || 0), strafe = mv.x || 0
      const hasInput = Math.abs(fwd) > 0.1 || Math.abs(strafe) > 0.1

      if (player._phaseLastPos) {
        const moved = Math.abs(pos.x - player._phaseLastPos.x) + Math.abs(pos.z - player._phaseLastPos.z)
        if (hasInput && moved < 0.05) player._phaseStuck++
        else player._phaseStuck = 0

        if (player._phaseStuck >= 3 && hasInput) {
          const yawRad = -(data.params.yaw || 0) * Math.PI / 180, pushDist = 1.5
          const pushX = Math.sin(yawRad) * fwd * pushDist + Math.cos(yawRad) * strafe * pushDist
          const pushZ = Math.cos(yawRad) * fwd * pushDist - Math.sin(yawRad) * strafe * pushDist
          const newX = pos.x + pushX, newZ = pos.z + pushZ
          data.params.position.x = newX; data.params.position.z = newZ
          if (data.params.delta) { data.params.delta.x = 0; data.params.delta.y = 0; data.params.delta.z = 0 }
          player.queue('move_player', { runtime_id: Number(player._phaseRid), position: { x: newX, y: pos.y, z: newZ }, pitch: data.params.pitch||0, yaw: data.params.yaw||0, head_yaw: data.params.yaw||0, mode: 'teleport', on_ground: true, ridden_runtime_id: 0, teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n })
          player._phaseStuck = 0
        }
      }
      player._phaseLastPos = { x: pos.x, y: pos.y, z: pos.z }
    })
  },

  onEnable (relay) {
    registerCommand('phase', 'Phase through walls (.phase on/off)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._phaseEnabled = true; sendMsg(player, theme.toggle('Phase', true, '— walk into walls to clip')) }
      else if (arg === 'off') { player._phaseEnabled = false; sendMsg(player, theme.toggle('Phase', false)) }
      else sendMsg(player, theme.line('Phase', `is ${theme.status(player._phaseEnabled)}`))
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
