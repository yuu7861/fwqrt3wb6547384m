'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const NIGHT_VISION_ID = 16

module.exports = {
  name: 'Fullbright',
  description: 'See in the dark',

  onPlayer (player, relay) {
    if (player._fbEnabled === undefined) player._fbEnabled = false
    player._fbTick = 0

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._runtimeId = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (!player._fbEnabled || data.name !== 'player_auth_input' || !player._runtimeId) return
      player._fbTick++
      if (player._fbTick % 20 !== 0) return
      player.queue('mob_effect', { runtime_entity_id: BigInt(player._runtimeId), event_id: 'add', effect_id: NIGHT_VISION_ID, amplifier: 0, particles: false, duration: 360000, tick: 0n })
    })
  },

  onEnable (relay) {
    registerCommand('Fullbright', 'Fullbright.', (player, args) => {
      player._fbEnabled = !player._fbEnabled
      if (player._fbEnabled) {
        player._fbTick = 19
        sendMsg(player, theme.toggle('Fullbright', true))
      } else {
        if (player._runtimeId) {
          player.queue('mob_effect', { runtime_entity_id: BigInt(player._runtimeId), event_id: 'remove', effect_id: NIGHT_VISION_ID, amplifier: 0, particles: false, duration: 0, tick: 0n })
        }
        sendMsg(player, theme.toggle('Fullbright', false))
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }