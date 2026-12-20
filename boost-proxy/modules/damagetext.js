'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'DamageText',
  description: 'Displays attack message',

  onPlayer(player) {
    if (player._damageTextEnabled === undefined) player._damageTextEnabled = false

    player.onKaAttack = (data) => {
      if (player._damageTextEnabled) {
        sendMessage(player, `§b[Boost] §fEnemy Damaged -> §e${data.name}`)
      }
    }
  },

  onEnable() {
    registerCommand('damagetext', 'Toggle attack messages', (player) => {
      player._damageTextEnabled = !player._damageTextEnabled
      sendMessage(player, theme.toggle('DamageText', player._damageTextEnabled))
    })
  }
}