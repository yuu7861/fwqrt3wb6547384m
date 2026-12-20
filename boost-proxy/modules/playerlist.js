'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'PlayerList',
  description: 'Tracks and displays the list of currently online players',
  category: 'Utility',
  visible: true,

  onEnable (relay) {
    registerCommand('playerlist', 'Displays the whole playerlist in chat', (player, args) => {
      if (!player._onlinePlayers || player._onlinePlayers.size === 0) {
        sendMsg(player, theme.line('PlayerList', '§cNo players currently tracked.'))
        return
      }

 
      const names = Array.from(player._onlinePlayers.values()).map(p => p.name).sort()
      
      const lines = [
        theme.line('PlayerList', `§aOnline Players (§f${names.length}§a):`)
      ]
      
      for (const name of names) {
        lines.push(`  §7- §f${name}`)
      }

      sendMsg(player, lines.join('\n'))
    })
  },

  onPlayer (player, relay) {
    if (!player._onlinePlayers) {
      player._onlinePlayers = new Map()
    }

    player.on('clientbound', (data) => {
      if (data.name !== 'player_list' || !data.params?.records) return

      const type = data.params.type || data.params.records.type
      const records = data.params.records.records || []

      if (type === 'add' || type === 0) {
        for (const record of records) {
          if (!record.username) continue
          
          const id = record.uuid || record.username
          const name = record.username
          
          if (!player._onlinePlayers.has(id)) {
            player._onlinePlayers.set(id, { name: name, uuid: record.uuid })
          }
        }
      } else if (type === 'remove' || type === 1) {
        for (const record of records) {
          const id = record.uuid || record.username
          
          if (id && player._onlinePlayers.has(id)) {
            player._onlinePlayers.delete(id)
          }
        }
      }
    })
  }
}

function sendMsg (p, t) { 
  if (p && p.queue) {
    p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) 
  }
}