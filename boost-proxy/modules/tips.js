'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')

const TIPS_CONFIG = {
  _lbreachEnabled: '§b[Tips] §fHold an item to hit',
  _killauraEnabled: '§b[Tips] §fHold an item to hit',
}

module.exports = {
  name: 'Tips',
  description: 'Display tips when modules are enabled',

  onEnable() {
    registerCommand('tips', 'Toggle tips module or change display style', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      const val = (args[1] || '').toLowerCase()

      if (cmd === 'style') {
        if (val === 'title') {
          player._tipsUseTitle = true
          sendMessage(player, theme.line('Tips', 'Style set to title'))
        } else if (val === 'msg') {
          player._tipsUseTitle = false
          sendMessage(player, theme.line('Tips', 'Style set to msg'))
        } else {
          sendMessage(player, theme.error('Use: .tips style <title|msg>'))
        }
      } else {
        player._tipsEnabled = !player._tipsEnabled
        sendMessage(player, theme.toggle('Tips', player._tipsEnabled))
      }
    }, {
      action: { type: 'enum', enumName: 'TipsAction', values: ['style'], optional: true },
      value: { type: 'enum', enumName: 'TipsStyle', values: ['title', 'msg'], optional: true }
    })
  },

  onPlayer(player) {
    if (player._tipsEnabled === undefined) player._tipsEnabled = true
    if (player._tipsUseTitle === undefined) player._tipsUseTitle = true
    if (!player._tipsStates) player._tipsStates = {}

    player._tipsInterval = setInterval(() => {
      if (!player._tipsEnabled) return

      for (const [flag, msg] of Object.entries(TIPS_CONFIG)) {
        const isEnabled = !!player[flag]

        if (isEnabled && !player._tipsStates[flag]) {
          if (player._tipsUseTitle) {
            player.queue('set_title', {
              type: 5,
              text: '',
              fade_in_time: 10,
              stay_time: 40,
              fade_out_time: 10,
              xuid: '',
              platform_online_id: '',
              filtered_message: ''
            })
            player.queue('set_title', {
              type: 2,
              text: '§b§lTIP',
              fade_in_time: 10,
              stay_time: 40,
              fade_out_time: 10,
              xuid: '',
              platform_online_id: '',
              filtered_message: ''
            })
            player.queue('set_title', {
              type: 3,
              text: msg,
              fade_in_time: 10,
              stay_time: 40,
              fade_out_time: 10,
              xuid: '',
              platform_online_id: '',
              filtered_message: ''
            })
          } else {
            sendMessage(player, msg)
          }
        }

        player._tipsStates[flag] = isEnabled
      }
    }, 1000)

    player.on('close', () => clearInterval(player._tipsInterval))
  }
}