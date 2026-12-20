'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'Dupe',
  description: 'Visually inflate item stack counts (cosmetic only)',

  onPlayer (player, relay) {
    if (player._dupeEnabled === undefined) player._dupeEnabled = false
    if (player._dupeCount === undefined)   player._dupeCount = 64
    if (player._dupeFilter === undefined)  player._dupeFilter = null

    player.on('clientbound', (data) => {
      if (!player._dupeEnabled) return
      if (data.name !== 'inventory_content' && data.name !== 'inventory_slot') return
      try {
        if (data.name === 'inventory_content' && Array.isArray(data.params?.input)) {
          for (const it of data.params.input) inflate(it, player)
        } else if (data.name === 'inventory_content' && Array.isArray(data.params?.items)) {
          for (const it of data.params.items) inflate(it, player)
        } else if (data.name === 'inventory_slot') {
          inflate(data.params?.item, player)
        }
      } catch (e) {}
    })
  },

  onEnable (relay) {
    registerCommand('dupe', 'Visually inflate stacks.', (player, args) => {
      const count = parseInt(args[0])
      const filter = args[0] === 'item' ? args[1] : null

      if (!isNaN(count)) {
        player._dupeCount = Math.min(Math.max(count, 1), 64)
        sendMsg(player, theme.line('Dupe', `§7display count §f${player._dupeCount}`))
        return
      }

      if (filter) {
        player._dupeFilter = filter === 'all' ? null : filter
        sendMsg(player, theme.line('Dupe', `§7filter: §f${player._dupeFilter || 'all'}`))
        return
      }

      player._dupeEnabled = !player._dupeEnabled
      sendMsg(player, theme.toggle('Dupe', player._dupeEnabled, player._dupeEnabled ? '§e(visual only)' : '§7(reopen inventory to resync)'))
    }, {
      count: { type: 'int', optional: true },
      item: { type: 'string', optional: true }
    })
  }
}

function inflate (item, player) {
  if (!item || typeof item !== 'object') return
  if (item.network_id === 0 || item.network_id === undefined) return
  if (player._dupeFilter) {
    const name = (item.name || '').toLowerCase()
    if (!name.includes(player._dupeFilter)) return
  }
  if (typeof item.count === 'number' && item.count > 0) {
    item.count = player._dupeCount
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }