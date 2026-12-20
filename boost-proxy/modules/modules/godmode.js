'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'godmode',
  description: 'automatic continuous dodge',

  onPlayer (player) {
    player._godmodeEnabled = false
    player._godmodePos = { x: 0, y: 0, z: 0 }
    player._godmodeRot = { pitch: 0, yaw: 0 }
    player._godmodeRid = null

    const sendMove = (p) => {
      if (!player.upstream) return
      player.upstream.queue('move_player', {
        runtime_id: Number(player._godmodeRid || 0),
        position: { x: p.x, y: p.y, z: p.z },
        pitch: player._godmodeRot.pitch,
        yaw: player._godmodeRot.yaw,
        head_yaw: player._godmodeRot.yaw,
        mode: 'teleport',
        on_ground: true,
        ridden_runtime_id: 0n,
        teleport: { cause: 'unknown', source_entity_type: 0 },
        tick: 0n
      })
    }

    player._godmodeInterval = setInterval(() => {
      if (!player._godmodeEnabled || !player.upstream || !player._godmodeRid) return

      const yawRad = (player._godmodeRot.yaw + 90) * (Math.PI / 180)
      const backPos = {
        x: player._godmodePos.x - Math.cos(yawRad) * 4,
        y: player._godmodePos.y,
        z: player._godmodePos.z - Math.sin(yawRad) * 4
      }

      sendMove(backPos)
      setTimeout(() => {
        sendMove(player._godmodePos)
      }, 350)
    }, 2000)

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._godmodePos = data.params.position
        player._godmodeRot = { pitch: data.params.pitch || 0, yaw: data.params.yaw || 0 }
      }
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._godmodeRid = data.params.runtime_entity_id
      }
    })

    player.on('close', () => clearInterval(player._godmodeInterval))
  },

  onEnable (relay) {
    registerCommand('godmode', 'automatic continuous dodge', (player, args) => {
      player._godmodeEnabled = !player._godmodeEnabled
      player.queue('text', { type: 'system', needs_translation: false, category: 0, message: theme.toggle('godmode', player._godmodeEnabled), xuid: '', platform_chat_id: '', has_filtered_message: false })
    })
  }
}