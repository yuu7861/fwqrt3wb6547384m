'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const MAP_MIN = 0
const MAP_MAX = 1200
const SAFE_Y = 110
const MAX_PACKET_STEP = 3.0

module.exports = {
  name: 'Wild',
  description: 'Teleport to a random location',
  category: 'Movement',

  onPlayer (player, relay) {
    player._wildAuth = null
    player._wildRid = null

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._wildRid = data.params.runtime_entity_id
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._wildAuth = data.params
      }
    })
  },

  onEnable (relay) {
    registerCommand('wild', 'Teleport to a random location', (player, args) => {
      if (!player._wildAuth || !player._wildRid) {
        sendMsg(player, theme.error('Not ready yet.'))
        return
      }

      const x = Math.floor(Math.random() * (MAP_MAX - MAP_MIN) + MAP_MIN)
      const z = Math.floor(Math.random() * (MAP_MAX - MAP_MIN) + MAP_MIN)
      const target = { x: x, y: SAFE_Y, z: z }

      sendMsg(player, theme.line('Wild', `§7Teleporting to §f${x}, ${SAFE_Y}, ${z}`))
      
      executeWildTp(player, target)
    })
  }
}

function executeWildTp (player, dest) {
  const auth = player._wildAuth
  let cur = { ...auth.position }
  
  let ticks = 0
  while (Math.abs(cur.x - dest.x) > 1 || Math.abs(cur.z - dest.z) > 1 || Math.abs(cur.y - dest.y) > 1) {
    const dx = dest.x - cur.x
    const dy = dest.y - cur.y
    const dz = dest.z - cur.z
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const step = Math.min(MAX_PACKET_STEP, dist)
    const ratio = step / dist
    
    cur.x += dx * ratio
    cur.y += dy * ratio
    cur.z += dz * ratio
    ticks++

    player.upstream.queue('player_auth_input', {
      ...auth,
      position: cur,
      tick: BigInt(Number(auth.tick) + ticks),
      delta: { x: 0, y: 0, z: 0 }
    })
  }

  player.queue('move_player', {
    runtime_id: Number(player._wildRid),
    position: cur,
    pitch: auth.pitch || 0,
    yaw: auth.yaw || 0,
    head_yaw: auth.yaw || 0,
    mode: 'teleport',
    on_ground: false,
    ridden_runtime_id: 0,
    teleport: { cause: 'unknown', source_entity_type: 0 },
    tick: 0n
  })
}

function sendMsg (p, t) { 
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) 
}