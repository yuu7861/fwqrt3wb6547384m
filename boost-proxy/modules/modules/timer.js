'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'Timer',
  description: 'Speed up game ticks',

  onPlayer(player, relay) {
    if (player._timerEnabled === undefined) player._timerEnabled = false
    if (player._timerSpeed === undefined) player._timerSpeed = 3.0

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !player._timerEnabled || !data.params) return

      if (player._amVirtualTicks == null) player._amVirtualTicks = data.params.ticks_alive || 0

      if (Math.abs(player._amVirtualTicks - (data.params.ticks_alive || 0)) > 5000 && player._amVirtualTicks < (data.params.ticks_alive || 0)) {
        player._amVirtualTicks = data.params.ticks_alive || 0
      }

      player._amVirtualTicks += player._timerSpeed
      data.params.ticks_alive = Math.floor(player._amVirtualTicks)
    })
  },

  onEnable(relay) {
    registerCommand('timer', 'Toggle timer speed', (player, args) => {
      const arg = (args[0] || '').toLowerCase()

      if (arg === 'speed') {
        const val = parseFloat(args[1])
        if (!isNaN(val) && val >= 0.1 && val <= 10.0) {
          player._timerSpeed = val
          sendMsg(player, theme.line('Timer', `Speed §f${val}`))
        }
      } else if (arg === 'toggle') {
        player._timerEnabled = !player._timerEnabled
        sendMsg(player, theme.toggle('Timer', player._timerEnabled))
      } else {
        player._timerEnabled = !player._timerEnabled
        sendMsg(player, theme.toggle('Timer', player._timerEnabled))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'TimerAction',
        values: ['toggle', 'speed'],
        optional: true
      },
      value: {
        type: 'float',
        optional: true
      }
    })
  }
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }