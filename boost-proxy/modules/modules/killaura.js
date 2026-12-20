'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { queueEntityAttack } = require('../core/ka-entities')

const DEFAULT_CPS = 20
const DEFAULT_RANGE = 10

module.exports = {
  name: 'KillAura',
  description: 'Auto-attack nearby players',

  onPlayer (player) {
    if (player._killauraEnabled === undefined) player._killauraEnabled = true
    if (player._killauraCPS === undefined) player._killauraCPS = DEFAULT_CPS
    if (player._killauraRange === undefined) player._killauraRange = DEFAULT_RANGE

    const targets = new Map()
    let playerPos = { x: 0, y: 0, z: 0 }
    let lastAttackTime = 0
    let playerRuntimeId = null
    player._kaTargets = targets

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) playerPos = data.params.position
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        targets.clear()
        playerRuntimeId = data.params.runtime_entity_id
        player._kaRuntimeId = playerRuntimeId
      }
      
      if (data.name === 'change_dimension' || (data.name === 'play_status' && data.params?.status === 'player_spawn')) {
        targets.clear()
      }

      if (data.name === 'add_player' && data.params) {
        targets.set(data.params.runtime_id, {
          x: data.params.position?.x || 0,
          y: data.params.position?.y || 0,
          z: data.params.position?.z || 0,
          type: 'player',
          name: (data.params.username || data.params.name || '').toLowerCase(),
          isNpc: false,
          unique_id: data.params.ability_data?.unique_id || data.params.entity_id_self,
          _stillTicks: 0
        })
      }
      
      if (data.name === 'add_entity' && data.params) {
        targets.set(data.params.runtime_id, {
          x: data.params.position?.x || 0,
          y: data.params.position?.y || 0,
          z: data.params.position?.z || 0,
          type: 'entity',
          unique_id: data.params.entity_id_self
        })
      }
      
      if (data.name === 'set_entity_data' && data.params) {
        const ent = targets.get(data.params.runtime_entity_id)
        if (ent && data.params.metadata) {
          for (const entry of data.params.metadata) {
            if (ent.type === 'player' && entry && entry.key === 'scale' && entry.value !== 1) ent.isNpc = true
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
          ent._stillTicks = 0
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

    player.on('serverbound', (data) => {
      if (!player._killauraEnabled || data.name !== 'player_auth_input' || !player.upstream) return
      
      for (const [rid, ent] of targets) {
        if (ent.type === 'player') {
          if (ent._stillTicks === undefined) ent._stillTicks = 0
          ent._stillTicks++
        }
        if (ent._stillTicks > 150) targets.delete(rid)
      }

      const now = Date.now()
      if (now - lastAttackTime < 1000 / player._killauraCPS) return

      let closest = null
      let closestDist = player._killauraRange

      for (const [rid, ent] of targets) {
        if (rid === playerRuntimeId || ent.type !== 'player' || ent.isNpc) continue
        if (player._friends && player._friends.has(ent.name)) continue

        const dx = ent.x - playerPos.x
        const dy = (ent.y + 0.9) - (playerPos.y - 0.62)
        const dz = ent.z - playerPos.z
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

        if (dist < closestDist) {
          closestDist = dist
          closest = { rid, dist, x: ent.x, y: ent.y, z: ent.z }
        }
      }
      
      if (!closest) return
      lastAttackTime = now

      if (player._critEnabled !== false) {
        const bp = { ...data.params }
        player.upstream.queue('player_auth_input', { ...bp, position: { x: playerPos.x, y: playerPos.y + 1.0, z: playerPos.z }, delta: { x: 0, y: 0, z: 0 }, input_data: { ...bp.input_data, jumping: true, jump_down: true }, tick: 0n })
        for (let i = 0; i < 6; i++) {
          player.upstream.queue('player_auth_input', { ...bp, position: { x: playerPos.x, y: playerPos.y + 0.5 - i * 0.1, z: playerPos.z }, delta: { x: 0, y: 0, z: 0 }, tick: 0n })
        }
      }

      queueEntityAttack(player, closest.rid, playerPos, { x: closest.x, y: closest.y, z: closest.z })
      player.queue('animate', { action_id: 1, runtime_entity_id: BigInt(playerRuntimeId || 1), rowing_time: 0 })
    })
  },

  onEnable () {
    registerCommand('killaura', 'Attack nearby players.', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      const val = parseInt(args[1])

      if (cmd === 'cps') {
        if (isNaN(val) || val < 1 || val > 20) return sendMsg(player, theme.error('Use: .killaura cps <1-20>'))
        player._killauraCPS = val
        sendMsg(player, theme.line('KillAura', `CPS: ${val}`))
      } else if (cmd === 'range') {
        if (isNaN(val) || val < 1 || val > 100) return sendMsg(player, theme.error('Use: .killaura range <1-100>'))
        player._killauraRange = val
        sendMsg(player, theme.line('KillAura', `Range: ${val}`))
      } else {
        player._killauraEnabled = !player._killauraEnabled
        sendMsg(player, theme.toggle('KillAura', player._killauraEnabled))
      }
    }, {
      action: { type: 'enum', enumName: 'KillauraAction', values: ['cps', 'range'], optional: true },
      value: { type: 'int', optional: true }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }