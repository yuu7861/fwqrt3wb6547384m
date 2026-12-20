'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

function sendMsg(p, t) {
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false })
}

module.exports = {
  name: 'FormBlocker',
  description: 'Blocks specific forms after block interaction',

  onPlayer(player) {
    player._formBlockerEnabled = false
    player._isBlockingForms = false

    player.on('serverbound', (data) => {
      if (!player._formBlockerEnabled) return
      if (data.name === 'inventory_transaction') {
        const type = data.params?.transaction?.transaction_type
        if (type === 'item_use_on_block' || type === 2) {
          player._isBlockingForms = true
          sendMsg(player, theme.line('FormBlocker', 'Blocking enabled'))
        }
      }
    })

    player.on('clientbound', (data, des) => {
      if (!player._formBlockerEnabled || !player._isBlockingForms) return
      if (data.name === 'modal_form_request') {
        try {
          const form = JSON.parse(data.params.data)
          const content = (form.title || '') + (form.content || '')
          if (content.toLowerCase().includes('survival mode')) {
            des.canceled = true
            sendMsg(player, theme.line('FormBlocker', 'Blocked form: ' + form.title))
          }
        } catch (e) {}
      }
    })
  },

  onEnable() {
    registerCommand('formblocker', 'Toggle FormBlocker', (player) => {
      player._formBlockerEnabled = !player._formBlockerEnabled
      if (!player._formBlockerEnabled) player._isBlockingForms = false
      sendMsg(player, theme.toggle('FormBlocker', player._formBlockerEnabled))
    })
  }
}