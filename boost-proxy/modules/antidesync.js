'use strict'

module.exports = {
  name: 'AntiDesync',
  description: 'Resets client and server state on death, dimension changes, or respawn to fix movement anomalies and disable high-risk modules',

  onPlayer(player, relay) {
    const resetProxyState = () => {
      player._lbreachEnabled = false
      player._lbreachGuardUntil = 0
      
      if (player._nofallEnabled !== undefined) {
        player._nofallEnabled = false
      }

      player._itemUserTick = 100n
      if (player._activeEatingInterval) {
        clearInterval(player._activeEatingInterval)
        player._activeEatingInterval = null
      }

      if (player.upstream) {
        const currentPos = player._lbreachPos || { x: 0, y: 0, z: 0 }
        const currentRot = player._lbreachRot || { pitch: 0, yaw: 0 }
        const rid = player._lbreachRid ? Number(player._lbreachRid) : 1

        player.upstream.queue('move_player', {
          runtime_id: rid,
          position: { x: currentPos.x, y: currentPos.y, z: currentPos.z },
          pitch: currentRot.pitch,
          yaw: currentRot.yaw,
          head_yaw: currentRot.yaw,
          mode: 'teleport',
          on_ground: true,
          ridden_runtime_id: 0n,
          teleport: { cause: 'unknown', source_entity_type: 0 },
          tick: 0n
        })

        player.upstream.queue('player_auth_input', {
          pitch: currentRot.pitch,
          yaw: currentRot.yaw,
          position: { x: currentPos.x, y: currentPos.y, z: currentPos.z },
          move_vector: { x: 0, y: 0 },
          head_yaw: currentRot.yaw,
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
            item_interact: false,
            item_use: false,
            start_using_item: false,
            using_item: false,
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
          interact_rotation: { x: currentRot.yaw, y: currentRot.pitch },
          tick: 0n,
          delta: { x: 0, y: 0, z: 0 },
          item_use_transaction: null,
          item_stack_request: null,
          block_action: null,
          predicted_vehicle: null,
          analogue_move_vector: { x: 0, y: 0 },
          camera_orientation: { x: 0, y: 0, z: 1 },
          raw_move_vector: { x: 0, y: 0 }
        })
      }
    }

    player.on('clientbound', (data) => {
      const name = data.name
      if (name === 'respawn' || name === 'change_dimension' || name === 'transfer') {
        resetProxyState()
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'respawn') {
        resetProxyState()
      }
    })
  }
}