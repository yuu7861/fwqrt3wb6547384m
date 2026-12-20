'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'AttackLogger',
  description: 'Logs player attacks to a file upon toggle',

  onPlayer (player) {
    if (player._attackLogEnabled === undefined) player._attackLogEnabled = false
    if (!player._attackLogs) player._attackLogs = []

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params) {
        player._lastPos = data.params.position
      }

      if (!player._attackLogEnabled) return

      if (data.name === 'inventory_transaction' && data.params) {
        const txType = data.params.transaction_type || data.params.type
        if (txType === 3 || txType === 'item_use_on_entity') {
          const txData = data.params.transaction || data.params
          const action = txData.action_type
          if (action === 1 || action === 'attack') {
            player._attackLogs.push({
              timestamp: Date.now(),
              target_id: txData.runtime_entity_id || txData.entity_runtime_id || null,
              position: player._lastPos ? { x: player._lastPos.x, y: player._lastPos.y, z: player._lastPos.z } : null
            })
          }
        }
      }
    })
  },

  onEnable (relay) {
    registerCommand('attacklog', 'Toggle attack logging (.attacklog on/off)', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      if (cmd === 'on') {
        player._attackLogEnabled = true
        player._attackLogs = []
        sendMsg(player, theme.toggle('AttackLog', true))
      } else if (cmd === 'off') {
        if (!player._attackLogEnabled) return
        player._attackLogEnabled = false
        const filePath = path.join(__dirname, '..', 'jam')
        try {
          fs.writeFileSync(filePath, JSON.stringify(player._attackLogs, null, 2), 'utf8')
          sendMsg(player, theme.toggle('AttackLog', false) + ` - Saved ${player._attackLogs.length} entries to jam`)
        } catch (e) {
          sendMsg(player, theme.error('Failed to save: ' + e.message))
        }
      }
    })
  }
}

function sendMsg (p, t) { 
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) 
}