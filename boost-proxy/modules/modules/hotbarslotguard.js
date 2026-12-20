'use strict'

/**
 * Blocks open_book when the selected hotbar slot is not a book-like item.
 * Complements relay-level wrong-slot item_use sanitization.
 */

const InvUtil = require('../utils/invutil')

const BOOK_IDS = new Set([305])

function itemLooksLikeBook (item) {
  if (!item || !item.network_id) return false
  if (BOOK_IDS.has(item.network_id)) return true
  const name = String(item.name || item.string_id || '').toLowerCase()
  return name.includes('written_book') ||
    name.includes('writable_book') ||
    name.includes('book_and_quill') ||
    name === 'minecraft:book' ||
    name.endsWith(':book')
}

module.exports = {
  name: 'HotbarSlotGuard',
  description: 'Blocks stray open_book when survival book is not selected',

  onPlayer (player) {
    player.on('clientbound', (data) => {
      if (data.name !== 'item_registry' || !Array.isArray(data.params?.itemstates)) return
      for (const it of data.params.itemstates) {
        const n = String(it.name || '').toLowerCase()
        if (n.includes('written_book') || n.includes('writable_book') ||
            n.includes('book_and_quill') || n === 'minecraft:book') {
          for (const id of [it.runtime_id, it.id, it.network_id]) {
            if (typeof id === 'number' && id > 0) BOOK_IDS.add(id)
          }
        }
      }
    })

    player.on('serverbound', (data, des) => {
      if (data.name !== 'player_action' || data.params?.action !== 'open_book') return
      const selected = InvUtil.getSelectedSlot(player)
      const held = InvUtil.getItem(player, selected)
      if (!itemLooksLikeBook(held)) {
        des.canceled = true
      }
    })
  }
}