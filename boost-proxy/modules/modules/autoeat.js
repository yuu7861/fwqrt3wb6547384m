'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const FOOD_NAMES = new Set([
  'apple', 'golden_apple', 'enchanted_golden_apple',
  'bread', 'cooked_porkchop', 'cooked_beef', 'cooked_chicken',
  'cooked_mutton', 'cooked_rabbit', 'cooked_cod', 'cooked_salmon',
  'carrot', 'golden_carrot', 'baked_potato', 'potato',
  'melon_slice', 'pumpkin_pie', 'cookie', 'mushroom_stew',
  'rabbit_stew', 'suspicious_stew', 'beetroot', 'beetroot_soup',
  'sweet_berries', 'glow_berries', 'honey_bottle', 'chorus_fruit',
  'dried_kelp', 'tropical_fish', 'pufferfish', 'salmon', 'cod',
  'beef', 'porkchop', 'chicken', 'mutton', 'rabbit',
  'spider_eye', 'rotten_flesh', 'poisonous_potato'
])

const EMPTY_ITEM = { network_id: 0, count: 0, metadata: 0, has_stack_id: 0, block_runtime_id: 0, extra: { has_nbt: 0, can_place_on: [], can_destroy: [] } }

module.exports = {
  name: 'AutoEat',
  description: 'Auto-Eat when hunger drops',

  onPlayer (player, relay) {
    if (player._eatActive === undefined) player._eatActive = false
    player._eatThreshold = 18
    player._eatHunger = 20
    player._eatHotbar = new Array(9).fill(null)
    player._eatSelectedSlot = 0
    player._eatFoodSlot = -1
    player._eatEating = false
    player._eatStartTime = 0
    player._eatReturnSlot = 0
    player._eatDebugMode = false
    player._eatNetworkIdToName = new Map()
    player._eatLastPos = null
    player._myRuntimeId = null

    const scanHotbar = () => {
      let newFood = -1
      for (let i = 0; i < 9; i++) {
        const item = player._eatHotbar[i]
        if (!item || !item.network_id) continue
        const n = player._eatNetworkIdToName.get(item.network_id)?.replace('minecraft:', '')
        if (!n) continue
        if (newFood < 0 && FOOD_NAMES.has(n)) newFood = i
      }
      if (newFood >= 0) player._eatFoodSlot = newFood
    }

    const sendMobEquipment = (slot) => {
      if (!player._myRuntimeId || !player.upstream) return
      const item = player._eatHotbar[slot] ?? EMPTY_ITEM
      try {
        player.upstream.write('mob_equipment', {
          runtime_entity_id: player._myRuntimeId,
          item: { ...item },
          slot: slot,
          selected_slot: slot,
          window_id: 'inventory'
        })
      } catch (e) {}
    }

    const sendMobEquipmentClient = (slot) => {
      if (!player._myRuntimeId) return
      const item = player._eatHotbar[slot] ?? EMPTY_ITEM
      try {
        player.queue('mob_equipment', {
          runtime_entity_id: player._myRuntimeId,
          item: { ...item },
          slot: slot,
          selected_slot: slot,
          window_id: 'inventory'
        })
      } catch (e) {}
    }

    const sendEatTransaction = () => {
      if (!player.upstream) return
      const foodItem = player._eatHotbar[player._eatFoodSlot] ?? EMPTY_ITEM
      const pos = player._eatLastPos ?? { x: 0, y: 0, z: 0 }
      try {
        player.upstream.write('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_use',
            actions: [],
            transaction_data: {
              action_type: 'click_air',
              trigger_type: 'unknown',
              block_position: { x: 0, y: 0, z: 0 },
              face: 255,
              hotbar_slot: player._eatFoodSlot,
              held_item: { ...foodItem },
              player_pos: { ...pos },
              click_pos: { x: 0, y: 0, z: 0 },
              block_runtime_id: 0,
              client_prediction: 'failure'
            }
          }
        })
      } catch (e) {}
    }

    const startEating = () => {
      if (player._eatEating || player._eatFoodSlot < 0) return
      player._eatReturnSlot = player._eatSelectedSlot
      player._eatEating = true
      player._eatStartTime = Date.now()
      sendMobEquipment(player._eatFoodSlot)
      sendMobEquipmentClient(player._eatFoodSlot)
      sendEatTransaction()
    }

    const stopEating = () => {
      if (!player._eatEating) return
      player._eatEating = false
      sendMobEquipment(player._eatReturnSlot)
      sendMobEquipmentClient(player._eatReturnSlot)
    }

    player.on('serverbound', (meta) => {
      if (meta.name === 'mob_equipment') {
        const wid = meta.params?.window_id
        if (wid === 'inventory' || wid === 0) {
          const slot = meta.params?.selected_slot ?? meta.params?.slot
          if (typeof slot === 'number' && slot >= 0 && slot < 9) {
            player._eatSelectedSlot = slot
            const item = meta.params?.item
            player._eatHotbar[slot] = (item?.network_id) ? { ...item } : null
            if (item?.network_id) {
              const n = player._eatNetworkIdToName.get(item.network_id)?.replace('minecraft:', '')
              if (n && FOOD_NAMES.has(n) && player._eatFoodSlot < 0) {
                player._eatFoodSlot = slot
              }
            }
          }
        }
        return
      }

      if (meta.name !== 'player_auth_input') return
      const p = meta.params
      if (!p) return

      if (p.selected_item_slot !== undefined) player._eatSelectedSlot = p.selected_item_slot
      if (p.position) player._eatLastPos = { x: p.position.x, y: p.position.y, z: p.position.z }

      if (!player._eatActive || !player._eatEating) return

      if (Date.now() - player._eatStartTime > 3000) {
        stopEating()
        return
      }

      p.selected_item_slot = player._eatFoodSlot
      sendEatTransaction()
    })

    player.on('clientbound', (meta, des) => {
      if (meta.name === 'start_game') {
        player._myRuntimeId = meta.params?.runtime_entity_id
      }

      if (meta.name === 'item_registry' || meta.name === 'start_game') {
        const p = meta.params ?? {}
        const items = p.itemstates ?? p.item_id_list ?? p.items ?? []
        if (items.length > 0) {
          player._eatNetworkIdToName.clear()
          for (const item of items) {
            const id = item.runtime_id ?? item.id ?? item.network_id
            const name = item.name ?? item.identifier
            if (id !== undefined && name) player._eatNetworkIdToName.set(id, name)
          }
          player._eatFoodSlot = -1
          scanHotbar()
        }
        return
      }

      if (meta.name === 'inventory_content') {
        const wid = meta.params?.window_id
        const contents = meta.params?.contents ?? meta.params?.items ?? []
        if (wid === 'inventory' || wid === 0) {
          for (let i = 0; i < 9 && i < contents.length; i++) {
            const item = contents[i]
            player._eatHotbar[i] = (item?.network_id) ? { ...item } : null
          }
          player._eatFoodSlot = -1
          scanHotbar()
        }
        return
      }

      if (meta.name === 'inventory_slot') {
        const wid = meta.params?.window_id
        const slot = meta.params?.slot ?? meta.params?.inventory_slot
        if ((wid === 'inventory' || wid === 0) && slot >= 0 && slot < 9) {
          const item = meta.params?.item
          player._eatHotbar[slot] = (item?.network_id) ? { ...item } : null
          if (slot === player._eatFoodSlot || player._eatFoodSlot < 0) {
            player._eatFoodSlot = -1
            scanHotbar()
          }
        }
        return
      }

      if (meta.name === 'update_attributes') {
        if (!player._myRuntimeId) return
        const rid = meta.params?.runtime_entity_id
        if (!rid || rid.toString().replace(/n$/, '') !== player._myRuntimeId.toString().replace(/n$/, '')) return

        for (const attr of (meta.params?.attributes ?? [])) {
          if (attr.name === 'minecraft:player.hunger' || attr.name === 'minecraft:hunger') {
            const hp = attr.current_value ?? attr.current ?? attr.value
            if (typeof hp !== 'number') break

            const prev = player._eatHunger
            player._eatHunger = hp

            if (player._eatEating && hp > prev) {
              stopEating()
              break
            }

            if (player._eatActive && !player._eatEating && hp <= player._eatThreshold) {
              if (player._eatFoodSlot < 0) scanHotbar()
              if (player._eatFoodSlot >= 0) startEating()
            }
            break
          }
        }
      }
    })

    player._eatTrigger = () => {
      if (!player._eatActive || player._eatEating || player._eatHunger > player._eatThreshold) return
      if (player._eatFoodSlot < 0) scanHotbar()
      if (player._eatFoodSlot >= 0) startEating()
    }
  },

  onEnable (relay) {
    registerCommand('eat', 'Automatically eats when your hunger drops.', (player, args) => {
      const sub = (args[0] ?? '').toLowerCase()

      if (sub === 'debug') {
        player._eatDebugMode = !player._eatDebugMode
        sendMsg(player, `§9[AutoEat] §7debug = §e${player._eatDebugMode}`)
        return
      }

      if (sub === 'threshold') {
        const v = parseInt(args[1])
        if (isNaN(v) || v < 1 || v > 20) { sendMsg(player, '§9[AutoEat] §cUsage: §e,eat threshold <1-20>'); return }
        player._eatThreshold = v
        sendMsg(player, `§9[AutoEat] §7threshold = §e${v}/20`)
        return
      }

      if (sub === 'here') {
        if (player._eatEating) player._eatEating = false
        const s = player._eatSelectedSlot
        player._eatFoodSlot = s
        sendMsg(player, `§9[AutoEat] §afood=§eSlot ${s}`)
        return
      }

      if (sub === 'food') {
        const v = parseInt(args[1])
        if (isNaN(v) || v < 0 || v > 8) { sendMsg(player, '§9[AutoEat] §cUsage: §e,eat food <0-8>'); return }
        player._eatFoodSlot = v
        const item = player._eatHotbar[v]
        const n = item && item.network_id ? (player._eatNetworkIdToName.get(item.network_id)?.replace('minecraft:', '') || `id${item.network_id}`) : 'slot set'
        sendMsg(player, `§9[AutoEat] §7food slot = §e${v} §7(${n})`)
        return
      }

      if (sub === 'status') {
        const lines = player._eatHotbar.map((item, i) => {
          if (!item || !item.network_id) return `§7${i}:§8empty`
          const n = player._eatNetworkIdToName.get(item.network_id)?.replace('minecraft:', '') || `id${item.network_id}`
          const tag = i === player._eatFoodSlot ? '§a[F]' : ''
          return `§7${i}:§f${n}${tag}`
        })
        sendMsg(player, [
          `§9[AutoEat] §7Active: ${player._eatActive ? '§aON' : '§cOFF'}`,
          `§7Hunger: §e${player._eatHunger}/20 §7(threshold ≤ §e${player._eatThreshold}§7)`,
          `§7Slots: food=§e${player._eatFoodSlot >= 0 ? player._eatFoodSlot : '?'} §7sel=§e${player._eatSelectedSlot}`,
          `§7Hotbar: ${lines.join(' ')}`
        ].join('\n'))
        return
      }

      player._eatActive = !player._eatActive
      if (!player._eatActive && player._eatEating) player._eatEating = false
      sendMsg(player, `§9[AutoEat] ${player._eatActive ? 'is now enabled' : '§cOFF'} §7(hunger threshold ≤ §e${player._eatThreshold}/20§7)`)
    }, {
      action: {
        type: 'enum',
        enumName: 'EatAction',
        values: ['threshold', 'here', 'food', 'status', 'debug'],
        optional: true
      },
      value: {
        type: 'string',
        optional: true
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }