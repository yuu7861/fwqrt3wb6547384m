'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')

const AURA_FLAGS = [
  '_killauraEnabled',
  '_boostauraEnabled',
  '_infauraEnabled',
  '_tpauraEnabled',
  '_auraEnabled',
  '_triggerbotEnabled'
]

module.exports = {
  name: 'AntiHubAura',
  description: 'Disables all auras automatically while in the hub',

  onEnable(relay, config, logger) {
    registerCommand('antihubaura', 'Toggle AntiHubAura module.', (player) => {
      player._antihubauraEnabled = !player._antihubauraEnabled
      sendMessage(player, theme.toggle('AntiHubAura', player._antihubauraEnabled))
    })
  },

  onPlayer(player, relay, config, logger) {
    player._antihubauraEnabled = player._antihubauraEnabled || false
    player._inHub = player._inHub || false

    player.on('clientbound', (packet) => {
      if (packet.name === 'text') {
        const msg = String(packet.params.message || '').toLowerCase()
        if (msg.includes('welcome')) {
          player._inHub = true
        }
      }
    })
// players in hub spawn at 512
    player.on('serverbound', (packet) => {
      if (packet.name === 'player_auth_input') {
        const pos = packet.params.position
        if (pos && Math.floor(pos.x) === 512 && Math.floor(pos.z) === 512) {
          player._inHub = true
        }

        if (player._antihubauraEnabled && player._inHub) {
          let turnedOff = false
          for (let i = 0; i < AURA_FLAGS.length; i++) {
            const flag = AURA_FLAGS[i]
            if (player[flag]) {
              player[flag] = false
              turnedOff = true
            }
          }
          if (turnedOff) {
            sendMessage(player, theme.line('AntiHubAura', '§cAll auras forced OFF inside the lobby.'))
          }
        }
      }
    })
  }
}