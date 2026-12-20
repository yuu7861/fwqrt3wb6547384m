'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const OUT_DIR = path.join(__dirname, '..', 'captures')
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true })

function bigintReplacer(_, v) {
  return typeof v === 'bigint' ? v.toString() : v
}

function flush(buffer) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(OUT_DIR, `item-drops-${stamp}.json`)
  fs.writeFileSync(file, JSON.stringify(buffer, bigintReplacer, 2))
  return file
}

module.exports = {
  name: 'ItemLogger',
  description: 'Item drop logger',

  onPlayer(player) {
    player._ilEnabled = false
    player._ilBuffer = []

    const log = (dir, packet, params) => {
      if (!player._ilEnabled) return
      player._ilBuffer.push({ dir, packet, params, t: Date.now() })
    }

    player.on('serverbound', (data) => {
      if (!data) return

      if (data.name === 'inventory_transaction') {
        const t = data.params?.transaction || data.params
        if (t?.type === 'item_release' || t?.type === 'drop_item') {
          log('C→S', 'ITEM_DROP_ACTION', data.params)
        }
      }
    })

    player.on('clientbound', (data) => {
      if (!data) return

      if (data.name === 'add_item_entity') {
        log('S→C', 'ITEM_DROP_SPAWN', data.params)
      }

      if (data.name === 'take_item_entity') {
        log('S→C', 'ITEM_PICKUP', data.params)
      }
    })
  },

  onEnable() {
    registerCommand('itemlog', 'Toggle item logging', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()

      if (cmd === 'on') {
        player._ilEnabled = true
        player._ilBuffer = []
        send(player, theme.toggle('ItemLogger', true))
      }

      else if (cmd === 'off') {
        player._ilEnabled = false

        if (player._ilBuffer.length) {
          const file = flush(player._ilBuffer)
          send(player, theme.line('ItemLogger', `§aSaved → §f${path.basename(file)}`))
        } else {
          send(player, theme.line('ItemLogger', '§cNo data'))
        }
      }

      else {
        send(player, theme.line('ItemLogger', `Status: ${player._ilEnabled ? 'ON' : 'OFF'} | ${player._ilBuffer.length}`))
      }
    })
  }
}

function send(p, msg) {
  p.queue('text', {
    type: 'system',
    needs_translation: false,
    category: 0,
    message: msg,
    xuid: '',
    platform_chat_id: '',
    has_filtered_message: false
  })
}