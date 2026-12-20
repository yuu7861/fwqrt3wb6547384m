'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

function sendMsg(p, t) {
  p.queue('text', {
    type: 'system',
    needs_translation: false,
    category: 0,
    message: t,
    xuid: '',
    platform_chat_id: '',
    has_filtered_message: false
  })
}

module.exports = {
  name: 'ChestStealer',
  description: 'Logs client packets to console while a chest is open',

  onPlayer(player) {
    if (player._stealerEnabled === undefined) player._stealerEnabled = false
    player._isChestOpen = false

    player.on('clientbound', (data) => {
      if (!player._stealerEnabled) return

      if (data.name === 'container_open') {
        player._isChestOpen = true
      }

      if (data.name === 'container_close') {
        player._isChestOpen = false
      }
    })

    player.on('serverbound', (data) => {
      if (!player._stealerEnabled) return

      if (player._isChestOpen) {
        const serialized = JSON.stringify(data.params, (key, value) =>
          typeof value === 'bigint' ? value.toString() : value
        )
        console.log(`[Client Packet] ${data.name}:`, serialized)
      }

      if (data.name === 'container_close') {
        player._isChestOpen = false
      }
    })
  },

  onEnable() {
    registerCommand('stealer', 'Toggle ChestStealer Logging', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      if (cmd === 'on') {
        player._stealerEnabled = true
        sendMsg(player, theme.line('ChestStealer', '§7logging enabled'))
      } else if (cmd === 'off') {
        player._stealerEnabled = false
        player._isChestOpen = false
        sendMsg(player, theme.line('ChestStealer', '§7logging disabled'))
      } else {
        player._stealerEnabled = !player._stealerEnabled
        if (!player._stealerEnabled) player._isChestOpen = false
        sendMsg(player, theme.line('ChestStealer', player._stealerEnabled ? '§7logging enabled' : '§7logging disabled'))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'StealerAction',
        values: ['on', 'off'],
        optional: true
      }
    })
  }
}