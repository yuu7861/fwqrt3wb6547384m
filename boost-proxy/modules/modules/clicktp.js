'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const ARRIVE_DISTANCE = 0.5
const MAX_PACKET_STEP = 3.0

module.exports = {
  name: 'ClickTP',
  description: 'Teleport to clicked block',

  onPlayer(player) {
    player._ctpEnabled = false
    player._ctpPhase = 'idle'
    player._ctpTarget = null
    player._playerTpRid = null

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._lastRealPos = { ...data.params.position }
        
        if (player._ctpPhase === 'flying' && player._ctpTarget) {
          processFlightStep(player, data.params)
        }
      }

      if (!player._ctpEnabled || data.name !== 'inventory_transaction') return
      
      const p = data.params
      const td = p.transaction?.transaction_data
      if (td?.action_type === 'click_block' || (p.transaction?.transaction_type === 'item_use_on_block')) {
        if (!td.block_position) return
        
        player._ctpTarget = {
          x: td.block_position.x + 0.5,
          y: td.block_position.y + 1.1,
          z: td.block_position.z + 0.5
        }
        player._ctpPhase = 'flying'
        sendMsg(player, theme.line('ClickTP', `§7Teleporting to §f${Math.floor(player._ctpTarget.x)}, ${Math.floor(player._ctpTarget.y)}, ${Math.floor(player._ctpTarget.z)}`))
      }
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._playerTpRid = data.params.runtime_entity_id
      }
    })
  },

  onEnable() {
    registerCommand('clicktp', 'Teleport where you clicked.', (player) => {
      player._ctpEnabled = !player._ctpEnabled
      sendMsg(player, theme.toggle('ClickTP', player._ctpEnabled))
    })
  }
}

function processFlightStep(player, params) {
  const dest = player._ctpTarget
  const pos = params.position
  const dx = dest.x - pos.x, dy = dest.y - pos.y, dz = dest.z - pos.z
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)

  if (distance < ARRIVE_DISTANCE) {
    player._ctpPhase = 'idle'
    player._ctpTarget = null
    player.queue('move_player', { 
      runtime_id: Number(player._playerTpRid), 
      position: dest, 
      pitch: params.pitch || 0, yaw: params.yaw || 0, head_yaw: params.yaw || 0,
      mode: 'teleport', on_ground: true, ridden_runtime_id: 0,
      teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n 
    })
    sendMsg(player, theme.line('ClickTP', '§aArrived!'))
    return
  }

  const step = Math.min(MAX_PACKET_STEP, distance)
  const ratio = step / distance
  pos.x += dx * ratio
  pos.y += dy * ratio
  pos.z += dz * ratio
  
  if (params.delta) {
    params.delta.x = 0; params.delta.y = 0; params.delta.z = 0
  }
}

function sendMsg(p, t) {
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false })
}