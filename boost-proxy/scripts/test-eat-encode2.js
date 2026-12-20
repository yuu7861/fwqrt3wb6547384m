'use strict'
/**
 * Encode inventory_transaction the way bedrock-protocol client does,
 * using an offline Client serializer from the same version.
 */
const path = require('path')
process.chdir(path.join(__dirname, '..'))

const { createClient } = require('bedrock-protocol')
const {
  normalizeItemNew,
  toTransactionHeldItem,
  toReleaseHeldItem,
  sanitizePacketParams
} = require('../core/packet-compat')

// Use serializer from a mock - actually createClient needs network.
// Use protodef Compiler from minecraft-data via bedrock-protocol internals.
const mcData = require('minecraft-data')('bedrock_1.26.30')
const { ProtoDef, Serializer } = require('protodef')
const proto = new ProtoDef(false)
proto.addTypes(mcData.protocol.types)
// sizeOf needs full packet map - use bedrock-protocol's createSerializer if exported

let createSerializer
try {
  createSerializer = require('bedrock-protocol/src/transforms/serializer').createSerializer
} catch (e) {
  try {
    ;({ createSerializer } = require('bedrock-protocol/src/transforms/serializer.js'))
  } catch (e2) {
    console.log('no createSerializer', e.message, e2.message)
  }
}

const item = {
  network_id: 314,
  count: 29,
  metadata: 0,
  has_stack_id: false,
  block_runtime_id: 0,
  extra: { has_nbt: 0, can_place_on: [], can_destroy: [] }
}

function trySer (name, params) {
  if (!createSerializer) {
    console.log('skip', name)
    return
  }
  try {
    const ser = createSerializer(mcData.version.minecraftVersion || '1.26.30')
    const buf = ser.createPacketBuffer(name, sanitizePacketParams(params))
    console.log('OK', name, buf.length, buf.slice(0, 40).toString('hex'))
  } catch (e) {
    console.log('FAIL', name, e.message)
  }
}

console.log('mc version', mcData?.version)
console.log('createSerializer', typeof createSerializer)

trySer('mob_equipment', {
  runtime_entity_id: 1073814962,
  item: normalizeItemNew(item),
  slot: 3,
  selected_slot: 3,
  window_id: 'inventory'
})

trySer('inventory_transaction', {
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

// try Item with has_nbt false string
const held = {
  network_id: 314,
  count: 29,
  metadata: 0,
  has_stack_id: 0,
  block_runtime_id: 0,
  extra: { has_nbt: 'false', can_place_on: [], can_destroy: [] }
}
trySer('inventory_transaction', {
  transaction: {
    legacy: { legacy_request_id: 0 },
    transaction_type: 'item_use',
    actions: [],
    transaction_data: {
      action_type: 'click_air',
      trigger_type: 'player_input',
      block_position: { x: 0, y: 0, z: 0 },
      face: 255,
      hotbar_slot: 3,
      held_item: held,
      player_pos: { x: 634.7, y: 13.6, z: 516.5 },
      click_pos: { x: 0, y: 0, z: 0 },
      block_runtime_id: 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
})

trySer('player_action', {
  runtime_entity_id: 1073814962,
  action: 'start_using_item',
  position: { x: 0, y: 0, z: 0 },
  result_position: { x: 0, y: 0, z: 0 },
  face: 255
})

trySer('player_auth_input', {
  pitch: 0,
  yaw: 0,
  position: { x: 634.7, y: 13.6, z: 516.5 },
  move_vector: { x: 0, z: 0 },
  head_yaw: 0,
  input_data: { start_using_item: true, vertical_collision: true, block_breaking_delay_enabled: true },
  input_mode: 'mouse',
  play_mode: 'normal',
  interaction_model: 'touch',
  interact_rotation: { x: 0, z: 0 },
  tick: 100,
  delta: { x: 0, y: 0, z: 0 },
  analogue_move_vector: { x: 0, z: 0 },
  camera_orientation: { x: 0, y: 0, z: 1 },
  raw_move_vector: { x: 0, z: 0 }
})
