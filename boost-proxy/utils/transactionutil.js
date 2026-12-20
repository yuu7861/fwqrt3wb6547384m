'use strict'

function openBlock(player, authParams, blockPos, heldItem = null, face = 1) {
  if (!authParams || !authParams.position || !blockPos) return false

  try {
    const sendToServer = player.downstream?.queue 
      ? player.downstream.queue.bind(player.downstream) 
      : player.write.bind(player)

    sendToServer('inventory_transaction', {
      legacy_request_id: 0,
      legacy_transactions: [],
      transaction_type: 'item_use',
      actions: [],
      transaction_data: {
        action_type: 'click_block',
        block_pos: { 
          x: Math.floor(blockPos.x), 
          y: Math.floor(blockPos.y), 
          z: Math.floor(blockPos.z) 
        },
        face: face,
        hotbar_slot: authParams.hotbar_slot ?? 0,
        held_item: heldItem || {
          network_id: 0,
          count: 0,
          block_runtime_id: 0,
          extra: { has_nbt: false, can_place: [], can_destroy: [] }
        },
        player_pos: { 
          x: authParams.position.x, 
          y: authParams.position.y, 
          z: authParams.position.z 
        },
        click_pos: { x: 0.5, y: 0.5, z: 0.5 },
        block_runtime_id: 0
      }
    })
    return true
  } catch (e) {
    return false
  }
}

function checkInventoryContent(player, targetWindowId, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let timeoutTimer = null

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer)
      player.removeListener('clientbound', packetHandler)
    }

    const packetHandler = (data) => {
      if (!data || data.name !== 'inventory_content' || !data.params) return

      const { window_id, input } = data.params

      if (window_id === targetWindowId) {
        cleanup()
        
        const filledSlots = []
        if (Array.isArray(input)) {
          input.forEach((item, index) => {
            if (item && item.network_id !== 0 && item.count > 0) {
              filledSlots.push({
                slot: index,
                network_id: item.network_id,
                count: item.count,
                raw: item
              })
            }
          })
        }
        resolve(filledSlots)
      }
    }

    player.on('clientbound', packetHandler)

    timeoutTimer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out waiting for container window ID: ${targetWindowId}`))
    }, timeoutMs)
  })
}

module.exports = {
  openBlock,
  checkInventoryContent
}