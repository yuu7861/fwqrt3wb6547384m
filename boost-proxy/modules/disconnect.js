'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'Disconnect',
  description: 'Instantly disconnects you from the proxy',

  onEnable (relay) {
    registerCommand('disconnect', 'Disconnects you from the proxy.', (player, args) => {
      
      
      
      // Terminate the connection
      if (player.disconnect) {
        player.disconnect('Disconnected by user command.')
      } else if (player.end) {
        player.end()
      }
    })
  }
}