'use strict'

const InvUtil = require('../../utils/invutil')
const { normalizeItemNew, toAttackHeldItem } = require('./packet-compat')

const ARMOR_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots']
const ARMOR_SLOT_INDEX = { helmet: 0, chestplate: 1, leggings: 2, boots: 3 }

const TOOL_ORDER = ['netherite', 'diamond', 'iron', 'golden', 'stone', 'wooden']
const ARMOR_ORDER = ['netherite', 'diamond', 'iron', 'chainmail', 'golden', 'leather']

const FOOD_NAMES = new Set([
  'apple', 'golden_apple', 'enchanted_golden_apple', 'bread', 'cooked_porkchop',
  'cooked_beef', 'cooked_chicken', 'cooked_mutton', 'cooked_rabbit', 'cooked_cod',
  'cooked_salmon', 'carrot', 'golden_carrot', 'baked_potato', 'potato', 'melon_slice',
  'pumpkin_pie', 'cookie', 'mushroom_stew', 'rabbit_stew', 'suspicious_stew', 'beetroot',
  'beetroot_soup', 'sweet_berries', 'glow_berries', 'honey_bottle', 'chorus_fruit',
  'dried_kelp', 'beef', 'porkchop', 'chicken', 'mutton', 'rabbit', 'salmon', 'cod'
])

function stripName (name) {
  return String(name || '').replace(/^minecraft:/, '').toLowerCase()
}

function itemName (player, item) {
  if (!item?.network_id) return ''
  const direct = stripName(item.name || item.string_id || item.item_name || '')
  if (direct.includes('pickaxe') || direct.includes('_axe') || direct.includes('_shovel') ||
      direct.includes('_sword') || direct.includes('_hoe')) return direct
  const map = player._gearIdToName
  if (map && map.has(item.network_id)) return stripName(map.get(item.network_id))
  return direct
}

function syncHotbarToGear (player) {
  ensureInventory(player)
  const hb = InvUtil.getHotbar(player)
  for (let i = 0; i < 9 && i < hb.length; i++) {
    if (hb[i]?.network_id) player._gearInventory[i] = hb[i]
  }
}

function findPickaxeHotbarSlot (player) {
  syncHotbarToGear(player)
  let slot = findBestToolSlot(player, 'pickaxe', true)
  if (slot >= 0) return slot
  const hb = InvUtil.getHotbar(player)
  for (let i = 0; i < 9 && i < hb.length; i++) {
    const it = hb[i]
    if (!it?.network_id || it.count <= 0) continue
    const name = itemName(player, it)
    if (name.includes('pickaxe')) return i
  }
  return -1
}

function tierScore (name, order) {
  const n = stripName(name)
  for (let i = 0; i < order.length; i++) {
    if (n.includes(order[i])) return order.length - i
  }
  return 0
}

function isAir (item) {
  return !item || !item.network_id || item.count <= 0
}

function itemDamage (item) {
  if (!item || !item.network_id) return 0
  try {
    const nbt = item.extra?.nbt?.value || item.extra?.nbt
    const dmg = nbt?.Damage?.value ?? nbt?.Damage
    if (typeof dmg === 'number') return dmg
  } catch (_) {}
  return item.metadata || 0
}

function maxDamage (name) {
  const n = stripName(name)
  if (n.includes('netherite')) return 407
  if (n.includes('diamond')) return 1561
  if (n.includes('iron')) return 250
  if (n.includes('chainmail') || n.includes('chain')) return 240
  if (n.includes('golden') || n.includes('gold')) return 77
  if (n.includes('leather')) return 55
  if (n.includes('_pickaxe') || n.includes('_axe') || n.includes('_shovel') || n.includes('_hoe')) {
    if (n.includes('stone')) return 131
    if (n.includes('wooden')) return 59
  }
  return 250
}

function remainingDurability (player, item) {
  const name = itemName(player, item)
  const max = maxDamage(name)
  const dmg = itemDamage(item)
  if (!max) return 1
  return Math.max(0, (max - dmg) / max)
}

function armorPieceType (name) {
  const n = stripName(name)
  if (n.includes('elytra')) return 'chestplate'
  if (n.includes('helmet') || n.includes('skull') || n.includes('head')) return 'helmet'
  if (n.includes('chestplate') || n.includes('tunic')) return 'chestplate'
  if (n.includes('leggings') || n.includes('pants')) return 'leggings'
  if (n.includes('boots')) return 'boots'
  return null
}

function toolKind (name) {
  const n = stripName(name)
  if (n.includes('_pickaxe')) return 'pickaxe'
  if (n.includes('_shovel') || n.includes('_spade')) return 'shovel'
  if (n.includes('_axe')) return 'axe'
  if (n.includes('shears')) return 'shears'
  if (n.includes('_sword') || n.includes('_mace')) return 'sword'
  return null
}

function scoreTool (player, item) {
  const name = itemName(player, item)
  const kind = toolKind(name)
  if (!kind) return -1
  const tier = tierScore(name, TOOL_ORDER)
  const dur = remainingDurability(player, item)
  if (dur <= 0.02) return -1
  return tier * 10 + dur
}

function scoreArmor (player, item) {
  const name = itemName(player, item)
  const slot = armorPieceType(name)
  if (!slot) return -1
  const tier = tierScore(name, ARMOR_ORDER)
  const dur = remainingDurability(player, item)
  if (dur <= 0.02) return -1
  return { slot, score: tier * 10 + dur }
}

function ingestRegistry (player, itemstates) {
  if (!player._gearIdToName) player._gearIdToName = new Map()
  if (!Array.isArray(itemstates)) return
  for (const it of itemstates) {
    const id = it.runtime_id ?? it.id ?? it.network_id
    const name = it.name || it.name_string
    if (typeof id === 'number' && name) player._gearIdToName.set(id, name)
  }
}

function ensureInventory (player) {
  if (!Array.isArray(player._gearInventory)) player._gearInventory = new Array(36).fill(null)
  if (!player._gearArmor) {
    player._gearArmor = { helmet: null, chestplate: null, leggings: null, boots: null }
  }
}

function setInvSlot (player, slot, item) {
  ensureInventory(player)
  if (slot >= 0 && slot < 36) {
    player._gearInventory[slot] = (item && item.network_id) ? item : null
  }
}

function bindGearInventory (player) {
  if (player._gearBound) return
  player._gearBound = true
  player._gearIdToName = player._gearIdToName || new Map()
  player._gearReqId = 0
  player._gearLastArmorEquip = 0
  ensureInventory(player)
  InvUtil.setup(player)

  player.on('clientbound', (data) => {
    if (!data?.params) return
    const p = data.params

    if (data.name === 'item_registry' && Array.isArray(p.itemstates)) {
      ingestRegistry(player, p.itemstates)
    }

    if (data.name === 'inventory_content' &&
        (p.window_id === 0 || p.window_id === 'inventory')) {
      const contents = p.input || p.items || p.contents
      if (Array.isArray(contents)) {
        ensureInventory(player)
        for (let i = 0; i < 36 && i < contents.length; i++) {
          player._gearInventory[i] = contents[i]?.network_id ? contents[i] : null
        }
      }
    }

    if (data.name === 'inventory_slot' &&
        (p.window_id === 0 || p.window_id === 'inventory') &&
        typeof p.slot === 'number') {
      setInvSlot(player, p.slot, p.item)
    }

    if (data.name === 'mob_armor_equipment') {
      const rid = player._runtimeId || InvUtil.setup(player).rid
      if (rid != null && String(p.runtime_entity_id) === String(rid)) {
        ensureInventory(player)
        for (const key of ARMOR_SLOTS) {
          const it = p[key]
          player._gearArmor[key] = (it && it.network_id) ? it : null
        }
      }
    }

    if (data.name === 'player_armor_damage') {
      player._gearArmorDamaged = true
    }
  })
}

function allItems (player) {
  ensureInventory(player)
  const out = []
  for (let i = 0; i < 36; i++) {
    const it = player._gearInventory[i]
    if (!isAir(it)) out.push({ slot: i, item: it })
  }
  return out
}

function blockNameFromRid (player, rid) {
  if (rid == null) return ''
  const r = typeof rid === 'bigint' ? Number(rid) : rid
  if (typeof r !== 'number' || isNaN(r)) return ''
  const map = player._blockPaletteMap
  if (map?.has(r)) return stripName(map.get(r))
  const pal = player._blockPalette
  if (Array.isArray(pal) && r >= 0 && r < pal.length && pal[r]) return stripName(pal[r])
  return ''
}

function preferredToolForBlock (player, blockRid) {
  const n = blockNameFromRid(player, blockRid)
  if (!n || n === 'air') return 'pickaxe'
  if (/dirt|grass_block|grass|sand|gravel|snow|clay|mud|soul|mycelium|podzol|farmland|dirt_path|concrete_powder/.test(n)) {
    return 'shovel'
  }
  if (/(^|_)(log|wood|stem|hyphae|planks|bamboo_block|bamboo$)/.test(n) && !n.includes('nether_brick')) {
    return 'axe'
  }
  if (/wool|leaves|vine|glow_lichen|cobweb/.test(n)) return 'shears'
  if (/hay_block|wart_block|moss_block|sponge|sculk/.test(n)) return 'hoe'
  return 'pickaxe'
}

function findBestToolSlot (player, prefer = 'pickaxe', hotbarOnly = false) {
  let bestSlot = -1
  let bestScore = -1
  for (const { slot, item } of allItems(player)) {
    if (hotbarOnly && slot > 8) continue
    const name = itemName(player, item)
    const kind = toolKind(name)
    if (!kind) continue
    if (prefer && kind !== prefer && prefer !== 'any') continue
    const s = scoreTool(player, item)
    if (s > bestScore) {
      bestScore = s
      bestSlot = slot
    }
  }
  if (bestSlot >= 0) return bestSlot
  if (prefer !== 'any') return findBestToolSlot(player, 'any', hotbarOnly)
  return -1
}

function stripBreakTransactions (params) {
  if (!params) return
  const flags = params.input_data
  if (flags && typeof flags === 'object') {
    flags.item_interact = false
    flags.item_use = false
    flags.start_using_item = false
    flags.using_item = false
    flags.continue_using_item = false
  }
  delete params.transaction
  delete params.item_use_transaction
  delete params.item_stack_request
}

function sendUpstream (player, name, params, immediate = false) {
  if (!player?.upstream) return
  const send = () => {
    try { player.upstream.queue(name, params) } catch (_) {}
  }
  if (immediate) send()
  else setImmediate(send)
}

function upstreamEquipSlot (player, slot, immediate = false) {
  if (slot < 0 || slot > 8) return false
  const state = InvUtil.setup(player)
  if (state.rid == null || !player.upstream) return false
  const item = InvUtil.getItem(player, slot) || player._gearInventory[slot]
  const equipItem = item?.network_id ? normalizeItemNew(item) : null

  sendUpstream(player, 'player_hotbar', {
    selected_hotbar_slot: slot,
    window_id: 'inventory',
    select_hotbar_slot: true
  }, immediate)
  if (equipItem) {
    sendUpstream(player, 'mob_equipment', {
      runtime_entity_id: BigInt(state.rid),
      item: equipItem,
      slot,
      selected_slot: slot,
      window_id: 'inventory'
    }, immediate)
  }
  return true
}

/** PickaxeSpoof — server uses this slot; client hotbar stays whatever the player selects. */
function lockServerTool (player, slot, immediate = false) {
  if (slot < 0 || slot > 8) return false
  const state = InvUtil.setup(player)
  if (state.rid == null || !player.upstream) return false
  if (!immediate && player._gearServerSlot === slot && state.serverMiningSlot === slot) return true

  state.serverMiningSlot = slot
  player._gearServerSlot = slot
  return upstreamEquipSlot(player, slot, immediate)
}

/** Release server tool lock — sync server to the client's current hotbar slot only. */
function releaseServerToolLock (player) {
  const state = InvUtil.setup(player)
  if (state.serverMiningSlot == null && player._gearServerSlot == null) return

  state.serverMiningSlot = null
  player._gearServerSlot = undefined
  player._gearVisualSlot = undefined
  upstreamEquipSlot(player, InvUtil.getSelectedSlot(player))
}

function findBestArmorInInv (player, piece) {
  let best = null
  for (const { slot, item } of allItems(player)) {
    const scored = scoreArmor(player, item)
    if (!scored || scored.slot !== piece) continue
    if (!best || scored.score > best.score) {
      best = { slot, item, score: scored.score }
    }
  }
  return best
}

function equipToolFull (player, slot) {
  if (slot < 0 || slot > 8) return false
  const state = InvUtil.setup(player)
  if (state.serverMiningSlot != null) releaseServerToolLock(player)
  setImmediate(() => {
    try { InvUtil.switchTo(player, slot) } catch (_) {}
  })
  return true
}

function restoreAutoToolSlot (player) {
  const prev = player._autoToolPrevSlot
  player._autoToolBreakActive = false
  player._autoToolPrevSlot = null
  if (typeof prev !== 'number' || prev < 0 || prev > 8) return
  if (InvUtil.getSelectedSlot(player) === prev) return
  setImmediate(() => {
    try { InvUtil.switchTo(player, prev) } catch (_) {}
  })
}

function slotInfo (container, slot, stackId = 0) {
  return {
    slot_type: { container_id: container },
    slot,
    stack_id: stackId
  }
}

function sendArmorSwap (player, invSlot, armorPiece) {
  if (!player.upstream) return false
  const armorIdx = ARMOR_SLOT_INDEX[armorPiece]
  if (armorIdx === undefined) return false

  const now = Date.now()
  if (now - (player._gearLastArmorEquip || 0) < 120) return false
  player._gearLastArmorEquip = now

  const reqId = (player._gearReqId = (player._gearReqId || 0) + 1)
  const srcItem = player._gearInventory[invSlot]
  const stackId = srcItem?.has_stack_id ? (srcItem.stack_id || 0) : 0

  try {
    player.upstream.queue('item_stack_request', {
      requests: [{
        request_id: reqId,
        actions: [{
          type_id: 'swap',
          source: slotInfo('inventory', invSlot, stackId),
          destination: slotInfo('armor', armorIdx, 0)
        }]
      }]
    })
    return true
  } catch (_) {
    return false
  }
}

function shouldReplaceArmor (player, piece, invCandidate) {
  const worn = player._gearArmor?.[piece]
  if (isAir(worn)) return true
  const wornName = itemName(player, worn)
  const wornScore = tierScore(wornName, ARMOR_ORDER) * 10 + remainingDurability(player, worn)
  if (wornScore <= 0.2) return true
  return invCandidate.score > wornScore + 0.05
}

function runAutoArmor (player) {
  if (!player._autoArmorEnabled) return
  ensureInventory(player)

  for (const piece of ARMOR_SLOTS) {
    const worn = player._gearArmor?.[piece]
    const wornBad = isAir(worn) || remainingDurability(player, worn) <= 0.03
    const best = findBestArmorInInv(player, piece)
    if (!best) continue
    if (wornBad || shouldReplaceArmor(player, piece, best)) {
      if (sendArmorSwap(player, best.slot, piece)) return
    }
  }
}

function miningHeldItem (player, toolSlot) {
  const item = InvUtil.getItem(player, toolSlot) || player._gearInventory?.[toolSlot]
  return toAttackHeldItem(item)
}

function patchTxnHeld (tx, toolSlot, held) {
  if (!tx) return
  const td = tx.data || tx.transaction_data
  if (!td) return
  td.hotbar_slot = toolSlot
  td.held_item = held
}

function patchHeldForMining (player, params, toolSlot) {
  if (!params || toolSlot < 0 || toolSlot > 8) return false
  const held = miningHeldItem(player, toolSlot)
  patchTxnHeld(params.transaction, toolSlot, held)
  if (params.item_use_transaction?.transaction) {
    patchTxnHeld(params.item_use_transaction.transaction, toolSlot, held)
  }
  return true
}

/** Inject or rewrite auth held item so server sees pickaxe during block_action. */
function ensureAuthMiningHeld (player, params, toolSlot) {
  if (!params || toolSlot < 0 || toolSlot > 8) return false
  const held = miningHeldItem(player, toolSlot)
  if (!held?.network_id) return false
  const flags = params.input_data || {}
  params.input_data = flags
  const mining = flags.block_action || (Array.isArray(params.block_action) && params.block_action.length > 0)

  const { normalizeAuthTransaction, buildMiningAuthTransaction, ensureAuthEncodeShape } = require('./protocol')
  let tx = params.transaction || params.item_use_transaction?.transaction
  if (!tx) {
    params.transaction = buildMiningAuthTransaction({
      toolSlot,
      held,
      position: params.position
    })
    if (mining) {
      flags.item_interact = true
      try {
        const state = InvUtil.setup(player)
        state.serverMiningSlot = toolSlot
      } catch (_) {}
    }
    ensureAuthEncodeShape(params)
    return true
  }

  tx = normalizeAuthTransaction(tx, { position: params.position, toolSlot }) || tx
  patchTxnHeld(tx, toolSlot, held)
  params.transaction = tx
  delete params.item_use_transaction
  if (mining) {
    flags.item_interact = true
    try {
      const state = InvUtil.setup(player)
      state.serverMiningSlot = toolSlot
    } catch (_) {}
  }
  ensureAuthEncodeShape(params)
  return true
}

function isFoodItem (player, item) {
  if (isAir(item)) return false
  return FOOD_NAMES.has(itemName(player, item))
}

function isUsingFood (player, flags) {
  if (!flags) return false
  return !!(flags.using_item || flags.start_using_item || flags.item_use || flags.eating)
}

module.exports = {
  bindGearInventory,
  ingestRegistry,
  blockNameFromRid,
  preferredToolForBlock,
  findBestToolSlot,
  findPickaxeHotbarSlot,
  syncHotbarToGear,
  stripBreakTransactions,
  lockServerTool,
  releaseServerToolLock,
  equipToolFull,
  restoreAutoToolSlot,
  runAutoArmor,
  patchHeldForMining,
  ensureAuthMiningHeld,
  isFoodItem,
  isUsingFood,
  itemName,
  armorPieceType,
  scoreArmor,
  allItems
}