'use strict'
const path = require('path')
process.chdir(path.join(__dirname, '..'))
const { createSerializer, createDeserializer } = require('bedrock-protocol/src/transforms/serializer')
const {
  normalizeItemNew,
  toTransactionHeldItem,
  toReleaseHeldItem,
  sanitizePacketParams
} = require('../core/packet-compat')

const version = '1.26.30'
const ser = createSerializer(version)
const des = createDeserializer(version)

const item = {
  network_id: 314,
  count: 29,
  metadata: 0,
  has_stack_id: false,
  block_runtime_id: 0,
  extra: { has_nbt: 0, can_place_on: [], can_destroy: [] }
}

function roundtrip (name, params) {
  try {
    const buf = ser.createPacketBuffer({ name, params: sanitizePacketParams(params) })
    console.log('ENCODE', name, 'len', buf.length, 'head', buf.slice(0, Math.min(48, buf.length)).toString('hex'))
    const parsed = des.parsePacketBuffer(buf)
    console.log('DECODE', parsed.data.name, JSON.stringify(parsed.data.params, (k, v) =>
      typeof v === 'bigint' ? v.toString() : Buffer.isBuffer(v) ? ({ type: 'Buffer', n: v.length }) : v
    ).slice(0, 600))
  } catch (e) {
    console.log('FAIL', name, e.message)
    if (e.stack) console.log(e.stack.split('\n').slice(0, 4).join('\n'))
  }
  console.log('---')
}

roundtrip('mob_equipment', {
  runtime_entity_id: 1073814962,
  item: normalizeItemNew(item),
  slot: 3,
  selected_slot: 3,
  window_id: 'inventory'
})

// A) our current item_use
roundtrip('inventory_transaction', {
  transaction: {
    legacy: { legacy_request_id: 0 },
    transaction_type: 'item_use',
    actions: [],
    transaction_data: {
      action_type: 'click_air',
      trigger_type: 'unknown',
      block_position: { x: 0, y: 0, z: 0 },
      face: 255,
      hotbar_slot: 3,
      held_item: toTransactionHeldItem(item),
      player_pos: { x: 634.7, y: 13.6, z: 516.5 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

// B) without actions (option absent)
roundtrip('inventory_transaction', {
  transaction: {
    legacy: { legacy_request_id: 0 },
    transaction_type: 'item_use',
    transaction_data: {
      action_type: 'click_air',
      trigger_type: 'unknown',
      block_position: { x: 0, y: 0, z: 0 },
      face: 255,
      hotbar_slot: 3,
      held_item: toTransactionHeldItem(item),
      player_pos: { x: 634.7, y: 13.6, z: 516.5 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

// C) held item without extra - bare like broken decode?
roundtrip('inventory_transaction', {
  transaction: {
    legacy: { legacy_request_id: 0 },
    transaction_type: 'item_use',
    transaction_data: {
      action_type: 'click_air',
      trigger_type: 'unknown',
      block_position: { x: 0, y: 0, z: 0 },
      face: 255,
      hotbar_slot: 3,
      held_item: {
        network_id: 314,
        count: 29,
        metadata: 0,
        has_stack_id: 0,
        block_runtime_id: 0,
        extra: { has_nbt: 'false', can_place_on: [], can_destroy: [] }
      },
      player_pos: { x: 634.7, y: 13.6, z: 516.5 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

// D) release
roundtrip('inventory_transaction', {
  transaction: {
    legacy: { legacy_request_id: 0 },
    transaction_type: 'item_release',
    transaction_data: {
      action_type: 'release',
      hotbar_slot: 3,
      held_item: toReleaseHeldItem(item),
      head_pos: { x: 634.7, y: 13.6, z: 516.5 }
    }
  }
})

// E) auth start_using
roundtrip('player_auth_input', {
  pitch: 30,
  yaw: 90,
  position: { x: 634.7, y: 13.6, z: 516.5 },
  move_vector: { x: 0, z: 0 },
  head_yaw: 90,
  input_data: {
    start_using_item: true,
    vertical_collision: true,
    block_breaking_delay_enabled: true
  },
  input_mode: 'mouse',
  play_mode: 'normal',
  interaction_model: 'touch',
  interact_rotation: { x: 0, z: 0 },
  tick: 12345,
  delta: { x: 0, y: 0, z: 0 },
  analogue_move_vector: { x: 0, z: 0 },
  camera_orientation: { x: 0, y: 0, z: 1 },
  raw_move_vector: { x: 0, z: 0 }
})

// F) player_action
roundtrip('player_action', {
  runtime_entity_id: 1073814962,
  action: 'start_using_item',
  position: { x: 0, y: 0, z: 0 },
  result_position: { x: 0, y: 0, z: 0 },
  face: 255
})
