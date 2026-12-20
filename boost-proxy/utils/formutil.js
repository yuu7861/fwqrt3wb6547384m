'use strict'

const pendingForms = new WeakMap()

function initFormUtil(player) {
  if (pendingForms.has(player)) return
  pendingForms.set(player, new Map())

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
}

function sendModal(player, title, content, button1, button2) {
  initFormUtil(player)
  return new Promise((resolve) => {
    const formId = Math.floor(Math.random() * 100000) + 1000
    const formData = {
      type: 'modal',
      title,
      content,
      button1,
      button2
    }
    pendingForms.get(player).set(formId, resolve)
    player.queue('modal_form_request', {
      form_id: formId,
      id: formId,
      data: JSON.stringify(formData)
    })
  })
}

function sendInput(player, title, text, placeholder = '', def = '') {
  initFormUtil(player)
  return new Promise((resolve) => {
    const formId = Math.floor(Math.random() * 100000) + 1000
    const formData = {
      type: 'custom_form',
      title,
      content: [
        {
          type: 'input',
          text,
          placeholder,
          default: def
        }
      ]
    }
    pendingForms.get(player).set(formId, (res) => {
      if (Array.isArray(res) && res.length > 0) {
        resolve(res[0])
      } else {
        resolve(null)
      }
    })
    player.queue('modal_form_request', {
      form_id: formId,
      id: formId,
      data: JSON.stringify(formData)
    })
  })
}

module.exports = {
  sendModal,
  sendInput
}