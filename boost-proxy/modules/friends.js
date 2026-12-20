'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'Friends',
  description: 'Friend list — KA/InfAura skip friends',
  usage: {
    action: {
      type: 'enum',
      enumName: 'FriendAction',
      values: ['add', 'remove', 'rem', 'del', 'list', 'clear'],
      optional: false
    },
    name: {
      type: 'string',
      optional: true
    }
  },

  onPlayer (player, relay) {
    if (!player._friends) player._friends = new Set()
    if (!player._playerNames) player._playerNames = new Map()

    player.on('clientbound', (data) => {
      if (data.name === 'add_player' && data.params) {
        const name = data.params.username || data.params.name || ''
        const rid = data.params.runtime_id
        if (name && rid) player._playerNames.set(rid, name.toLowerCase())
      }
      if (data.name === 'remove_entity' && data.params) {
        player._playerNames.delete(data.params.entity_id_self)
      }
    })
  },

  onEnable (relay) {
    registerCommand('friend', 'Manage your friends list.', (player, args) => {
      const action = (args[0] || '').toLowerCase()
      const name = (args[1] || '').toLowerCase()

      if (!action) {
        if (player._friends.size === 0) {
          sendMsg(player, theme.line('Friends', 'List is empty.'))
        } else {
          sendMsg(player, theme.line('Friends', `Friends (${player._friends.size}): ${[...player._friends].join(', ')}.`))
        }
        return
      }

      if (action === 'add') {
        if (!name) {
          sendMsg(player, theme.error('Please specify a name.'))
          return
        }
        player._friends.add(name)
        sendMsg(player, theme.line('Friends', `Added ${name}.`))
      } else if (action === 'remove' || action === 'rem' || action === 'del') {
        if (!name) {
          sendMsg(player, theme.error('Please specify a name.'))
          return
        }
        if (player._friends.delete(name)) {
          sendMsg(player, theme.line('Friends', `Removed ${name}.`))
        } else {
          sendMsg(player, theme.error(`${name} is not in your friends list.`))
        }
      } else if (action === 'list') {
        if (player._friends.size === 0) {
          sendMsg(player, theme.line('Friends', 'List is empty.'))
        } else {
          sendMsg(player, theme.line('Friends', `Friends (${player._friends.size}): ${[...player._friends].join(', ')}.`))
        }
      } else if (action === 'clear') {
        player._friends.clear()
        sendMsg(player, theme.line('Friends', 'List cleared.'))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'FriendAction',
        values: ['add', 'remove', 'rem', 'del', 'list', 'clear'],
        optional: false
      },
      name: {
        type: 'string',
        optional: true
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }