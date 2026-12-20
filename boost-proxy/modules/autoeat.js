'use strict'

/**
 * AutoEat for Lifeboat 1.26.30
 *
 * Problem history:
 *  - hotbar swap works (mob_equipment)
 *  - forged item_use + start_using_item never consumes food
 *
 * Strategy now:
 *  1. LEARN raw client item_use (click_air) bytes when you eat by hand once
 *  2. REPLAY that raw buffer after equip (same wire format server already accepted)
 *  3. Also set start_using_item on the live auth tick (scrub string _value → BigInt)
 *  4. Fallback forge: inventory_transaction + auth-embedded item_interact use
 *
 * Commands: /?autoeat on|off|now|food|threshold|status
 * Enable requires one hand-eat to learn raw use packet for that session.
 */

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')
const InvUtil = require('../utils/invutil')
const EatItems = require('../core/paradox/eat-items')
const { bindGearInventory, ingestRegistry, itemName } = require('../core/paradox/gear-util')
const {
  normalizeItemNew,
  toTransactionHeldItem,
  toReleaseHeldItem,
  sanitizePacketParams
} = require('../core/packet-compat')
const { ensureAuthEncodeShape } = require('../core/paradox/protocol/player-auth-input')
const { normalizeVarint64 } = require('../core/paradox/protocol/varint64')
const { bareToggleCmd } = require('../core/command-enums')

const FULL_HUNGER = 20
const DEFAULT_THRESHOLD = 17
const DEFAULT_DELAY_MS = 350
const DEFAULT_USE_DURATION_MS = 2800
const ENCHANTED_APPLE_USE_DURATION_MS = 3000
const FAST_USE_DURATION_MS = 1000
const MAX_USE_WAIT_MS = 9000
const POST_CONSUME_GRACE_MS = 250
const FAIL_COOLDOWN_MS = 3000
const OK_COOLDOWN_MS = 700

const HUNGER_ATTRS = ['minecraft:player.hunger', 'minecraft:hunger', 'hunger']
const HEALTH_ATTRS = ['minecraft:health', 'health']

function itemIdentifier (player, item) {
  const name = itemName(player, item)
  if (!name) return ''
  return EatItems.norm(name.includes(':') ? name : `minecraft:${name}`)
}

function learnFoodIds (player, itemstates) {
  ingestRegistry(player, itemstates)
  const ids = new Set()
  for (const it of itemstates || []) {
    const nm = it.name || it.name_string || ''
    if (!EatItems.canEat(nm)) continue
    const id = it.runtime_id ?? it.id ?? it.network_id
    if (typeof id === 'number') ids.add(id)
  }
  player._aeFoodIds = ids
}

function readAttr (attrs, keys) {
  if (!Array.isArray(attrs)) return null
  for (const key of keys) {
    const a = attrs.find(x => x.name === key)
    if (!a) continue
    const v = a.current_value ?? a.current ?? a.value
    if (typeof v === 'number') return v
  }
  return null
}

function resolveRid (player) {
  const raw = player._aeRid ?? player._runtimeId ?? player._invUtilState?.rid ??
    player._kaRid ?? player._kaRuntimeId
  if (raw == null) return null
  try { return typeof raw === 'bigint' ? raw : BigInt(raw) } catch (_) { return null }
}

function shouldUseEnchantedApple (player) {
  if (!player._aeEnchantedByHealth) return true
  return typeof player._aeHealth === 'number' && player._aeHealth <= player._aeEnchantedHealth
}

function isEatableItem (player, item) {
  if (!item?.network_id || !(item.count > 0)) return false
  const id = itemIdentifier(player, item)
  if (id && EatItems.canEat(id)) return true
  if (player._aeFoodIds?.has(item.network_id)) return true
  const mapName = player._gearIdToName?.get(item.network_id)
  return !!(mapName && EatItems.canEat(mapName))
}

function shouldEatItem (player, item) {
  if (!isEatableItem(player, item)) return false
  const id = itemIdentifier(player, item)
  if (EatItems.isEnchantedApple(id)) return shouldUseEnchantedApple(player)
  if (EatItems.canEatWhenFull(id)) return true
  return player._aeHunger < FULL_HUNGER
}

function shouldConsiderFood (player, item) {
  const id = itemIdentifier(player, item)
  return !EatItems.isEnchantedApple(id) || shouldUseEnchantedApple(player)
}

function findFoodSlot (player) {
  if (player._aeFoodSlot >= 0 && player._aeFoodSlot <= 8) {
    const it = InvUtil.getItem(player, player._aeFoodSlot)
    if (it && shouldEatItem(player, it) && shouldConsiderFood(player, it)) return player._aeFoodSlot
  }
  if (shouldUseEnchantedApple(player)) {
    const g = InvUtil.findItemInHotbar(player, (it) =>
      EatItems.isEnchantedApple(itemIdentifier(player, it)))
    if (g >= 0) return g
  }
  return InvUtil.findItemInHotbar(player, (it) =>
    shouldEatItem(player, it) && shouldConsiderFood(player, it))
}

function useDurationFor (player, item) {
  const id = itemIdentifier(player, item)
  if (EatItems.isFastFood(id)) return FAST_USE_DURATION_MS
  if (EatItems.isEnchantedApple(id)) return ENCHANTED_APPLE_USE_DURATION_MS
  return DEFAULT_USE_DURATION_MS
}

function playerPos (authParams, player) {
  const p = authParams?.position || player._eatLastPos || player._lastRealPos || player._kaPos
  return { x: Number(p?.x) || 0, y: Number(p?.y) || 64, z: Number(p?.z) || 0 }
}

function snapItem (item) {
  if (!item?.network_id) return null
  return {
    network_id: item.network_id,
    count: item.count || 1,
    metadata: item.metadata || 0,
    block_runtime_id: item.block_runtime_id || 0,
    has_stack_id: false,
    extra: {
      has_nbt: 0,
      can_place_on: Array.isArray(item.extra?.can_place_on) ? item.extra.can_place_on : [],
      can_destroy: Array.isArray(item.extra?.can_destroy) ? item.extra.can_destroy : []
    }
  }
}

function sendRawUpstream (player, buf) {
  if (!buf || !player) return false
  try {
    const copy = Buffer.isBuffer(buf) ? Buffer.from(buf) : Buffer.from(buf)
    if (typeof player._meteorDeferRawToUpstream === 'function') {
      player._meteorDeferRawToUpstream(copy)
      return true
    }
    if (player.upstream && typeof player.upstream.sendBuffer === 'function') {
      player.upstream.sendBuffer(copy, true)
      return true
    }
  } catch (e) {
    console.log('[AutoEat] raw send fail', e.message)
  }
  return false
}

function upWrite (player, name, params) {
  if (!player.upstream) return false
  try {
    const pkt = sanitizePacketParams(params)
    if (typeof player.upstream.write === 'function') player.upstream.write(name, pkt)
    else player.upstream.queue(name, pkt)
    return true
  } catch (e) {
    console.log('[AutoEat] write fail', name, e.message)
    return false
  }
}

/** Capture-matched equip: mob_equipment only (no player_hotbar). */
function sendEquip (player, slot, item) {
  const rid = resolveRid(player)
  if (rid == null) return false
  const equipItem = normalizeItemNew(item)
  if (player._invUtilState) player._invUtilState.selectedSlot = slot

  const equip = {
    runtime_entity_id: rid,
    item: equipItem,
    slot,
    selected_slot: slot,
    window_id: 'inventory'
  }

  // write immediately so it precedes use
  if (!upWrite(player, 'mob_equipment', equip)) return false
  try {
    player.queue('mob_equipment', equip)
    player.queue('player_hotbar', {
      selected_hotbar_slot: slot,
      window_id: 'inventory',
      select_hotbar_slot: true
    })
  } catch (_) {}
  return true
}

function buildUseData (player, slot, item, authParams, actionType) {
  const pos = playerPos(authParams, player)
  const under = {
    x: Math.floor(pos.x),
    y: Math.floor(pos.y) - 1,
    z: Math.floor(pos.z)
  }
  if (actionType === 'click_block') {
    return {
      action_type: 'click_block',
      trigger_type: 'player_input',
      block_position: under,
      face: 1,
      hotbar_slot: slot,
      held_item: toTransactionHeldItem(item),
      player_pos: pos,
      click_pos: { x: 0.5, y: 1, z: 0.5 },
      block_runtime_id: player._aeUseBlockRuntimeId || 0,
      client_prediction: 'failure',
      client_cooldown_state: 'off'
    }
  }
  return {
    action_type: 'click_air',
    trigger_type: 'unknown',
    block_position: { x: 0, y: 0, z: 0 },
    face: 255,
    hotbar_slot: slot,
    held_item: toTransactionHeldItem(item),
    player_pos: pos,
    click_pos: { x: 0, y: 0, z: 0 },
    block_runtime_id: 0,
    client_prediction: 'failure',
    client_cooldown_state: 'off'
  }
}

function sendForgedUse (player, slot, item, authParams) {
  // Capture order: optional click_block then click_air
  upWrite(player, 'inventory_transaction', {
    transaction: {
      legacy: { legacy_request_id: 0 },
      transaction_type: 'item_use',
      actions: [],
      transaction_data: buildUseData(player, slot, item, authParams, 'click_block')
    }
  })
  return upWrite(player, 'inventory_transaction', {
    transaction: {
      legacy: { legacy_request_id: 0 },
      transaction_type: 'item_use',
      actions: [],
      transaction_data: buildUseData(player, slot, item, authParams, 'click_air')
    }
  })
}

function sendRelease (player, slot, item, authParams) {
  const pos = playerPos(authParams, player)
  return upWrite(player, 'inventory_transaction', {
    transaction: {
      legacy: { legacy_request_id: 0 },
      transaction_type: 'item_release',
      actions: [],
      transaction_data: {
        action_type: 'release',
        hotbar_slot: slot,
        held_item: toReleaseHeldItem(item || InvUtil.getItem(player, slot)),
        head_pos: pos
      }
    }
  })
}

/**
 * Fix bitflags re-encode:
 *   val = value._value || 0n
 * string _value breaks BigInt OR. Convert to BigInt; keep original bits.
 */
function scrubInputData (flags) {
  if (!flags || typeof flags !== 'object') return {}
  const out = { ...flags }
  if (out._value != null && typeof out._value !== 'bigint') {
    try { out._value = BigInt(out._value) } catch (_) { delete out._value }
  }
  // strip non-schema ghosts
  delete out.using_item
  delete out.continue_using_item
  delete out.item_use
  delete out.eating
  delete out.blocking
  return out
}

/**
 * Put start_using_item on THIS auth tick and embed TransactionUseItem
 * via item_interact (schema path input_data.item_interact → transaction.data).
 */
function applyEatAuth (player, authParams, des, slot, item) {
  if (!authParams) return false
  authParams.input_data = scrubInputData(authParams.input_data)

  authParams.input_data.start_using_item = true
  authParams.input_data.item_interact = true
  // match capture ambient flags if absent
  if (authParams.input_data.vertical_collision === undefined) {
    authParams.input_data.vertical_collision = true
  }
  if (authParams.input_data.block_breaking_delay_enabled === undefined) {
    authParams.input_data.block_breaking_delay_enabled = true
  }

  const pos = playerPos(authParams, player)
  authParams.transaction = {
    legacy: { legacy_request_id: 0 },
    actions: [],
    data: buildUseData(player, slot, item, authParams, 'click_air')
  }

  delete authParams.block_action
  delete authParams.item_use_transaction
  delete authParams.item_stack_request

  if (authParams.tick != null) authParams.tick = normalizeVarint64(authParams.tick)

  // ensureAuthEncodeShape keeps transaction when item_interact true
  ensureAuthEncodeShape(authParams)
  if (des) des._meteorReserialize = true
  return true
}

/** Hold start_using only (no re-send of use transaction every tick). */
function applyHoldAuth (authParams, des) {
  if (!authParams) return
  authParams.input_data = scrubInputData(authParams.input_data)
  authParams.input_data.start_using_item = true
  // do NOT keep item_interact every tick — that re-fires use
  delete authParams.input_data.item_interact
  delete authParams.transaction
  delete authParams.block_action
  delete authParams.item_use_transaction
  delete authParams.item_stack_request
  if (authParams.tick != null) authParams.tick = normalizeVarint64(authParams.tick)
  ensureAuthEncodeShape(authParams)
  if (des) des._meteorReserialize = true
}

function resetEatingState (player) {
  player._aeEatingSlot = null
  player._aeEatStart = 0
  player._aeEatConsumedAt = 0
  player._aeEatDuration = DEFAULT_USE_DURATION_MS
  player._aeEatInitialCount = 0
  player._aeEatInitialHunger = null
  player._aeRestoreSlot = null
  player._aeEatItemSnap = null
  player._aeDidConsume = false
  player._aePhase = null
  player._amMiningPausedForEat = false
}

function finishEat (player, slot, authParams, reason) {
  const item = InvUtil.getItem(player, slot) || player._aeEatItemSnap
  sendRelease(player, slot, item, authParams)

  const restore = player._aeRestoreSlot
  const consumed = player._aeDidConsume
  if (restore != null && restore !== slot) {
    sendEquip(player, restore, InvUtil.getItem(player, restore))
  }

  player._aeLastEatDone = Date.now()
  player._aeCooldownMs = consumed ? OK_COOLDOWN_MS : FAIL_COOLDOWN_MS
  console.log(`[AutoEat] FINISH slot=${slot} reason=${reason} consumed=${consumed} mode=${player._aeLastMode || '?'}`)
  resetEatingState(player)
  player._aeHungrySince = 0
  markAutomineEatPause(player, false)
  if (player._amPostHeadEat && typeof player._aeHunger === 'number' &&
      player._aeHunger > (player._aeThreshold ?? 17)) {
    player._amPostHeadEat = false
    player._amPostHeadEatAt = 0
  }
}

function fireUsePackets (player, slot, item, authParams) {
  // Prefer RAW client bytes learned from a real eat
  if (player._aeRawUseAir && player._aeRawUseAir.length > 2) {
    const ok = sendRawUpstream(player, player._aeRawUseAir)
    player._aeLastMode = 'raw'
    console.log('[AutoEat] use via RAW bytes', player._aeRawUseAir.length, 'ok=', ok)
    if (ok) return true
  }

  player._aeLastMode = 'forge'
  const ok = sendForgedUse(player, slot, item, authParams)
  console.log('[AutoEat] use via FORGE ok=', ok)
  return ok
}

function startLegitEat (player, slot, authParams, des, now) {
  const prev = InvUtil.getSelectedSlot(player)
  const item = snapItem(InvUtil.getItem(player, slot))
  if (!item) {
    console.log('[AutoEat] empty slot', slot)
    return false
  }
  if (resolveRid(player) == null) {
    console.log('[AutoEat] no rid')
    return false
  }

  player._aeEatingSlot = slot
  player._aeEatInitialCount = item.count || 1
  player._aeEatInitialHunger = player._aeHunger
  player._aeRestoreSlot = (player._aeRestoreHotbar && prev !== slot) ? prev : null
  player._aeEatStart = now
  player._aeEatConsumedAt = 0
  player._aeDidConsume = false
  player._aeEatDuration = useDurationFor(player, item)
  player._aeEatItemSnap = item
  player._aePhase = 'using'
  if (player._automineEnabled) markAutomineEatPause(player, true)

  if (!sendEquip(player, slot, item)) {
    console.log('[AutoEat] equip failed')
    resetEatingState(player)
    player._aeLastEatDone = now
    player._aeCooldownMs = FAIL_COOLDOWN_MS
    return false
  }

  fireUsePackets(player, slot, item, authParams)
  applyEatAuth(player, authParams, des, slot, item)

  console.log(`[AutoEat] START slot=${slot} nid=${item.network_id} x${item.count} hunger=${player._aeHunger} raw=${!!player._aeRawUseAir} mode=${player._aeLastMode}`)
  return true
}

function markConsumed (player, why) {
  if (player._aeEatingSlot == null) return
  if (!player._aeEatConsumedAt) {
    player._aeEatConsumedAt = Date.now()
    player._aeDidConsume = true
    console.log('[AutoEat] CONSUMED', why, 'hunger=', player._aeHunger)
  }
}

function continueLegitEat (player, slot, authParams, des, now) {
  const item = InvUtil.getItem(player, slot)
  const elapsed = now - player._aeEatStart
  const snap = player._aeEatItemSnap

  if (!item?.network_id || item.count < player._aeEatInitialCount) markConsumed(player, 'count')
  if (typeof player._aeEatInitialHunger === 'number' &&
      typeof player._aeHunger === 'number' &&
      player._aeHunger > player._aeEatInitialHunger) {
    markConsumed(player, 'hunger')
  }

  // hold start_using_item only
  applyHoldAuth(authParams, des)

  // one re-fire of use around 100ms if still not consumed (capture had a second use ~1.6s)
  if (!player._aeDidConsume && elapsed > 100 && elapsed < 180 && !player._aeRefire1) {
    player._aeRefire1 = true
    fireUsePackets(player, slot, snap || item, authParams)
  }
  if (!player._aeDidConsume && elapsed > 1500 && elapsed < 1700 && !player._aeRefire2) {
    player._aeRefire2 = true
    fireUsePackets(player, slot, snap || item, authParams)
  }

  if (player._aeEatConsumedAt) {
    if (now - player._aeEatConsumedAt < POST_CONSUME_GRACE_MS) return
    if (elapsed < 1000) return
    finishEat(player, slot, authParams, 'consumed')
    return
  }

  if (elapsed >= player._aeEatDuration) {
    finishEat(player, slot, authParams, 'timed')
    return
  }
  if (elapsed >= MAX_USE_WAIT_MS) {
    finishEat(player, slot, authParams, 'timeout')
  }
}


function automineBlocksAutoEat (player) {
  if (!player?._automineEnabled) return false
  if (player._amPostHeadEat) return false
  if (player._amPhase !== 'mining') return true
  if (player._amBodyClear || player._amHeadClearing) return true
  return false
}

function markAutomineEatPause (player, on) {
  player._amMiningPausedForEat = !!on
}

function runAutoEat (player, authParams, des) {
  const now = Date.now()
  player._aeHasFoodReady = false
  if (player._aeRid == null && player._runtimeId != null) player._aeRid = player._runtimeId
  player._kaLastAuth = authParams

  if (player._aeEatingSlot != null) {
    player._aeHasFoodReady = true
    markAutomineEatPause(player, true)
    continueLegitEat(player, player._aeEatingSlot, authParams, des, now)
    return
  }

  const cd = player._aeCooldownMs || OK_COOLDOWN_MS
  if (player._aeLastEatDone && now - player._aeLastEatDone < cd) return

  if (player._aeForceEat) {
    player._aeForceEat = false
    player._aeRefire1 = false
    player._aeRefire2 = false
    let slot = player._aeFoodSlot >= 0 ? player._aeFoodSlot : findFoodSlot(player)
    if (slot < 0) slot = InvUtil.findItemInHotbar(player, (it) => isEatableItem(player, it))
    if (slot < 0) {
      sendMessage(player, theme.error('AutoEat: no food in hotbar'))
      return
    }
    if (!player._aeRawUseAir || player._aeRawUseAir.length < 4) {
      sendMessage(player, theme.line('AutoEat', 'eat food once by hand first to arm AutoEat'))
      return
    }
    if (automineBlocksAutoEat(player)) {
      sendMessage(player, theme.line('AutoEat', 'wait for AutoMine mining phase'))
      player._aeForceEat = true
      return
    }
    if (startLegitEat(player, slot, authParams, des, now)) {
      sendMessage(player, theme.line('AutoEat', `eating slot ${slot} (${player._aeLastMode})`))
    } else {
      sendMessage(player, theme.error('AutoEat: start failed'))
    }
    return
  }

  if (!player._autoeatEnabled) return
  if (resolveRid(player) == null) return
  // must hand-eat once after enable to capture raw packet
  if (!player._aeRawUseAir || player._aeRawUseAir.length < 4) {
    player._aeHungrySince = 0
    return
  }
  // synced with AutoMine: only start eats while mining (not flying/TP)
  if (automineBlocksAutoEat(player)) {
    return
  }
  if (player._aeHunger > player._aeThreshold) {
    player._aeHungrySince = 0
    return
  }

  const slot = findFoodSlot(player)
  if (slot < 0) return
  const item = InvUtil.getItem(player, slot)
  if (!item || !shouldEatItem(player, item)) {
    player._aeHungrySince = 0
    return
  }
  if (!player._aeHungrySince) player._aeHungrySince = now
  player._aeHasFoodReady = true
  const delay = player._amPostHeadEat ? 0 : (player._aeDelayMs || DEFAULT_DELAY_MS)
  if (now - player._aeHungrySince < delay) return

  player._aeRefire1 = false
  player._aeRefire2 = false
  startLegitEat(player, slot, authParams, des, now)
}

function maybeLearnRawUse (player, data, des) {
  if (!player._autoeatEnabled) return
  if (player._aeEatingSlot != null) return // don't learn our own forges
  if (data.name !== 'inventory_transaction') return
  const raw = des?._meteorRawPacket
  if (!raw || raw.length < 4) return
  const tr = data.params?.transaction
  if (!tr || tr.transaction_type !== 'item_use') return
  const td = tr.transaction_data || {}
  const at = td.action_type
  if (at !== 'click_air' && at !== 1 && at !== 'click_block' && at !== 0) return

  // Prefer click_air for replay
  if (at === 'click_air' || at === 1) {
    const wasArmed = !!(player._aeRawUseAir && player._aeRawUseAir.length > 2)
    player._aeRawUseAir = Buffer.from(raw)
    player._aeRawUseAirAt = Date.now()
    player._aeRawUseAirSlot = td.hotbar_slot
    console.log('[AutoEat] LEARNED raw click_air use', raw.length, 'bytes slot=', td.hotbar_slot)
    if (!wasArmed) {
      try {
        sendMessage(player, theme.line('AutoEat', 'armed - raw eat packet learned'))
      } catch (_) {}
    }
  } else if (at === 'click_block' || at === 0) {
    player._aeRawUseBlock = Buffer.from(raw)
    if (typeof td.block_runtime_id === 'number' && td.block_runtime_id) {
      player._aeUseBlockRuntimeId = td.block_runtime_id
    }
  }
}
function bindClientbound (player) {
  player.on('clientbound', (data) => {
    if (!data?.params) return
    const p = data.params

    if (data.name === 'start_game') {
      player._aeRid = p.runtime_entity_id
      player._runtimeId = p.runtime_entity_id
      if (player._invUtilState) {
        try { player._invUtilState.rid = Number(p.runtime_entity_id) } catch (_) {}
      }
      learnFoodIds(player, p.itemstates)
      return
    }
    if (data.name === 'item_registry' && Array.isArray(p.itemstates)) {
      learnFoodIds(player, p.itemstates)
      return
    }

    if ((data.name === 'entity_event' || data.name === 'actor_event') &&
        player._aeEatingSlot != null) {
      const rid = resolveRid(player)
      if (rid != null && String(p.runtime_entity_id) === String(rid)) {
        const ev = p.event || p.event_id
        if (ev === 'use_item' || ev === 'finished_eating' || ev === 57) {
          markConsumed(player, 'event:' + ev)
        }
        // eating_item means server accepted use animation
        if (ev === 'eating_item' && !player._aeSawEatingAnim) {
          player._aeSawEatingAnim = true
          console.log('[AutoEat] server eating_item animation')
        }
      }
    }

    if (data.name === 'update_attributes') {
      const rid = resolveRid(player)
      if (rid == null || String(p.runtime_entity_id) !== String(rid)) return
      const hunger = readAttr(p.attributes, HUNGER_ATTRS)
      const health = readAttr(p.attributes, HEALTH_ATTRS)
      if (typeof hunger === 'number') {
        if (player._aeEatingSlot != null &&
            typeof player._aeEatInitialHunger === 'number' &&
            hunger > player._aeEatInitialHunger) {
          markConsumed(player, 'attr')
        }
        player._aeHunger = hunger
      }
      if (typeof health === 'number') player._aeHealth = health
    }
  })
}

function bindServerbound (player) {
  // early: learn raw use packets
  player.on('serverbound', (data, des) => {
    if (data.name === 'player_auth_input' && data.params?.position) {
      player._eatLastPos = {
        x: data.params.position.x,
        y: data.params.position.y,
        z: data.params.position.z
      }
    }
    try { maybeLearnRawUse(player, data, des) } catch (_) {}
  })
}

function bindServerboundLate (player) {
  if (player._aeLateBound) return
  player._aeLateBound = true
  player.on('serverbound', (data, des) => {
    if (data.name !== 'player_auth_input' || !data.params) return
    try {
      runAutoEat(player, data.params, des)
    } catch (e) {
      console.log('[AutoEat] tick error:', e.message)
    }
  })
}

module.exports = {
  name: 'AutoEat',
  description: 'Auto-eat food when hunger is low',

  onPlayer (player) {
    InvUtil.setup(player)
    bindGearInventory(player)

    player._autoeatEnabled = false // force off on join
    player._aeRid = null
    player._aeHunger = FULL_HUNGER
    player._aeHealth = FULL_HUNGER
    player._aeThreshold = player._aeThreshold ?? DEFAULT_THRESHOLD
    player._aeDelayMs = DEFAULT_DELAY_MS
    player._aeFoodSlot = player._aeFoodSlot ?? -1
    player._aeFoodIds = new Set()
    player._aeRestoreHotbar = true
    player._aeEnchantedByHealth = true
    player._aeEnchantedHealth = 10
    player._aeHungrySince = 0
    player._aeForceEat = false
    player._aeLastEatDone = 0
    player._aeCooldownMs = OK_COOLDOWN_MS
    player._aeRawUseAir = null
    player._aeRawUseBlock = null
    player._aeUseBlockRuntimeId = 0
    player._aeLearnNotify = false
    player._aeSawEatingAnim = false
    player._eatLastPos = null
    resetEatingState(player)

    bindClientbound(player)
    bindServerbound(player)
  },

  onPlayerLate (player) {
    bindServerboundLate(player)
  },

  onEnable () {
    registerCommand('autoeat', 'Auto-eat when hunger is low', (player, args) => {
      const cmd = bareToggleCmd(args, player._autoeatEnabled)

      if (cmd === 'on') {
        player._autoeatEnabled = true
        player._aeRawUseAir = null
        player._aeRawUseBlock = null
        player._aeUseBlockRuntimeId = 0
        player._aeHungrySince = 0
        resetEatingState(player)
        sendMessage(player, theme.toggle('AutoEat', true))
        sendMessage(player, theme.line('AutoEat', 'eat food once by hand to arm'))
        return
      }
      if (cmd === 'off') {
        player._autoeatEnabled = false
        if (player._aeEatingSlot != null && player._aeRestoreSlot != null) {
          sendEquip(player, player._aeRestoreSlot, InvUtil.getItem(player, player._aeRestoreSlot))
        }
        resetEatingState(player)
        player._aeRawUseAir = null
        player._aeRawUseBlock = null
        player._aeUseBlockRuntimeId = 0
        sendMessage(player, theme.toggle('AutoEat', false))
        return
      }
      if (cmd === 'threshold') {
        const n = parseInt(args[1], 10)
        if (n >= 1 && n <= 19) {
          player._aeThreshold = n
          sendMessage(player, theme.line('AutoEat', `threshold ${n}`))
        } else sendMessage(player, theme.error('threshold 1-19'))
        return
      }
      if (cmd === 'food') {
        const n = parseInt(args[1], 10)
        if (n >= 0 && n <= 8) {
          player._aeFoodSlot = n
          const item = InvUtil.getItem(player, n)
          const label = item?.network_id
            ? (itemIdentifier(player, item).split(':').pop() || `id${item.network_id}`)
            : 'empty'
          sendMessage(player, theme.line('AutoEat', `food slot ${n} (${label})`))
        } else if (args[1] === 'auto' || args[1] === 'clear') {
          player._aeFoodSlot = -1
          sendMessage(player, theme.line('AutoEat', 'food slot auto'))
        } else sendMessage(player, theme.error('food 0-8 or auto'))
        return
      }
      if (cmd === 'now') {
        player._autoeatEnabled = true
        player._aeForceEat = true
        player._aeLastEatDone = 0
        player._aeRefire1 = false
        player._aeRefire2 = false
        player._aeSawEatingAnim = false
        sendMessage(player, theme.line('AutoEat',
          player._aeRawUseAir
            ? `force next tick (raw ${player._aeRawUseAir.length}b)`
            : 'not armed - eat food once by hand first'))
        return
      }
      if (cmd === 'status') {
        const lines = []
        for (let i = 0; i < 9; i++) {
          const it = InvUtil.getItem(player, i)
          if (!it?.network_id) lines.push(`${i}:-`)
          else {
            const n = itemIdentifier(player, it).split(':').pop() || `id${it.network_id}`
            lines.push(`${i}:${n}${isEatableItem(player, it) ? '+' : ''}${i === player._aeFoodSlot ? '*' : ''}`)
          }
        }
        const eating = player._aeEatingSlot != null ? `EATING ${player._aeEatingSlot}` : 'idle'
        const raw = player._aeRawUseAir ? `raw=${player._aeRawUseAir.length}b` : 'raw=none'
        sendMessage(player, theme.line('AutoEat',
          `${player._autoeatEnabled ? 'ON' : 'OFF'} · hunger ${player._aeHunger}/20 · thr ${player._aeThreshold} · ${eating} · ${raw}`))
        sendMessage(player, theme.line('AutoEat', lines.join(' ')))
        return
      }

      sendMessage(player, theme.line('AutoEat', '/?autoeat on/off/now/food/threshold/status'))
    }, {
      action: {
        type: 'enum',
        enumName: 'AutoEatAction',
        values: ['on', 'off', 'now', 'food', 'threshold', 'status'],
        optional: true
      }
    })
  }
}
