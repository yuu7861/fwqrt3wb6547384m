'use strict'

const { sanitizePacketParams } = require('./packet-compat')

const InvUtil = require('../utils/invutil') 

function sendAttack(player, targetRid, playerPos, clickPos) {
  if (!player?.upstream || targetRid == null) return false

  
  const selectedSlot = InvUtil.getSelectedSlot(player)
  const item = InvUtil.getItem(player, selectedSlot)


  const held = (item && item.network_id !== 0) ? item : {
    network_id: 0,
    count: 0,
    metadata: 0,
    has_stack_id: false,
    block_runtime_id: 0,
    extra: {
      has_nbt: false,
      nbt: null,
      can_place_on: [],
      can_destroy: []
    }
  }

  const pos = playerPos || { x: 0, y: 0, z: 0 }
  const click = clickPos || { x: 0, y: 0, z: 0 }

  try {
    return player.upstream.queue('inventory_transaction', sanitizePacketParams({
      transaction: {
        legacy: { legacy_request_id: 0 },
        transaction_type: 'item_use_on_entity',
        actions: [],
        transaction_data: {
          entity_runtime_id: BigInt(targetRid),
          action_type: 'attack',
          hotbar_slot: selectedSlot,
          held_item: held,
          player_pos: pos,
          click_pos: click
        }
      }
    }))
  } catch (e) {
    return false
  }
}

module.exports = { sendAttack }