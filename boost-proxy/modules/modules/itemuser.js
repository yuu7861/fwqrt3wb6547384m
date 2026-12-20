'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const logDir = path.join(__dirname, 'captures')
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true })
}

const logPath = path.join(logDir, 'debug.txt')
const capturePath = path.join(logDir, 'server_responses.json')

function logToFile (message, err = null) {
  const timestamp = new Date().toISOString()
  let logStr = `[${timestamp}] ITEM USER: ${message}\n`
  if (err) {
    logStr += `[${timestamp}] ITEM USER ERROR: ${err.message}\n${err.stack}\n`
  }
  fs.appendFileSync(logPath, logStr, 'utf8')
}

module.exports = {
  name: 'ItemUser',
  description: 'Command to use the currently held item and trigger server forms',

  onPlayer (player, relay) {
    try {
      if (player._itemUserPos === undefined) player._itemUserPos = { x: 0, y: 0, z: 0 }
      if (player._itemUserRot === undefined) player._itemUserRot = { x: 0, y: 0, z: 0 }
      if (player._itemUserTick === undefined) player._itemUserTick = BigInt(0)
      player._itemUserRid = null
      player._inventoryItems = []
      player._serverLog = []

      player.on('clientbound', (data) => {
        try {
          if (data.name === 'start_game' && data.params) {
            player._itemUserRid = data.params.runtime_entity_id
          }
          if (data.name === 'inventory_content' && data.params?.container_id === 0) {
            player._inventoryItems = data.params.input || []
          }
          if (data.name === 'inventory_slot' && data.params?.container_id === 0) {
            if (!player._inventoryItems) player._inventoryItems = []
            player._inventoryItems[data.params.slot] = data.params.item
          }

          if (data.name === 'player_auth_input_acknowledgement' || data.name === 'form_request' || data.name === 'server_to_client_handshake' || data.name === 'container_close' || data.name === 'inventory_transaction') {
            player._serverLog.push({
              timestamp: new Date().toISOString(),
              packet: data.name,
              params: JSON.parse(JSON.stringify(data.params, (k, v) => typeof v === 'bigint' ? v.toString() : v))
            })
            fs.writeFileSync(capturePath, JSON.stringify(player._serverLog, null, 2), 'utf8')
          }
        } catch (e) {
          logToFile('Error reading clientbound packets', e)
        }
      })

      player.on('serverbound', (data) => {
        try {
          if (data.name === 'player_auth_input') {
            if (data.params?.position) player._itemUserPos = data.params.position
            if (data.params?.rotation) player._itemUserRot = data.params.rotation
            if (data.params?.tick !== undefined) player._itemUserTick = BigInt(data.params.tick)
          }
        } catch (e) {
          logToFile('Error tracking player data', e)
        }
      })
    } catch (e) {
      logToFile('Error initializing player components', e)
    }
  },

  onEnable (relay) {
    try {
      registerCommand('use', 'Use the item in specified hotbar slot to trigger menus', (player, args) => {
        try {
          const slotInput = parseInt(args[0])
          const slot = isNaN(slotInput) ? 0 : slotInput

          const pos = player._itemUserPos || { x: 0, y: 0, z: 0 }
          const rot = player._itemUserRot || { x: 0, y: 0, z: 0 }
          const currentTick = player._itemUserTick > BigInt(0) ? player._itemUserTick + BigInt(1) : BigInt(100)

          const targetItem = player._inventoryItems?.[slot] || { 
            network_id: 0, 
            count: 0, 
            metadata: 0, 
            block_runtime_id: 0, 
            extra: { has_nbt: false } 
          }

          player.upstream.queue('container_close', {
            window_id: 124,
            server: false
          })
          player.upstream.queue('container_close', {
            window_id: 0,
            server: false
          })

          const transPayload = {
            legacy: {
              legacy_request_id: 0
            },
            transaction_type: 'item_use',
            actions: [],
            transaction_data: {
              action_type: 'click_air',
              trigger_type: 'unknown',
              block_position: { x: 0, y: 0, z: 0 },
              face: 255,
              hotbar_slot: slot,
              held_item: targetItem,
              player_pos: { x: pos.x, y: pos.y, z: pos.z },
              click_pos: { x: 0, y: 0, z: 0 },
              block_runtime_id: 0,
              client_prediction: 'failure',
              client_cooldown_state: 'off'
            }
          }

          player.upstream.queue('inventory_transaction', transPayload)

          player.upstream.queue('player_auth_input', {
            pitch: rot.x,
            yaw: rot.y,
            position: { x: pos.x, y: pos.y, z: pos.z },
            move_vector: { x: 0, y: 0 },
            head_yaw: rot.y,
            input_data: {
              ascend: false, descend: false, north_jump: false, jump_down: false, sprint_down: false,
              change_height: false, jumping: false, auto_jumping_in_water: false, sneaking: false,
              sneak_down: false, up: false, down: false, left: false, right: false, up_left: false,
              up_right: false, want_up: false, want_down: false, want_down_slow: false,
              background_down: false, sneak_toggle_down: false, ace_down: false, is_stroke_input: false,
              paddle_left: false, paddle_right: false, hand_interaction: false, item_interact: true,
              item_use: true, start_using_item: true, using_item: false, continue_using_item: false,
              horizontal_collision: false, vertical_collision: false, down_left: false, down_right: false,
              is_rendering: false
            },
            input_mode: 'mouse',
            play_mode: 'normal',
            interaction_model: 'touch',
            interact_rotation: { x: rot.y, y: rot.x },
            tick: currentTick,
            delta: { x: 0, y: 0, z: 0 },
            item_use_transaction: transPayload,
            item_stack_request: null,
            block_action: null,
            predicted_vehicle: null,
            analogue_move_vector: { x: 0, y: 0 },
            camera_orientation: { x: 0, y: 0, z: 0 },
            raw_move_vector: { x: 0, y: 0 }
          })

          player.queue('animate', {
            action_id: 1,
            runtime_entity_id: BigInt(player._itemUserRid || 1),
            rowing_time: 0
          })

          sendMsg(player, theme.line('ItemUser', `§7Interacted with item in slot ${slot}.`))
        } catch (e) {
          logToFile('Error while sending inventory transaction', e)
        }
      })
    } catch (e) {
      logToFile('Error registering command handler', e)
    }
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }