'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const ARRIVE_DISTANCE = 1.0
const MAX_PACKET_STEP = 3.0

module.exports = {
  name: 'MobTP',
  description: 'Teleport to entities in real-time',

  onPlayer (player, relay) {
    player._mobtpTargetRid = null
    player._mobtpPhase = 'idle'
    if (!player._trackedEntities) player._trackedEntities = new Map()

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) player._mobtpRid = data.params.runtime_entity_id
      if (data.name === 'add_entity' && data.params) {
        player._trackedEntities.set(String(data.params.runtime_id), {
          x: data.params.position.x, y: data.params.position.y, z: data.params.position.z,
          type: data.params.entity_type, rid: data.params.runtime_id
        })
      }
      if (data.name === 'remove_actor' && data.params) {
        const id = String(data.params.runtime_entity_id)
        player._trackedEntities.delete(id)
        if (player._mobtpTargetRid === id) player._mobtpPhase = 'idle'
      }
      if (data.name === 'move_entity' && data.params) {
        const ent = player._trackedEntities.get(String(data.params.runtime_id))
        if (ent && data.params.position) {
          ent.x = data.params.position.x; ent.y = data.params.position.y; ent.z = data.params.position.z
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        if (player._mobtpPhase === 'flying' && player._mobtpTargetRid) {
          processRealTimeFlight(player, data.params)
        }
      }
    })
  },

  onEnable (relay) {
    registerCommand('mobtp', 'Teleport to an entity.', (player, args) => {
      if (!args[0]) return
      const query = args[0].toLowerCase()
      const target = Array.from(player._trackedEntities.values()).find(e => e.type.toLowerCase().includes(query))
      if (!target) return
      
      player._mobtpTargetRid = String(target.rid)
      player._mobtpPhase = 'flying'
    })
  }
}

function processRealTimeFlight (player, authParams) {
  const target = player._trackedEntities.get(player._mobtpTargetRid)
  if (!target) { player._mobtpPhase = 'idle'; return }

  const pos = authParams.position
  const dx = target.x - pos.x
  const dy = target.y - pos.y
  const dz = target.z - pos.z
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)

  if (distance < ARRIVE_DISTANCE) {
    player._mobtpPhase = 'idle'
    player.queue('move_player', { 
      runtime_id: Number(player._mobtpRid), 
      position: { x: target.x, y: target.y, z: target.z }, 
      pitch: authParams.pitch || 0, yaw: authParams.yaw || 0, 
      head_yaw: authParams.yaw || 0, mode: 'teleport', on_ground: true, 
      ridden_runtime_id: 0, teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n 
    })
  } else {
    const step = Math.min(MAX_PACKET_STEP, distance)
    const ratio = step / distance
    authParams.position.x += dx * ratio
    authParams.position.y += dy * ratio
    authParams.position.z += dz * ratio
  }
}