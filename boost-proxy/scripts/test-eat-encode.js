'use strict'
/**
 * Offline encode test for AutoEat packets on the VPS protocol.
 * Run: node scripts/test-eat-encode.js
 */
const path = require('path')
const ROOT = path.join(__dirname, '..')
process.chdir(ROOT)

const { createSerializer, createDeserializer } = require('bedrock-protocol')
// resolve version from package
let version = '1.26.30'
try {
  const cfg = require('../config.json')
  // ignore
} catch (_) {}

const { normalizeItemNew, toTransactionHeldItem, toReleaseHeldItem, sanitizePacketParams } = require('../core/packet-compat')

const item = {
  network_id: 314,
  count: 29,
  metadata: 0,
  has_stack_id: false,
  block_runtime_id: 0,
  extra: { has_nbt: 0, can_place_on: [], can_destroy: [] }
}

function tryEncode (name, params) {
  try {
    const ser = createSerializer(version)
    const pkt = sanitizePacketParams(params)
    const buf = ser.createPacketBuffer(name, pkt)
    console.log('OK', name, 'bytes=', buf.length)
    return true
  } catch (e) {
    console.log('FAIL', name, e.message)
    return false
  }
}

console.log('version', version)
console.log('equip item', JSON.stringify(normalizeItemNew(item)))
console.log('use item', JSON.stringify(toTransactionHeldItem(item)))
console.log('release item', toReleaseHeldItem(item))

tryEncode('player_hotbar', {
  selected_hotbar_slot: 3,
  window_id: 'inventory',
  select_hotbar_slot: true
})

tryEncode('mob_equipment', {
  runtime_entity_id: 1073814962,
  item: normalizeItemNew(item),
  slot: 3,
  selected_slot: 3,
  window_id: 'inventory'
})

tryEncode('inventory_transaction', {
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
      player_pos: { x: 100, y: 64, z: 100 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

// try without actions field
tryEncode('inventory_transaction', {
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
      player_pos: { x: 100, y: 64, z: 100 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

// try Item-like with has_nbt false string
const held2 = {
  network_id: 314,
  count: 29,
  metadata: 0,
  has_stack_id: 0,
  block_runtime_id: 0,
  extra: { has_nbt: 'false', can_place_on: [], can_destroy: [] }
}
tryEncode('inventory_transaction', {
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
      held_item: held2,
      player_pos: { x: 100, y: 64, z: 100 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

tryEncode('inventory_transaction', {
  transaction: {
    legacy: { legacy_request_id: 0 },
    transaction_type: 'item_release',
    actions: [],
    transaction_data: {
      action_type: 'release',
      hotbar_slot: 3,
      held_item: toReleaseHeldItem(item),
      head_pos: { x: 100, y: 64, z: 100 }
    }
  }
})

// player_auth with start_using_item
tryEncode('player_auth_input', {
  pitch: 0,
  yaw: 0,
  position: { x: 100, y: 64, z: 100 },
  move_vector: { x: 0, z: 0 },
  head_yaw: 0,
  input_data: { start_using_item: true },
  input_mode: 'mouse',
  play_mode: 'normal',
  interaction_model: 'touch',
  interact_rotation: { x: 0, z: 0 },
  tick: 1000,
  delta: { x: 0, y: 0, z: 0 },
  analogue_move_vector: { x: 0, z: 0 },
  camera_orientation: { x: 0, y: 0, z: 1 },
  raw_move_vector: { x: 0, z: 0 }
})

// player_action start_using_item
tryEncode('player_action', {
  runtime_entity_id: 1073814962,
  action: 'start_using_item',
  position: { x: 0, y: 0, z: 0 },
  result_position: { x: 0, y: 0, z: 0 },
  face: 255
})
