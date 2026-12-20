'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'EatCommand',
  description: 'Simulates strict bound transaction eating sequence',

  onPlayer(player, relay) {
    if (player._eatPos === undefined) player._eatPos = { x: 0, y: 0, z: 0 }
    if (player._eatRot === undefined) player._eatRot = { x: 0, y: 0, z: 0 }
    player._eatInventory = []
    player._lastClientTick = BigInt(0)

    player.on('clientbound', (data) => {
      if (data.name === 'inventory_content' && data.params?.container_id === 0) {
        player._eatInventory = data.params.input || []
      }
      if (data.name === 'inventory_slot' && data.params?.container_id === 0) {
        if (!player._eatInventory) player._eatInventory = []
        player._eatInventory[data.params.slot] = data.params.item
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input') {
        if (data.params?.position) player._eatPos = data.params.position
        if (data.params?.rotation) player._eatRot = data.params.rotation
        if (data.params?.tick !== undefined) {
          player._lastClientTick = BigInt(data.params.tick)
        }
      }
    })
  },

  onEnable(relay) {
    registerCommand('eat', 'Simulate custom structural eat sequence.', (player, args) => {
      if (!player.upstream) return
      const baseTick = player._lastClientTick > BigInt(0) ? player._lastClientTick : BigInt(1157)

      let item7 = player._eatInventory?.[7] || {
        network_id: 304,
        count: 16,
        metadata: 0,
        has_stack_id: 0,
        block_runtime_id: 0,
        extra: { has_nbt: 0, can_place_on: [], can_destroy: [] }
      }

      const snapshotPos = { ...player._eatPos }
      const snapshotRot = { ...player._eatRot }

      player.upstream.queue('inventory_transaction', {
        transaction: {
          legacy: { legacy_request_id: 0 },
          transaction_type: 'item_use',
          actions: [],
          transaction_data: {
            action_type: 'click_air',
            trigger_type: 'unknown',
            block_position: { x: 0, y: 0, z: 0 },
            face: 255,
            hotbar_slot: 7,
            held_item: item7,
            player_pos: snapshotPos,
            click_pos: { x: 0, y: 0, z: 0 },
            block_runtime_id: 0,
            client_prediction: 'failure',
            client_cooldown_state: 'off'
          }
        }
      })

      setTimeout(() => {
        if (!player.upstream) return
        player.upstream.queue('player_auth_input', {
          pitch: snapshotRot.x, yaw: snapshotRot.y, position: snapshotPos, head_yaw: snapshotRot.y,
          move_vector: { x: 0, y: 0 },
          input_data: {
            ascend: false, descend: false, north_jump: false, jump_down: false, sprint_down: false,
            change_height: false, jumping: false, auto_jumping_in_water: false, sneaking: false, sneak_down: false,
            up: false, down: false, left: false, right: false, up_left: false, up_right: false, want_up: false,
            want_down: false, want_down_slow: false, background_down: false, sneak_toggle_down: false, ace_down: false,
            is_stroke_input: false, paddle_left: false, paddle_right: false, hand_interaction: false,
            item_interact: false, item_use: false,
            start_using_item: true, using_item: false, continue_using_item: false,
            horizontal_collision: false, vertical_collision: false, down_left: false, down_right: false, is_rendering: false
          },
          input_mode: 'mouse', play_mode: 'normal', interaction_model: 'touch',
          interact_rotation: { x: snapshotRot.y, y: snapshotRot.x }, 
          tick: baseTick + 1n, 
          delta: { x: 0, y: 0, z: 0 },
          item_use_transaction: null, item_stack_request: null, block_action: null, predicted_vehicle: null,
          analogue_move_vector: { x: 0, y: 0 }, camera_orientation: { x: 0, y: 0, z: 0 }, raw_move_vector: { x: 0, y: 0 }
        })
      }, 44)

      setTimeout(() => {
        if (!player.upstream) return
        player.upstream.queue('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_release',
            actions: [],
            transaction_data: {
              action_type: 'release',
              hotbar_slot: 7,
              held_item: item7,
              head_pos: snapshotPos
            }
          }
        })
      }, 490)

      sendMsg(player, theme.line('EatLogger', `§aSequence sent.`))
    })
  }
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }