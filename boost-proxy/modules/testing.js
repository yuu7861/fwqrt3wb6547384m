'use strict'
// ai
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'InteractLogger',
  description: 'Logs serverbound interact packets sent by the client',

  onPlayer (player) {
    if (player._interactLogEnabled === undefined) player._interactLogEnabled = false

    player.on('serverbound', (data) => {
      if (!player._interactLogEnabled) return

      if (data.name === 'interact') {
        const p = data.params || {}
        const action = p.action_id !== undefined ? p.action_id : 'unknown'
        const target = p.target_runtime_entity_id !== undefined ? String(p.target_runtime_entity_id) : 'unknown'
        const pos = p.position ? `${p.position.x.toFixed(2)}, ${p.position.y.toFixed(2)}, ${p.position.z.toFixed(2)}` : 'none'

        sendMsg(player, theme.line('InteractLog', `§7[Interact] Action: §f${action} §7| Target: §d${target} §7| Pos: §e${pos}`))
      }
    })
  },

  onEnable (relay) {
    registerCommand('interactlog', 'Toggle interact packet logging', (player, args) => {
      player._interactLogEnabled = !player._interactLogEnabled
      sendMsg(player, theme.toggle('InteractLog', player._interactLogEnabled))
    })
  }
}

function sendMsg (p, t) { 
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) 
}