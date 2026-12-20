'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { sendModal, sendInput } = require('../utils/formutil')

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }

module.exports = {
  name: 'TestForm',
  description: 'Queues a test form client side using formutil',

  onPlayer (player, relay) {},

  onEnable (relay) {
    registerCommand('form', 'Queue a test form.', async (player, args) => {
      if (!args[0]) return
      const choice = args[0].toLowerCase()

      if (choice === 'modal') {
        const result = await sendModal(
          player, 
          '§c§lTransfer Warning', 
          'This is a simulated server transfer popup designed to test handlers and interceptors.', 
          'Accept', 
          'Decline'
        )
        sendMsg(player, `§e[TestForm] Modal Choice: ${JSON.stringify(result)}`)
      } else if (choice === 'input') {
        const result = await sendInput(
          player, 
          '§c§lInput Form', 
          'Enter test value:', 
          'Type here...', 
          ''
        )
        sendMsg(player, `§e[TestForm] Input Value: ${JSON.stringify(result)}`)
      }
    }, {
      type: {
        type: 'enum',
        values: ['modal', 'input'],
        optional: false
      }
    })
  }
}