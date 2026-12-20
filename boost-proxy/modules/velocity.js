'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'Velocity',
  description: 'Anti-knockback',

  onPlayer (player, relay) {
    if (player._antikbEnabled === undefined) player._antikbEnabled = false
    if (player._antikbPercent === undefined) player._antikbPercent = 0

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) player._runtimeId = data.params.runtime_entity_id
      if (!player._antikbEnabled) return
      if (data.name === 'set_entity_motion' && data.params) {
        const rid = data.params.runtime_entity_id
        if (rid != null && player._runtimeId != null && String(rid) === String(player._runtimeId)) {
          if (player._antikbPercent === 0) { des.canceled = true }
          else { const s = player._antikbPercent / 100; data.params.velocity.x *= s; data.params.velocity.y *= s; data.params.velocity.z *= s }
        }
      }
    })
  },

  onEnable (relay) {
    registerCommand('velocity', 'Anti-knockback', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()

      if (!cmd) {
        player._antikbEnabled = !player._antikbEnabled
        sendMsg(player, theme.line('Velocity', `is now ${player._antikbEnabled ? '§aENABLED' : '§cDISABLED'}`))
        return
      }

      if (cmd === 'percent') {
        const val = parseInt(args[1]); if (isNaN(val) || val < 0 || val > 100) { sendMsg(player, theme.error('.velocity percent <0-100>')); return }
        player._antikbPercent = val; sendMsg(player, theme.line('Velocity', `§f${val}% KB`))
        return
      }

      if (cmd === 'status') {
        sendMsg(player, theme.line('Velocity', `§7Status: ${player._antikbEnabled ? '§aActive' : '§cInactive'} §7· KB: §f${player._antikbPercent}%`))
        return
      }

      sendMsg(player, theme.line('Velocity', '.velocity [percent/status]'))
    }, {
      action: {
        type: 'enum',
        enumName: 'VelocityAction',
        values: ['percent', 'status'],
        optional: true
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }