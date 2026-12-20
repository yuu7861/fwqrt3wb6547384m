'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const ARRIVE_DISTANCE = 1.5
const MAX_PACKET_STEP = 3.0

module.exports = {
  name: 'EnemyTP',
  description: 'Sneak to automatically scan and TP to the closest player',

  onPlayer (player, relay) {
    if (player._enemytpEnabled === undefined) player._enemytpEnabled = false
    player._enemytpPhase = 'idle'
    player._enemytpTarget = null
    player._enemytpLastSneak = false
    player._enemytpRid = null
    player._enemytpPos = null
    if (!player._trackedPlayers) player._trackedPlayers = new Map()

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._enemytpRid = data.params.runtime_entity_id
        player._enemytpPhase = 'idle'
        player._enemytpTarget = null
        player._trackedPlayers.clear()
        return
      }

      if (data.name === 'change_dimension' || data.name === 'transfer') {
        player._trackedPlayers.clear()
        player._enemytpPhase = 'idle'
        player._enemytpTarget = null
        return
      }

      if (data.name === 'add_player' && data.params) {
        const name = (data.params.username || data.params.name || '').toLowerCase()
        const pos = data.params.position
        const rid = data.params.runtime_id
        if (name && pos) {
          player._trackedPlayers.set(name, { x: pos.x, y: pos.y, z: pos.z, displayName: data.params.username || name, rid })
        }
      }

      if (data.name === 'remove_player' && data.params) {
        for (const [name, p] of player._trackedPlayers.entries()) {
          if (String(p.rid) === String(data.params.runtime_entity_id)) {
            player._trackedPlayers.delete(name)
            break
          }
        }
      }

      if (data.name === 'move_player' && data.params && player._trackedPlayers) {
        for (const p of player._trackedPlayers.values()) {
          if (String(p.rid) === String(data.params.runtime_id) && data.params.position) {
            p.x = data.params.position.x
            p.y = data.params.position.y
            p.z = data.params.position.z
            break
          }
        }
      }

      if (player._enemytpPhase === 'flying') {
        if (data.name === 'move_player' || data.name === 'correct_player_movement') {
          if (data.name === 'move_player' && data.params?.position && player._enemytpPos) {
            const p = data.params.position
            if (Math.abs(p.x - player._enemytpPos.x) > 200 || Math.abs(p.y - player._enemytpPos.y) > 200 || Math.abs(p.z - player._enemytpPos.z) > 200) {
              player._enemytpPhase = 'idle'
              player._enemytpTarget = null
              sendMsg(player, theme.toggle('EnemyTP', false) + ' (server teleport)')
              return
            }
          }
          des.canceled = true
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position) return
      player._enemytpPos = data.params.position

      if (!player._enemytpEnabled || !player._enemytpRid) {
        player._enemytpLastSneak = isSneaking(data.params.input_data)
        return
      }

      if (player._enemytpPhase === 'flying' && player._enemytpTarget) {
        stepFlight(player, data.params)
        return
      }

      const sneakNow = isSneaking(data.params.input_data)
      if (sneakNow && !player._enemytpLastSneak) {
        startTpToClosestPlayer(player)
      }
      player._enemytpLastSneak = sneakNow
    })
  },

  onEnable (relay) {
    registerCommand('enemytp', 'Teleport to nearby enemies.', (player) => {
      player._enemytpEnabled = !player._enemytpEnabled
      if (!player._enemytpEnabled) {
        player._enemytpPhase = 'idle'
        player._enemytpTarget = null
      }
      sendMsg(player, theme.toggle('EnemyTP', player._enemytpEnabled, player._enemytpEnabled ? '— sneak to instantly TP' : ''))
    })
  }
}

function isSneaking (f) {
  if (!f || typeof f !== 'object') return false
  return !!(f.sneaking || f.sneak_down || f.sneak_current_raw || f.start_sneaking)
}

function startTpToClosestPlayer (player) {
  if (player._trackedPlayers.size === 0) {
    sendMsg(player, theme.error('No entities loaded in network range yet.'))
    return
  }

  const pos = player._enemytpPos
  let closestPlayer = null
  let minDistance = Infinity

  for (const p of player._trackedPlayers.values()) {
    const dx = p.x - pos.x
    const dy = p.y - pos.y
    const dz = p.z - pos.z
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

    if (dist < minDistance && dist > 1.5) {
      minDistance = dist
      closestPlayer = p
    }
  }

  if (!closestPlayer) {
    sendMsg(player, theme.error('No suitable player targets found nearby.'))
    return
  }

  player._enemytpTarget = { x: closestPlayer.x, y: closestPlayer.y + 1, z: closestPlayer.z }
  player._enemytpPhase = 'flying'
  sendMsg(player, theme.line('EnemyTP', `§7→ §f${closestPlayer.displayName}`))
}

function stepFlight (player, authParams) {
  const pos = authParams.position, dest = player._enemytpTarget
  if (!dest) return

  let currentX = pos.x
  let currentY = pos.y
  let currentZ = pos.z
  let lastTickValue = authParams.tick || 0n

  while (player._enemytpPhase === 'flying') {
    const dx = dest.x - currentX
    const dy = dest.y - currentY
    const dz = dest.z - currentZ
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

    if (dist < ARRIVE_DISTANCE) {
      currentX = dest.x
      currentY = dest.y
      currentZ = dest.z
      player._enemytpPhase = 'idle'
      player._enemytpTarget = null
    } else {
      const step = Math.min(MAX_PACKET_STEP, dist)
      const ratio = step / dist
      currentX += dx * ratio
      currentY += dy * ratio
      currentZ += dz * ratio
    }

    lastTickValue++

    if (player._enemytpPhase === 'flying') {
      const subPacket = {
        ...authParams,
        position: { x: currentX, y: currentY, z: currentZ },
        tick: BigInt(lastTickValue),
        delta: authParams.delta ? { x: 0, y: 0, z: 0 } : undefined
      }
      player.upstream.queue('player_auth_input', subPacket)
    }
  }

  authParams.position.x = currentX
  authParams.position.y = currentY
  authParams.position.z = currentZ
  authParams.tick = BigInt(lastTickValue)
  if (authParams.delta) { authParams.delta.x = 0; authParams.delta.y = 0; authParams.delta.z = 0 }

  player.queue('move_player', { 
    runtime_id: Number(player._enemytpRid), 
    position: { x: currentX, y: currentY, z: currentZ }, 
    pitch: authParams.pitch || 0, 
    yaw: authParams.yaw || 0, 
    head_yaw: authParams.yaw || 0, 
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