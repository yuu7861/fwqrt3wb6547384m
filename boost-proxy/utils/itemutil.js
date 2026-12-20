'use strict'

function useItem(player, pos, slot = 0, targetItem = null) {
  const item = targetItem || { 
    network_id: 0, 
    count: 0, 
    metadata: 0, 
    block_runtime_id: 0, 
    extra: { has_nbt: false } 
  }

  if (player._activeEatingInterval) {
    clearInterval(player._activeEatingInterval)
    player._activeEatingInterval = null
  }

  player.upstream.queue('inventory_transaction', {
    transaction: {
      legacy: {
        legacy_request_id: 0
      },
      transaction_type: 'item_use',
      actions: [],
      transaction_data: {
        action_type: 'click_air',
        block_position: { x: 0, y: 0, z: 0 },
        face: 0,
        hotbar_slot: slot,
        held_item: item,
        player_pos: { x: pos.x, y: pos.y, z: pos.z },
        click_pos: { x: 0, y: 0, z: 0 },
        block_runtime_id: 0
      }
    }
  })

  const sendInputPacket = (inputFlags) => {
    const rot = player._itemUserRot || { x: 0, y: 0, z: 0 }
    const currentPos = player._itemUserPos || pos
    
    player.upstream.queue('player_auth_input', {
      pitch: rot.x,
      yaw: rot.y,
      position: { x: currentPos.x, y: currentPos.y, z: currentPos.z },
      move_vector: { x: 0, y: 0 },
      head_yaw: rot.y,
      input_data: {
        ascend: false,
        descend: false,
        north_jump: false,
        jump_down: false,
        sprint_down: false,
        change_height: false,
        jumping: false,
        auto_jumping_in_water: false,
        sneaking: false,
        sneak_down: false,
        up: false,
        down: false,
        left: false,
        right: false,
        up_left: false,
        up_right: false,
        want_up: false,
        want_down: false,
        want_down_slow: false,
        background_down: false,
        sneak_toggle_down: false,
        ace_down: false,
        is_stroke_input: false,
        paddle_left: false,
        paddle_right: false,
        hand_interaction: false,
        item_interact: inputFlags.interact || false,
        item_use: inputFlags.use || false,
        start_using_item: false,
        using_item: inputFlags.using || false,
        continue_using_item: false,
        horizontal_collision: false,
        vertical_collision: false,
        down_left: false,
        down_right: false,
        is_rendering: false
      },
      input_mode: 'mouse',
      play_mode: 'normal',
      interaction_model: 'touch',
      interact_rotation: { x: rot.y, y: rot.x },
      tick: BigInt(0),
      delta: { x: 0, y: 0, z: 0 },
      item_use_transaction: null,
      item_stack_request: null,
      block_action: null,
      predicted_vehicle: null,
      analogue_move_vector: { x: 0, y: 0 },
      camera_orientation: { x: 0, y: 0, z: 0 },
      raw_move_vector: { x: 0, y: 0 }
    })
  }

  sendInputPacket({ interact: true })

  player.queue('animate', {
    action_id: 1,
    runtime_entity_id: BigInt(player._itemUserRid || 1),
    rowing_time: 0
  })

  let tickCount = 0
  player._activeEatingInterval = setInterval(() => {
    tickCount++

    if (tickCount >= 32) {
      clearInterval(player._activeEatingInterval)
      player._activeEatingInterval = null
      sendInputPacket({ use: true })
      return
    }

    sendInputPacket({ using: true })
  }, 50)
}

module.exports = {
  useItem
}