'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const DEFAULT_CPS = 12

module.exports = {
  name: 'TriggerBot',
  description: 'Toggle triggerbot',

  onPlayer(player, relay) {
    if (player._triggerbotEnabled === undefined) player._triggerbotEnabled = false
    if (player._triggerbotCPS === undefined) player._triggerbotCPS = DEFAULT_CPS

    let playerPos = { x: 0, y: 0, z: 0 }
    let playerYaw = 0
    let playerPitch = 0
    let playerRuntimeId = null
    let lastAttackTime = 0

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        playerRuntimeId = data.params.runtime_entity_id
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params) {
        playerPos = data.params.position || playerPos
        playerYaw = data.params.yaw !== undefined ? data.params.yaw : playerYaw
        playerPitch = data.params.pitch !== undefined ? data.params.pitch : playerPitch
      }

      if (data.name !== 'player_auth_input' || !player._triggerbotEnabled || !player.upstream) return

      const now = Date.now()
      if (now - lastAttackTime < 1000 / player._triggerbotCPS) return

      const entities = player._kaEntities
      if (!entities || entities.size === 0) return

      const yawRad = (playerYaw * Math.PI) / 180
      const pitchRad = (playerPitch * Math.PI) / 180
      const dirX = -Math.sin(yawRad) * Math.cos(pitchRad)
      const dirY = -Math.sin(pitchRad)
      const dirZ = Math.cos(yawRad) * Math.cos(pitchRad)
      const eyeY = playerPos.y + 1.62

      for (const [rid, ent] of entities) {
        if (rid === playerRuntimeId || ent.type !== 'player' || ent.isNpc) continue
        if (player._friends && player._friends.has((ent.name || '').toLowerCase())) continue

        const dx = ent.x - playerPos.x
        const dy = (ent.y + 0.9) - eyeY
        const dz = ent.z - playerPos.z
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

        if (dist < 0.1) continue

        const dot = (dirX * (dx / dist) + dirY * (dy / dist) + dirZ * (dz / dist))
        const angle = Math.acos(Math.max(-1, Math.min(1, dot)))

        if (angle > 0.05) continue

        lastAttackTime = now

        const transaction = {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_use_on_entity',
            actions: [],
            transaction_data: {
              entity_runtime_id: BigInt(rid),
              action_type: 'attack',
              hotbar_slot: 0,
              held_item: { network_id: 0 },
              player_pos: { x: playerPos.x, y: playerPos.y, z: playerPos.z },
              click_pos: { x: 0, y: 0, z: 0 }
            }
          }
        }

        player.upstream.queue('inventory_transaction', transaction)
        player.queue('inventory_transaction', transaction)

        const animation = {
          action_id: 1,
          runtime_entity_id: BigInt(playerRuntimeId || 1),
          rowing_time: 0
        }

        player.upstream.queue('animate', animation)
        player.queue('animate', animation)
        break
      }
    })
  },

  onEnable(relay) {
    registerCommand('triggerbot', 'Toggle triggerbot', (player, args) => {
      const arg = (args[0] || '').toLowerCase()

      if (arg === 'cps') {
        const val = parseInt(args[1])
        if (!isNaN(val) && val >= 1 && val <= 20) {
          player._triggerbotCPS = val
          sendMsg(player, theme.line('TriggerBot', `CPS §f${val}`))
        }
      } else {
        player._triggerbotEnabled = !player._triggerbotEnabled
        sendMsg(player, theme.toggle('TriggerBot', player._triggerbotEnabled))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'TriggerBotAction',
        values: ['toggle', 'cps'],
        optional: true
      },
      value: {
        type: 'int',
        optional: true
      }
    })
  }
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }