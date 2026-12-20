'use strict'
const flags = [
  'ascend', 'descend', 'north_jump', 'jump_down', 'sprint_down', 'change_height', 'jumping',
  'auto_jumping_in_water', 'sneaking', 'sneak_down', 'up', 'down', 'left', 'right', 'up_left',
  'up_right', 'want_up', 'want_down', 'want_down_slow', 'want_up_slow', 'sprinting', 'ascend_block',
  'descend_block', 'sneak_toggle_down', 'persist_sneak', 'start_sprinting', 'stop_sprinting',
  'start_sneaking', 'stop_sneaking', 'start_swimming', 'stop_swimming', 'start_jumping',
  'start_gliding', 'stop_gliding', 'item_interact', 'block_action', 'item_stack_request',
  'handled_teleport', 'emoting', 'missed_swing', 'start_crawling', 'stop_crawling', 'start_flying',
  'stop_flying', 'received_server_data', 'client_predicted_vehicle', 'paddling_left', 'paddling_right',
  'block_breaking_delay_enabled', 'horizontal_collision', 'vertical_collision', 'down_left', 'down_right',
  'start_using_item', 'camera_relative_movement_enabled', 'rot_controlled_by_move_direction',
  'start_spin_attack', 'stop_spin_attack', 'hotbar_only_touch', 'jump_released_raw', 'jump_pressed_raw',
  'jump_current_raw', 'sneak_released_raw', 'sneak_pressed_raw', 'sneak_current_raw'
]
const i = flags.indexOf('start_using_item')
const v = 10414574138294272n
console.log('start_using index', i)
console.log('has start_using', Boolean(v & (1n << BigInt(i))))
console.log('has vertical_collision', Boolean(v & (1n << BigInt(flags.indexOf('vertical_collision')))))
console.log('has block_breaking', Boolean(v & (1n << BigInt(flags.indexOf('block_breaking_delay_enabled')))))

// After encode of only start_using + vertical + block_breaking
const { createSerializer, createDeserializer } = require('bedrock-protocol/src/transforms/serializer')
const ser = createSerializer('1.26.30')
const des = createDeserializer('1.26.30')
const buf = ser.createPacketBuffer({
  name: 'player_auth_input',
  params: {
    pitch: 0, yaw: 0, head_yaw: 0,
    position: { x: 1, y: 2, z: 3 },
    move_vector: { x: 0, z: 0 },
    input_data: {
      start_using_item: true,
      vertical_collision: true,
      block_breaking_delay_enabled: true
    },
    input_mode: 'mouse',
    play_mode: 'normal',
    interaction_model: 'touch',
    interact_rotation: { x: 0, z: 0 },
    tick: 1,
    delta: { x: 0, y: 0, z: 0 },
    analogue_move_vector: { x: 0, z: 0 },
    camera_orientation: { x: 0, y: 0, z: 1 },
    raw_move_vector: { x: 0, z: 0 }
  }
})
const p = des.parsePacketBuffer(buf).data.params
const f = p.input_data
console.log('roundtrip start_using', f.start_using_item)
console.log('roundtrip _value', f._value)
console.log('roundtrip has bit', Boolean(BigInt(f._value) & (1n << BigInt(i))))
