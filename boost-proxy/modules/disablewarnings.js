'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }

module.exports = {
  name: 'DisableWarnings',
  description: 'Automatically handles transfer and server popups',

  onPlayer (player, relay) {
    if (player._disableWarningsEnabled === undefined) player._disableWarningsEnabled = true

    player.on('clientbound', (data, des) => {
      if (!player._disableWarningsEnabled) return
      if (data.name === 'modal_form_request' && data.params?.data) {
        try {
          const form = JSON.parse(data.params.data)
          const text = `${form.title || ''} ${form.content || ''}`.replace(/§[0-9a-fk-or]/gi, '').toLowerCase()

          if (text.includes('transfer') || text.includes('warning') || text.includes('teleport')) {
            const formId = data.params.form_id || data.params.id

            player.upstream.queue('modal_form_response', {
              form_id: formId,
              has_response_data: true,
              data: JSON.stringify(0)
            })

            if (des) des.canceled = true

            sendMsg(player, theme.line('DisableWarnings', `§7Intercepted and auto-accepted popup: §e${form.title || 'Untitled Warning'}`))
          }
        } catch (e) {}
      }
    })
  },

  onEnable (relay) {
    registerCommand('disablewarnings', 'Toggle auto transfer handling.', (player, args) => {
      player._disableWarningsEnabled = !player._disableWarningsEnabled
      sendMsg(player, theme.toggle('DisableWarnings', player._disableWarningsEnabled))
    })
  }
}