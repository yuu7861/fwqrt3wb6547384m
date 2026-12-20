'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const MAX_PACKET_STEP = 3.0

module.exports = {
  name: 'desync',
  description: 'desync',

  onPlayer(player, relay) {
    player._desyncEnabled = false
    player._desyncLastAuth = null
    player._desyncGhostPos = null
    player._isGhosting = false
    player._desyncRid = null

    player.on('serverbound', (data, des) => {
      if (data.name === 'player_auth_input') {
        player._desyncLastAuth = data.params
        if (player._desyncEnabled) {
          player._desyncGhostPos = data.params.position
          if (des) des.canceled = true
          return
        }
      }

      if (player._desyncEnabled && data.name === 'inventory_transaction') {
        const trans = data.params.transaction
        if (trans?.transaction_type === 'item_use_on_entity' && trans.transaction_data?.entity_runtime_id) {
          player._isGhosting = true
          
          const targetRid = trans.transaction_data.entity_runtime_id
          const targetEnt = Array.from(player._kaEntities || []).find(([rid]) => BigInt(rid) === BigInt(targetRid))
          
          if (targetEnt && player._desyncLastAuth) {
            const targetPos = { x: targetEnt[1].x, y: targetEnt[1].y, z: targetEnt[1].z }
            sendPos(player, targetPos)
            
            setTimeout(() => {
              if (player._desyncLastAuth && player._desyncEnabled) {
                sendPos(player, player._desyncGhostPos || player._desyncLastAuth.position)
                player._isGhosting = false
              }
            }, 50)
          }
        }
      }
    })

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._desyncRid = data.params.runtime_entity_id
      }

      if (player._desyncEnabled && data.name === 'move_player') {
        const rid = typeof data.params.runtime_id === 'bigint' ? Number(data.params.runtime_id) : data.params.runtime_id
        if (rid === player._runtimeId || rid === player._desyncRid) {
          if (des) des.canceled = true
        }
      }
    })
  },

  onEnable(relay) {
    registerCommand('desync', 'Become a ghost temporarily', (player, args) => {
      const mode = (args[0] || '').toLowerCase()
      
      if (mode === 'tp') {
        if (player._desyncGhostPos) {
          executeTp(player, player._desyncGhostPos)
          player._desyncEnabled = false
          player._desyncGhostPos = null
          sendMsg(player, theme.line('desync', 'Teleported to ghost position'))
        }
      } else {
        player._desyncEnabled = !player._desyncEnabled
        if (player._desyncEnabled) player._desyncGhostPos = player._desyncLastAuth?.position
        sendMsg(player, theme.toggle('desync', player._desyncEnabled))
      }
    }, {
      mode: {
        type: 'enum',
        enumName: 'DesyncMode',
        values: ['tp'],
        optional: true
      }
    })
  }
}

function sendPos(player, p) {
  try {
    player.upstream.queue('move_player', {
      runtime_id: Number(player._desyncRid || 0),
      position: p,
      pitch: 0,
      yaw: 0,
      head_yaw: 0,
      mode: 'teleport',
      on_ground: true,
      ridden_runtime_id: 0n,
      teleport: { cause: 'unknown', source_entity_type: 0 },
      tick: 0n
    })
  } catch (e) {}
}

function executeTp(player, dest) {
  const auth = player._desyncLastAuth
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
    runtime_id: Number(player._desyncRid),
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

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }