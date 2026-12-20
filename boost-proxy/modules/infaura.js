'use strict'

// Droopy infiniteaura ported to meteor API.

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const SPEED = 5
const ATTACK_RANGE = 3

module.exports = {
  name: 'InfAura',
  description: 'Fly-to-target infinite aura',

  onPlayer (player, relay) {
    if (player._infauraEnabled === undefined) player._infauraEnabled = false

    let phase = 'idle', currentTarget = null, homePos = null, serverPos = null, playerRuntimeId = null
    const entities = new Map()
    let pauseUntil = 0

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) playerRuntimeId = data.params.runtime_entity_id
      if (data.name === 'move_player' && !player._flyEnabled && !player._cflyFlying && !player._antihitEnabled) { pauseUntil = Date.now() + 2000; phase = 'idle'; currentTarget = null }
      if (data.name === 'entity_event' && data.params) { if (data.params.event_id === 'death_animation' || data.params.event_id === 'respawn') { pauseUntil = Date.now() + 1500; phase = 'idle'; currentTarget = null } }
      if (data.name === 'add_player' && data.params) entities.set(data.params.runtime_id, { x: data.params.position?.x || 0, y: data.params.position?.y || 0, z: data.params.position?.z || 0, name: (data.params.username || data.params.name || '').toLowerCase() })
      if (data.name === 'move_entity' && data.params?.position) { const ent = entities.get(data.params.runtime_entity_id); if (ent) { ent.x = data.params.position.x; ent.y = data.params.position.y; ent.z = data.params.position.z } }
      if (data.name === 'move_entity_delta' && data.params) { const ent = entities.get(data.params.runtime_entity_id); if (ent) { if (data.params.x !== undefined) ent.x = data.params.x; if (data.params.y !== undefined) ent.y = data.params.y; if (data.params.z !== undefined) ent.z = data.params.z } }
      if (data.name === 'remove_entity' && data.params) entities.delete(data.params.entity_id_self)
    })

    player.on('serverbound', (data) => {
      if (!player._infauraEnabled || data.name !== 'player_auth_input' || !player.upstream) return
      if (Date.now() < pauseUntil) return
      const params = data.params; if (!params.position) return

      if (phase === 'idle') {
        let best = null, bestDist = 999
        for (const [rid, ent] of entities) {
          if (rid === playerRuntimeId) continue
          if (player._friends && player._friends.has(ent.name)) continue
          const dx = ent.x - params.position.x, dy = ent.y - params.position.y, dz = ent.z - params.position.z
          const dist = Math.sqrt(dx*dx + dy*dy + dz*dz)
          if (dist > ATTACK_RANGE && dist <= 50 && dist < bestDist) { best = { rid, ent, dist }; bestDist = dist }
        }
        if (!best) return
        currentTarget = best; homePos = { x: params.position.x, y: params.position.y, z: params.position.z }; serverPos = { ...homePos }; phase = 'going'
      }

      if (phase === 'going') {
        const dx = currentTarget.ent.x - serverPos.x, dz = currentTarget.ent.z - serverPos.z, hDist = Math.sqrt(dx*dx + dz*dz)
        if (hDist <= ATTACK_RANGE) { serverPos.y = currentTarget.ent.y; phase = 'attacking' }
        else { const s = SPEED / hDist; serverPos.x += dx*s; serverPos.z += dz*s }
        params.position.x = serverPos.x; params.position.y = serverPos.y; params.position.z = serverPos.z
        if (params.delta) { params.delta.x = 0; params.delta.y = 0; params.delta.z = 0 }
      }

      if (phase === 'attacking') {
        if (!currentTarget?.rid) { phase = 'idle'; currentTarget = null; return }
        params.position.x = serverPos.x; params.position.y = serverPos.y; params.position.z = serverPos.z
        if (params.delta) { params.delta.x = 0; params.delta.y = 0; params.delta.z = 0 }
        player.upstream.queue('inventory_transaction', { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: 'item_use_on_entity', actions: [], transaction_data: { entity_runtime_id: BigInt(currentTarget.rid), action_type: 'attack', hotbar_slot: 0, held_item: { network_id: 0 }, player_pos: { x: serverPos.x, y: serverPos.y, z: serverPos.z }, click_pos: { x: 0, y: 0, z: 0 } } } })
        phase = 'returning'
      }

      if (phase === 'returning') {
        const dx = homePos.x - serverPos.x, dy = homePos.y - serverPos.y, dz = homePos.z - serverPos.z, dist = Math.sqrt(dx*dx + dy*dy + dz*dz)
        if (dist <= 2) { phase = 'idle'; currentTarget = null; return }
        const s = SPEED / dist; serverPos.x += dx*s; serverPos.y += dy*s; serverPos.z += dz*s
        params.position.x = serverPos.x; params.position.y = serverPos.y; params.position.z = serverPos.z
        if (params.delta) { params.delta.x = 0; params.delta.y = 0; params.delta.z = 0 }
      }
    })
  },

  onEnable (relay) {
    registerCommand('infaura', 'Fly-to-target aura (.infaura on/off)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._infauraEnabled = true; sendMsg(player, theme.toggle('InfAura', true)) }
      else if (arg === 'off') { player._infauraEnabled = false; sendMsg(player, theme.toggle('InfAura', false)) }
      else sendMsg(player, theme.line('InfAura', `is ${theme.status(player._infauraEnabled)}`))
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
