'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const InvUtil = require('../utils/invutil')

const logPath = path.join(__dirname, 'debug.txt')

function logToFile (message, err = null) {
  const timestamp = new Date().toISOString()
  let logStr = `[${timestamp}] AUTO SWITCH: ${message}\n`
  if (err) {
    logStr += `[${timestamp}] AUTO SWITCH ERROR: ${err.message}\n${err.stack}\n`
  }
  fs.appendFileSync(logPath, logStr, 'utf8')
}

module.exports = {
  name: 'AutoSwitch',
  description: 'Automatically switches between two hotbar slots',

  onPlayer (player, relay) {
    try {
      if (player._autoswitchEnabled === undefined) player._autoswitchEnabled = false
      player._autoswitchSlot1 = 0
      player._autoswitchSlot2 = 1
      player._autoswitchDelay = 500
      player._autoswitchLastTime = 0
      player._autoswitchToggle = false
      player._autoswitchRid = null

      player.on('clientbound', (data) => {
        try {
          if (data.name === 'start_game' && data.params) {
            player._autoswitchRid = data.params.runtime_entity_id
            logToFile(`Acquired RID: ${player._autoswitchRid}`)
          }
        } catch (e) {
          logToFile('Error processing clientbound packet', e)
        }
      })

      player.on('serverbound', (data) => {
        try {
          if (data.name !== 'player_auth_input') return
          if (!player._autoswitchEnabled) return

          const now = Date.now()
          if (now - player._autoswitchLastTime < player._autoswitchDelay) return
          player._autoswitchLastTime = now

          player._autoswitchToggle = !player._autoswitchToggle
          const targetSlot = player._autoswitchToggle ? player._autoswitchSlot1 : player._autoswitchSlot2

          InvUtil.switchTo(player, targetSlot)

          logToFile(`Switched to slot: ${targetSlot}`)
        } catch (e) {
          logToFile('Error processing serverbound packet', e)
        }
      })
    } catch (e) {
      logToFile('Error initializing player hooks', e)
    }
  },

  onEnable (relay) {
    try {
      registerCommand('autoswitch', 'Automatically switch between two slots in the hotbar.', (player, args) => {
        try {
          const s1 = parseInt(args[0])
          const s2 = parseInt(args[1])
          const delay = parseFloat(args[2])

          if (!isNaN(s1) && !isNaN(s2) && !isNaN(delay)) {
            if (s1 < 0 || s1 > 8 || s2 < 0 || s2 > 8) {
              return sendMsg(player, theme.error('Slots must be between 0-8'))
            }
            player._autoswitchSlot1 = s1
            player._autoswitchSlot2 = s2
            player._autoswitchDelay = delay
            sendMsg(player, theme.line('AutoSwitch', `§7Config set: slots §f${s1}§7, §f${s2} §7| delay §f${delay}ms`))
            logToFile(`Configured via params: slots ${s1}, ${s2} | delay ${delay}ms`)
          } else {
            player._autoswitchEnabled = !player._autoswitchEnabled
            sendMsg(player, theme.toggle('AutoSwitch', player._autoswitchEnabled))
            logToFile(`Module toggled to: ${player._autoswitchEnabled}`)
          }
        } catch (e) {
          logToFile('Error executing command handler', e)
        }
      }, {
        slot1: { type: 'int', optional: true },
        slot2: { type: 'int', optional: true },
        delay: { type: 'float', optional: true }
      })
    } catch (e) {
      logToFile('Error registering command', e)
    }
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }