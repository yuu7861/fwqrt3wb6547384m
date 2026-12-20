'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { breakBlock } = require('../core/block-breaker')

module.exports = {
  name: 'PacketMine',
  description: 'Toggle packetmine',

  onPlayer(player) {
    if (player._pmEnabled === undefined) player._pmEnabled = false
    player._pmState = null
    player._pmTarget = null
    player._pmActive = false
    player._pmFace = 1

    player.on('serverbound', (data) => {
      if (!player._pmEnabled || !data || !data.params) return
      const p = data.params

      if (data.name === 'inventory_transaction') {
        const type = p.transaction?.transaction_type
        const td = p.transaction?.transaction_data
        
        if ((type === 'item_use' || type === 2 || type === 'item_use_on_block') && td?.action_type === 'click_block') {
          if (td.block_runtime_id === 0 || td.block_runtime_id === 11594) return
          if (!td.block_position) return

          const newTarget = { 
            x: Math.floor(td.block_position.x), 
            y: Math.floor(td.block_position.y), 
            z: Math.floor(td.block_position.z) 
          }
          
          player._pmTarget = newTarget
          player._pmFace = td.face ?? 1
          player._pmState = { startedAt: 0, stoppedSent: false }
          player._pmActive = true
          
          sendMsg(player, theme.line('PacketMine', `§7Breaking block: §f${newTarget.x}, ${newTarget.y}, ${newTarget.z}`))
        }
      }

      if (data.name === 'player_auth_input') {
        if (p.block_action) {
          for (const blockAction of p.block_action) {
            if (blockAction.action === 'start_break' && blockAction.position) {
              const capTarget = {
                x: Math.floor(blockAction.position.x),
                y: Math.floor(blockAction.position.y),
                z: Math.floor(blockAction.position.z)
              }
              player._pmTarget = capTarget
              player._pmFace = blockAction.face ?? 5
              player._pmState = { startedAt: 0, stoppedSent: false }
              player._pmActive = true
              
              sendMsg(player, theme.line('PacketMine', `§7Breaking block: §f${capTarget.x}, ${capTarget.y}, ${capTarget.z}`))
            }
          }
        }

        if (player._pmActive && player._pmTarget) {
          const finished = breakBlock(
            player,
            p,
            player._pmTarget,
            player._pmFace,
            player._pmState,
            0
          )

          if (finished) {
            player._pmActive = false
            player._pmTarget = null
            player._pmState = null
          }
        }
      }
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params?.runtime_entity_id) {
        player._amRid = data.params.runtime_entity_id
      }
    })
  },

  onEnable() {
    registerCommand('packetmine', 'Mines blocks with packets.', (player, args) => {
      player._pmEnabled = !player._pmEnabled
      if (!player._pmEnabled) {
        player._pmActive = false
        player._pmTarget = null
        player._pmState = null
      }
      sendMsg(player, theme.toggle('PacketMine', player._pmEnabled))
    }, {
      action: {
        type: 'enum',
        enumName: 'PacketMineAction',
        values: ['toggle'],
        optional: true
      }
    })
  }
}

function sendMsg(p, t) {
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false })
}