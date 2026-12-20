'use strict'

const { registerCommand } = require('./chat-commands')
const invUtil = require('../utils/invutil')

module.exports = {
  name: 'eat',
  description: 'eat command',

  onPlayer(player, relay) {
    player._eatPos = { x: 0, y: 0, z: 0 }
    player._eatTicks = 0

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._eatPos = data.params.position

        if (player._eatTicks > 0) {
          player._eatTicks--
          
          if (player._eatTicks === 31) {
            const slot = invUtil.getSelectedSlot(player)
            const item = invUtil.getItem(player, slot)
            if (!item) return
            
            const useItem = {
              network_id: item.network_id || 0,
              count: item.count || 1,
              metadata: item.metadata || 0,
              has_stack_id: item.has_stack_id ? 1 : 0,
              block_runtime_id: item.block_runtime_id || 0,
              extra: { has_nbt: 0, can_place_on: [], can_destroy: [] }
            }
            if (useItem.has_stack_id) useItem.stack_id = item.stack_id || 0

            try {
              player.upstream.queue('inventory_transaction', {
                transaction: {
                  legacy: { legacy_request_id: 0 },
                  transaction_type: 'item_use',
                  actions: [],
                  transaction_data: {
                    action_type: 'click_air',
                    trigger_type: 'player_input',
                    block_position: { x: 0, y: 0, z: 0 },
                    face: 255,
                    hotbar_slot: slot,
                    held_item: useItem,
                    player_pos: player._eatPos,
                    click_pos: { x: 0, y: 0, z: 0 },
                    block_runtime_id: 0,
                    client_prediction: 'success',
                    client_cooldown_state: 'off'
                  }
                }
              })
            } catch (e) {}
          } else if (player._eatTicks === 0) {
            const slot = invUtil.getSelectedSlot(player)
            const item = invUtil.getItem(player, slot)
            if (!item) return
            
            const releaseItem = {
              network_id: item.network_id || 0,
              count: Math.max(0, (item.count || 1) - 1),
              metadata: item.metadata || 0,
              has_stack_id: !!item.has_stack_id,
              block_runtime_id: item.block_runtime_id || 0,
              extra_data: Buffer.alloc(0)
            }
            if (releaseItem.has_stack_id) releaseItem.stack_id = { empty: 0, id: item.stack_id?.id || item.stack_id || 0 }

            try {
              player.upstream.queue('inventory_transaction', {
                transaction: {
                  legacy: { legacy_request_id: 0 },
                  transaction_type: 'item_release',
                  actions: [],
                  transaction_data: {
                    action_type: 'consume',
                    hotbar_slot: slot,
                    held_item: releaseItem,
                    head_pos: player._eatPos
                  }
                }
              })
              
              player.upstream.queue('completed_using_item', {
                used_item_id: item.network_id || 0,
                use_method: 'eat'
              })
            } catch (e) {}
          }
        }
      }
    })
  },

  onEnable(relay) {
    registerCommand('eat', 'eats selected slot', (player) => {
      player._eatTicks = 32
    })
  }
}