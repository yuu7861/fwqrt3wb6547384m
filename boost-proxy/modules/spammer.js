'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const pendingForms = new WeakMap()

function sendMsg (p, t) { 
  if (p && p.queue) p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) 
}

function sendCustomForm(player, title, content) {
  return new Promise((resolve) => {
    const formId = Math.floor(Math.random() * 100000) + 60000
    const formData = {
      type: 'custom_form',
      title: title,
      content: content
    }
    if (!pendingForms.has(player)) {
      pendingForms.set(player, new Map())
    }
    pendingForms.get(player).set(formId, resolve)
    player.queue('modal_form_request', {
      form_id: formId,
      id: formId,
      data: JSON.stringify(formData)
    })
  })
}

module.exports = {
  name: 'Spammer',
  description: 'Chat spammer',

  onPlayer (player, relay) {
    player._spamEnabled = false
    player._spamInterval = null
    player._spamMessage = '§c§lBOOST PROXY ON TOP!§r §fdiscord.gg/boostproxy'

    if (!pendingForms.has(player)) {
      pendingForms.set(player, new Map())
    }

    player.on('clientbound', (data) => {
      if (data.name === 'start_game') {
        if (player._spamInterval) { 
          clearInterval(player._spamInterval)
          player._spamInterval = null 
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'modal_form_response') {
        const p = data.params
        const callbacks = pendingForms.get(player)
        if (callbacks && callbacks.has(p.form_id)) {
          const cb = callbacks.get(p.form_id)
          callbacks.delete(p.form_id)
          let parsed = null
          if (p.has_response_data && p.data) {
            try {
              parsed = JSON.parse(p.data)
            } catch (e) {}
          }
          cb(parsed)
        }
      }
    })
  },

  onEnable (relay) {
    registerCommand('spam', 'Chat spam (.spam on/off/config)', async (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') {
        player._spamEnabled = true
        if (player._spamInterval) clearInterval(player._spamInterval)
        player._spamInterval = setInterval(() => {
          if (!player._spamEnabled || !player.upstream) return
          player.upstream.queue('text', {
            type: 'chat', needs_translation: false,
            source_name: player._spamMessage, message: player._spamMessage,
            xuid: player.profile?.xuid || '', platform_chat_id: '', filtered_message: ''
          })
        }, 4000)
        sendMsg(player, theme.toggle('Spammer', true))
      } else if (arg === 'off') {
        player._spamEnabled = false
        if (player._spamInterval) { 
          clearInterval(player._spamInterval)
          player._spamInterval = null 
        }
        sendMsg(player, theme.toggle('Spammer', false))
      } else if (arg === 'config') {
        const res = await sendCustomForm(player, '§6§lSpammer Config', [
          { type: 'input', text: 'Enter custom spam message:', placeholder: 'Message...', default: player._spamMessage || '' }
        ])
        if (Array.isArray(res) && res[0] !== undefined) {
          player._spamMessage = res[0]
          sendMsg(player, `§aSpam message updated to: §f${res[0]}`)
        }
      } else {
        sendMsg(player, theme.line('Spammer', '.spam on/off/config'))
      }
    }, {
      action: {
        type: 'enum',
        values: ['on', 'off', 'config'],
        optional: false
      }
    })
  }
}