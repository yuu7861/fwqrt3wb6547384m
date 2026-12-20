'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { queueEntityAttack } = require('../core/ka-entities')

const DEFAULT_CPS = 20

module.exports = {
  name: 'TriggerBot',
  description: 'Auto-attack entities you look at',

  onPlayer (player) {
    if (player._triggerbotEnabled === undefined) player._triggerbotEnabled = true
    if (player._triggerbotCPS === undefined) player._triggerbotCPS = DEFAULT_CPS

    const targets = new Map()
    let playerPos = { x: 0, y: 0, z: 0 }
    let lastAttackTime = 0
    let playerRuntimeId = null

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input') {
        if (data.params?.position) playerPos = data.params.position

        if (!player._triggerbotEnabled || !player.upstream || !data.params?.rotation) return

        const now = Date.now()
        if (now - lastAttackTime < 1000 / player._triggerbotCPS) return

        const pitch = data.params.rotation.x * Math.PI / 180
        const yaw = data.params.rotation.y * Math.PI / 180

        const dirX = -Math.sin(yaw) * Math.cos(pitch)
        const dirY = -Math.sin(pitch)
        const dirZ = Math.cos(yaw) * Math.cos(pitch)

        const eyeX = playerPos.x
        const eyeY = playerPos.y + 1.62
        const eyeZ = playerPos.z

        let closestId = null
        let closestDist = 6

        for (const [rid, ent] of targets) {
          if (rid === playerRuntimeId) continue

          const tx = ent.x - eyeX
          const ty = (ent.y + 0.9) - eyeY
          const tz = ent.z - eyeZ
          const dist = Math.sqrt(tx * tx + ty * ty + tz * tz)

          const proj = tx * dirX + ty * dirY + tz * dirZ
          if (proj <= 0 || proj > closestDist) continue

          const rx = eyeX + dirX * proj
          const ry = eyeY + dirY * proj
          const rz = eyeZ + dirZ * proj

          const dx = rx - ent.x
          const dz = rz - ent.z
          const hDist = Math.sqrt(dx * dx + dz * dz)

          if (hDist < 0.55 && ry >= ent.y - 0.2 && ry <= ent.y + 2.0) {
            closestDist = proj
            closestId = rid
          }
        }

        if (closestId) {
          const ent = targets.get(closestId)
          lastAttackTime = now

          if (player._critEnabled !== false) {
            const bp = { ...data.params }
            player.upstream.queue('player_auth_input', { ...bp, position: { x: playerPos.x, y: playerPos.y + 1.0, z: playerPos.z }, delta: { x: 0, y: 0, z: 0 }, input_data: { ...bp.input_data, jumping: true, jump_down: true }, tick: 0n })
            for (let i = 0; i < 6; i++) {
              player.upstream.queue('player_auth_input', { ...bp, position: { x: playerPos.x, y: playerPos.y + 0.5 - i * 0.1, z: playerPos.z }, delta: { x: 0, y: 0, z: 0 }, tick: 0n })
            }
          }

          queueEntityAttack(player, closestId, playerPos, { x: ent.x, y: ent.y, z: ent.z })
          player.queue('animate', { action_id: 1, runtime_entity_id: BigInt(playerRuntimeId || 1), rowing_time: 0 })
        }
      }
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        targets.clear()
        playerRuntimeId = data.params.runtime_entity_id
      }
      
      if (data.name === 'change_dimension' || (data.name === 'play_status' && data.params?.status === 'player_spawn')) {
        targets.clear()
      }

      if (data.name === 'add_player' && data.params) {
        targets.set(data.params.runtime_id, {
          x: data.params.position?.x || 0,
          y: data.params.position?.y || 0,
          z: data.params.position?.z || 0,
          unique_id: data.params.ability_data?.unique_id || data.params.entity_id_self
        })
      }
      
      if (data.name === 'add_entity' && data.params) {
        targets.set(data.params.runtime_id, {
          x: data.params.position?.x || 0,
          y: data.params.position?.y || 0,
          z: data.params.position?.z || 0,
          unique_id: data.params.entity_id_self
        })
      }
      
      if (data.name === 'set_entity_data' && data.params) {
        if (data.params.metadata) {
          for (const entry of data.params.metadata) {
            if (entry && entry.key === 'health' && entry.value <= 0) targets.delete(data.params.runtime_entity_id)
          }
        }
      }

      if (data.name === 'entity_event' && data.params && data.params.event_id === 3) {
        targets.delete(data.params.runtime_entity_id)
      }

      if (data.name === 'move_entity' && data.params) {
        const ent = targets.get(data.params.runtime_entity_id)
        if (ent && data.params.position) {
          ent.x = data.params.position.x
          ent.y = data.params.position.y
          ent.z = data.params.position.z
        }
      }
      
      if (data.name === 'remove_entity' && data.params) {
        targets.delete(data.params.entity_id_self)
        for (const [rid, ent] of targets.entries()) {
          if (ent.unique_id === data.params.entity_id_self || rid === data.params.entity_id_self) {
            targets.delete(rid)
          }
        }
      }
    })
  },

  onEnable () {
    registerCommand('triggerbot', 'Attack looked-at entities.', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      const val = parseInt(args[1])

      if (cmd === 'cps') {
        if (isNaN(val) || val < 1 || val > 20) return sendMsg(player, theme.error('Use: .triggerbot cps <1-20>'))
        player._triggerbotCPS = val
        sendMsg(player, theme.line('TriggerBot', `CPS: ${val}`))
      } else {
        player._triggerbotEnabled = !player._triggerbotEnabled
        sendMsg(player, theme.toggle('TriggerBot', player._triggerbotEnabled))
      }
    }, {
      action: { type: 'enum', enumName: 'TriggerbotAction', values: ['cps'], optional: true },
      value: { type: 'int', optional: true }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }