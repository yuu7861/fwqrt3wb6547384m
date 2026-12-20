'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const VOID_Y = 5

module.exports = {
  name: 'AntiVoid',
  description: 'Prevent void deaths',

  onPlayer (player, relay) {
    if (player._antivoidEnabled === undefined) player._antivoidEnabled = false
    player._antivoidLastSafe = null; player._antivoidRid = null

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._antivoidRid = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (!player._antivoidEnabled || data.name !== 'player_auth_input' || !data.params?.position) return
      const pos = data.params.position
      if (pos.y > VOID_Y + 10) player._antivoidLastSafe = { x: pos.x, y: pos.y, z: pos.z }
      if (pos.y < VOID_Y && player._antivoidLastSafe) {
        const safe = player._antivoidLastSafe
        data.params.position.x = safe.x; data.params.position.y = safe.y; data.params.position.z = safe.z
        if (data.params.delta) { data.params.delta.x = 0; data.params.delta.y = 0; data.params.delta.z = 0 }
        if (player._antivoidRid) {
          player.queue('move_player', { runtime_id: Number(player._antivoidRid), position: safe, pitch: data.params.pitch||0, yaw: data.params.yaw||0, head_yaw: data.params.yaw||0, mode: 'teleport', on_ground: true, ridden_runtime_id: 0, teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n })
        }
        sendMsg(player, theme.line('AntiVoid', '§aSaved from void.'))
      }
    })
  },

  onEnable (relay) {
    registerCommand('antivoid', 'Saves you from the void.', (player) => {
      player._antivoidEnabled = !player._antivoidEnabled
      sendMsg(player, theme.toggle('AntiVoid', player._antivoidEnabled))
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }