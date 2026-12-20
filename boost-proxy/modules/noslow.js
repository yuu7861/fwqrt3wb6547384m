'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'NoSlow',
  description: 'No slowdown while using items',

  onPlayer (player, relay) {
    if (player._noslowEnabled === undefined) player._noslowEnabled = false

    player.on('serverbound', (data) => {
      if (!player._noslowEnabled || data.name !== 'player_auth_input' || !data.params) return
      if (data.params.input_data) {
        if (data.params.input_data.start_using_item || data.params.input_data.blocking || data.params.input_data.eating) {
          const mv = data.params.move_vector
          if (mv) { if (mv.x) mv.x *= 5; if (mv.z) mv.z *= 5; if (mv.y) mv.y *= 5 }
        }
      }
    })
  },

  onEnable (relay) {
    registerCommand('noslow', 'No item slowdown (.noslow on/off)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._noslowEnabled = true; sendMsg(player, theme.toggle('NoSlow', true)) }
      else if (arg === 'off') { player._noslowEnabled = false; sendMsg(player, theme.toggle('NoSlow', false)) }
      else sendMsg(player, theme.line('NoSlow', `is ${theme.status(player._noslowEnabled)}`))
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
