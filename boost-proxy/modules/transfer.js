'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')

const FORM_ID = 88890

function sendTransferGUI(player) {
  player.queue('modal_form_request', {
    form_id: FORM_ID,
    id: FORM_ID,
    data: JSON.stringify({
      type: 'custom_form',
      title: '§b§lProxy Transfer',
      content: [
        { type: 'input', text: '§7Enter Target Server IP:', placeholder: 'play.lbsg.net', default: '' },
        { type: 'input', text: '§7Enter Target Server Port:', placeholder: '19132', default: '19132' }
      ]
    })
  })
}

module.exports = {
  name: 'Transfer',
  description: 'Command to transfer to another server via proxy routing',

  onEnable(relay, config, logger) {
    registerCommand('transferproxy', 'Open transfer server GUI.', (player) => {
      sendTransferGUI(player)
    })
  },

  onPlayer(player, relay, config, logger) {
    player.on('serverbound', (packet) => {
      if (packet.name !== 'modal_form_response') return

      const params = packet.params
      if (params.form_id !== FORM_ID) return

      let responseData = params.data
      if (typeof responseData === 'string') {
        try {
          responseData = JSON.parse(responseData)
        } catch (e) {
          return
        }
      }

      if (!Array.isArray(responseData)) return

      const host = String(responseData[0] || '').trim()
      const port = parseInt(responseData[1]) || 19132

      if (!host) {
        sendMessage(player, theme.line('Transfer', '§cInvalid server IP entered.'))
        return
      }

      const name = player.profile?.name || 'Unknown'
      
      global.pendingTransfers = global.pendingTransfers || new Map()
      global.pendingTransfers.set(name, { host, port })

      sendMessage(player, theme.line('Transfer', `§7Routing proxy connection to §f${host}:${port}§7...`))

      player.queue('transfer', {
        server_address: config.get('proxy.host'),
        port: config.get('proxy.port')
      })
    })
  }
}