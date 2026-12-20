'use strict'
// done
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'NoFall',
  description: 'No fall damage — Lifeboat Y-spoof',

  onPlayer (player, relay) {
    if (player._nofallEnabled === undefined) player._nofallEnabled = false
    player._nofallToggle = false
    player._nofallLastY = 0

    player.on('serverbound', (data) => {
      if (!player._nofallEnabled || data.name !== 'player_auth_input' || !data.params) return
      
      player._nofallToggle = !player._nofallToggle
      
      if (player._nofallToggle) {
        player._nofallLastY = data.params.position?.y || 0
      } else {
        if (data.params.position) data.params.position.y = player._nofallLastY + 0.1
        if (data.params.delta) {
          data.params.delta.x = 0
          data.params.delta.y = 0
          data.params.delta.z = 0
        }
        data.params.input_data = 0
      }
    })
  },

  onEnable (relay) {
    registerCommand('nofall', 'Disable fall damage.', (player, args) => {
      player._nofallEnabled = !player._nofallEnabled
      player._nofallToggle = false
      sendMsg(player, theme.toggle('NoFall', player._nofallEnabled))
    })
  }
}

function sendMsg (p, t) {
  p.queue('text', {
    type: 'system',
    needs_translation: false,
    category: 0,
    message: t,
    xuid: '',
    platform_chat_id: '',
    has_filtered_message: false
  })
}