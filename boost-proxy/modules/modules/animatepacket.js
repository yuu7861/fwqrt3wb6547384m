'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const fs = require('fs')
const path = require('path')

module.exports = {
  name: 'animatelogger',
  description: 'Logs unique animate packets to file',

  onPlayer(player, relay) {
    player._loggedActions = new Set()
    const logPath = path.join(__dirname, 'animate_logs.txt')

    player.on('clientbound', (data) => {
      if (data.name === 'animate') {
        const actionId = data.params.action_id
        const rid = data.params.runtime_entity_id.toString()
        const key = `${actionId}:${rid}`

        if (!player._loggedActions.has(key)) {
          player._loggedActions.add(key)
          const logEntry = `[${new Date().toISOString()}] Action: ${actionId}, RID: ${rid}\n`
          
          fs.appendFile(logPath, logEntry, (err) => {
            if (err) console.error('Failed to log to file:', err)
          })
          
          sendMsg(player, theme.line('logger', `Logged to ${logPath}`))
        }
      }
    })
  },

  onEnable(relay) {
    registerCommand('animatelogger', 'Clear animate logs.', (player, args) => {
      player._loggedActions.clear()
      sendMsg(player, theme.line('logger', 'Logs cleared from memory'))
    })
  }
}

function sendMsg(p, t) {
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false })
}