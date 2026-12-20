'use strict'

const { normalizeItemNew } = require('../packet-compat')
const {
  MINE_REACH,
  MINE_TIMEOUT,
  MINE_GAP,
  MINE_FALLBACK,
  TICK_MS,
  EYE_OFFSET
} = require('./constants')
const { sqDist } = require('./clusters')
const { STAGE } = require('./stages')
const {
  breakTargetSafe,
  miningSiteSafe,
  repositionSafe
} = require('./lava-hazards')

const ACTION_MAP = {
  start_break: 1,
  abort_break: 3,
  stop_break: 2,
  crack_break: 5
}

const CLEAR_BREAK_WAIT_MS = 120
const CLEAR_GIVEUP_MS = 3500
const CLEAR_GAP_MS = 0
const CLEAR_MAX_RETRIES = 3

function isClearBlock (cur) {
  return !!(cur?.name && cur.name.startsWith('clear:'))
}

function posKey (p) {
  return `${p.x},${p.y},${p.z}`
}

function clearBreakWait (breakMs) {
  return Math.max(CLEAR_BREAK_WAIT_MS, Math.min(breakMs / 3, 350))
}

function pickFace (block, eyePos) {
  if (!eyePos) return 1
  const dx = eyePos.x - (block.x + 0.5)
  const dy = eyePos.y - (block.y + 0.5)
  const dz = eyePos.z - (block.z + 0.5)
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  const az = Math.abs(dz)
  if (ay >= ax && ay >= az) return dy >= 0 ? 1 : 0
  if (ax >= az) return dx >= 0 ? 5 : 4
  return dz >= 0 ? 3 : 2
}

function lookAt (eyePos, block) {
  const dx = (block.x + 0.5) - eyePos.x
  const dy = (block.y + 0.5) - eyePos.y
  const dz = (block.z + 0.5) - eyePos.z
  const horiz = Math.sqrt(dx * dx + dz * dz)
  return {
    yaw: (Math.atan2(-dx, dz) * 180) / Math.PI,
    pitch: (Math.atan2(-dy, horiz) * 180) / Math.PI
  }
}

function equipPickaxe (player) {
  const ids = player._amPickaxeIds
  const hotbar = player._amHotbarItems
  if (!ids?.size || !Array.isArray(hotbar)) return
  const heldId = player._amHeldItem?.network_id
  if (heldId && ids.has(heldId)) return
  let pickSlot = -1
  for (let i = 0; i < 9 && i < hotbar.length; i++) {
    const it = hotbar[i]
    if (it && ids.has(it.network_id)) {
      pickSlot = i
      break
    }
  }
  if (pickSlot < 0 || pickSlot === player._amHotbarSlot) return
  const item = hotbar[pickSlot]
  try {
    player.upstream.queue('mob_equipment', {
      runtime_entity_id: BigInt(player._amRid),
      item: normalizeItemNew(item),
      slot: pickSlot,
      selected_slot: pickSlot,
      window_id: 'inventory'
    })
    player._amHotbarSlot = pickSlot
    player._amHeldItem = item
  } catch (e) {}
}

function sendPlayerAction (player, actionName, pos, face) {
  const actionId = ACTION_MAP[actionName]
  if (actionId === undefined || !player.upstream || !player._amRid || !pos) return
  try {
    player.upstream.queue('player_action', {
      runtime_entity_id: BigInt(player._amRid),
      action: actionId,
      position: { x: pos.x, y: pos.y, z: pos.z },
      result_position: { x: pos.x, y: pos.y, z: pos.z },
      face: typeof face === 'number' ? face : 1
    })
  } catch (e) {}
}

function sendOrePickaxeSwing (player, block) {
  if (!block || isClearBlock(block) || !player._amRid) return
  const animPkt = {
    action_id: 'swing_arm',
    runtime_entity_id: BigInt(player._amRid),
    data: 0,
    has_swing_source: true,
    swing_source: 'attack'
  }
  try { if (player.upstream) player.upstream.queue('animate', animPkt) } catch (e) {}
  try { player.queue('animate', animPkt) } catch (e) {}
}

function snapCamera (player, authParams, block) {
  if (!block || !authParams?.position || !player._amRid) return
  const look = lookAt(authParams.position, block)
  authParams.pitch = look.pitch
  authParams.yaw = look.yaw
  authParams.head_yaw = look.yaw

  const camKey = `${block.x},${block.y},${block.z}`
  if (player._amCamKey === camKey) return
  player._amCamKey = camKey

  try {
    player.queue('move_player', {
      runtime_id: Number(player._amRid),
      position: { x: authParams.position.x, y: authParams.position.y, z: authParams.position.z },
      pitch: look.pitch,
      yaw: look.yaw,
      head_yaw: look.yaw,
      mode: 'teleport',
      on_ground: true,
      ridden_runtime_id: 0,
      teleport: { cause: 'unknown', source_entity_type: 0 },
      tick: 0n
    })
  } catch (e) {}
}

function injectBreakActions (player, authParams, actions) {
  if (!actions?.length) return
  const cur = player._amCurrent
  if (cur) snapCamera(player, authParams, cur)

  const existing = (authParams.input_data?.block_action && Array.isArray(authParams.block_action))
    ? authParams.block_action
    : []
  if (authParams.input_data && typeof authParams.input_data === 'object') {
    authParams.input_data.block_action = true
    authParams.input_data.block_breaking_delay_enabled = true
  }
  authParams.block_action = [...existing, ...actions]
  for (const act of actions) {
    sendPlayerAction(player, act.action, act.position, act.face)
  }
}

function buildZipQueue (player) {
  const cluster = player._amCluster || []
  const here = player._amMineAnchor || player._amPos
  if (!here) return []

  let ores = [...cluster].sort((a, b) => sqDist(a, here) - sqDist(b, here))

  const hx = Math.floor(here.x)
  const hz = Math.floor(here.z)
  const feetY = Math.floor(here.y - EYE_OFFSET)
  const feetKey = `${hx},${feetY},${hz}`

  const anchor = player._amAnchor
  if (anchor) {
    const ak = posKey(anchor)
    ores = ores.filter(o => posKey(o) !== ak)
    if (ak !== feetKey) {
      ores.unshift({ ...anchor, name: anchor.name, rid: anchor.rid })
    }
  }

  const clearBlocks = [
    { x: hx, y: feetY + 1, z: hz, name: 'clear:head', face: 1, order: 0 },
    { x: hx, y: feetY, z: hz, name: 'clear:feet', face: 0, order: 1 }
  ]

  const lavaMap = player._amLavaMap
  const safeClears = clearBlocks.filter(b => breakTargetSafe(lavaMap, b.x, b.y, b.z))
  const safeOres = ores.filter(o => breakTargetSafe(lavaMap, o.x, o.y, o.z))
  return [...safeClears, ...safeOres]
}

function resetOreMinerState (player) {
  player._amQueue = []
  player._amCurrent = null
  player._amBrokenSpots = []
  player._amConfirmed = false
  player._amStarted = false
  player._amStopped = false
  player._amServerAck = false
  player._amBreakMs = MINE_FALLBACK
  player._amCamKey = null
  player._amNextAt = 0
  player._amSentAt = 0
  player._amRepositioning = false
  player._amClearBaselineRid = null
  player._amLastStartResend = 0
}

function beginOreMining (player) {
  resetOreMinerState(player)
  player._amQueue = buildZipQueue(player)
  player._amPhase = STAGE.CLUSTER
  console.log(`[AutoMine] zip mining — ${player._amQueue.length} blocks (${player._amCluster?.length || 0} ores)`)
  return player._amQueue.length > 0
}

function runMiningTick (player, authParams) {
  const now = Date.now()
  const cur = player._amCurrent
  const refPos = player._amMineAnchor || authParams.position
  const lavaMap = player._amLavaMap

  if (lavaMap?.size && refPos && !miningSiteSafe(lavaMap, refPos)) {
    console.log('[AutoMine] lava at mining site — aborting cluster')
    return { done: true, lavaAbort: true }
  }

  if (cur) {
    const pos = { x: Math.floor(cur.x), y: Math.floor(cur.y), z: Math.floor(cur.z) }

    if (player._amConfirmed) {
      if (lavaMap?.size && refPos && !miningSiteSafe(lavaMap, refPos)) {
        console.log('[AutoMine] lava exposed after break — aborting cluster')
        player._amCurrent = null
        return { done: true, lavaAbort: true }
      }
      player._amLastConfirmAt = now
      if (!isClearBlock(cur)) {
        if (!player._amBrokenSpots) player._amBrokenSpots = []
        player._amBrokenSpots.push({ x: cur.x + 0.5, y: cur.y + 0.5, z: cur.z + 0.5 })
      }
      player._oreMap?.delete(`${cur.x},${cur.y},${cur.z}`)
      player._amCurrent = null
      player._amBreakMs = MINE_FALLBACK
      player._amConfirmed = false
      player._amStarted = false
      player._amStopped = false
      player._amServerAck = false
      player._amNextAt = now + (isClearBlock(cur) ? CLEAR_GAP_MS : MINE_GAP)
      return null
    }

    const elapsed = now - player._amSentAt
    const clear = isClearBlock(cur)
    const giveUp = clear ? CLEAR_GIVEUP_MS : Math.max(MINE_TIMEOUT, player._amBreakMs + 6000)

    if (elapsed > giveUp) {
      const wasMining = player._amStarted
      const maxRetries = clear ? CLEAR_MAX_RETRIES : 2
      if ((cur._retries || 0) < maxRetries) {
        cur._retries = (cur._retries || 0) + 1
        player._amQueue.unshift({ ...cur, _retries: cur._retries })
        console.log(`[AutoMine] ${clear ? 'clear' : 'ore'} retry ${cur._retries} @ ${pos.x},${pos.y},${pos.z}`)
      }
      player._amCurrent = null
      player._amBreakMs = MINE_FALLBACK
      player._amConfirmed = false
      player._amStarted = false
      player._amStopped = false
      player._amServerAck = false
      player._amNextAt = now + MINE_GAP
      return wasMining ? [{ action: 'abort_break', position: pos, face: cur.face || 1 }] : null
    }

    if (!player._amStarted) {
      equipPickaxe(player)
      player._amStarted = true
      player._amStopped = false
      player._amClearBaselineRid = null
      player._amLastStartResend = elapsed
      if (clear) {
        console.log(`[AutoMine] clear ${cur.name.replace('clear:', '')} @ ${pos.x},${pos.y},${pos.z}`)
      } else {
        sendOrePickaxeSwing(player, cur)
      }
      return [
        { action: 'start_break', position: pos, face: cur.face || 1 },
        { action: 'crack_break', position: pos, face: cur.face || 1 }
      ]
    }

    if (clear && !player._amServerAck && elapsed - player._amLastStartResend >= 350) {
      player._amLastStartResend = elapsed
      return [
        { action: 'start_break', position: pos, face: cur.face || 1 },
        { action: 'crack_break', position: pos, face: cur.face || 1 }
      ]
    }

    const breakWait = clear
      ? clearBreakWait(player._amBreakMs)
      : Math.max(player._amBreakMs / 3, 250)
    if (!player._amStopped && elapsed >= breakWait) {
      player._amStopped = true
      return [
        { action: 'stop_break', position: pos, face: cur.face || 1 },
        { action: 'crack_break', position: pos, face: cur.face || 1 }
      ]
    }

    return [{ action: 'crack_break', position: pos, face: cur.face || 1 }]
  }

  if (now < player._amNextAt) return null
  if (!player._amQueue?.length) return { done: true }

  let targetIdx = -1

  for (let i = 0; i < player._amQueue.length; i++) {
    const entry = player._amQueue[i]
    if (!entry.name?.startsWith('clear:')) continue
    if (targetIdx < 0 || (entry.order ?? 99) < (player._amQueue[targetIdx].order ?? 99)) {
      targetIdx = i
    }
  }

  if (targetIdx < 0) {
    const headY = Math.floor(refPos.y - EYE_OFFSET) + 1
    for (let i = 0; i < player._amQueue.length; i++) {
      if (Math.floor(player._amQueue[i].y) === headY) {
        const dist = Math.sqrt(sqDist(player._amQueue[i], refPos))
        if (dist <= MINE_REACH) {
          targetIdx = i
          break
        }
      }
    }
  }

  if (targetIdx < 0) {
    let bestDist = Infinity
    for (let i = 0; i < player._amQueue.length; i++) {
      const dist = Math.sqrt(sqDist(player._amQueue[i], refPos))
      if (dist <= MINE_REACH && dist < bestDist) {
        bestDist = dist
        targetIdx = i
      }
    }
  }

  if (targetIdx < 0) {
    let horizBest = Infinity
    for (let i = 0; i < player._amQueue.length; i++) {
      const ore = player._amQueue[i]
      const dx = ore.x + 0.5 - refPos.x
      const dz = ore.z + 0.5 - refPos.z
      const horiz = Math.sqrt(dx * dx + dz * dz)
      if (horiz < horizBest) {
        horizBest = horiz
        targetIdx = i
      }
    }
    if (targetIdx >= 0) {
    const ore = player._amQueue.splice(targetIdx, 1)[0]
    const dest = buildRepositionDest(player, ore)
    if (!repositionSafe(lavaMap, refPos, dest)) {
      console.log(`[AutoMine] skip reposition to ${ore.x},${ore.y},${ore.z} — lava in path`)
      return null
    }
    player._amQueue.unshift(ore)
    return { reposition: ore }
    }
  }

  let next = player._amQueue.splice(targetIdx, 1)[0]
  if (!breakTargetSafe(lavaMap, next.x, next.y, next.z)) {
    console.log(`[AutoMine] skip break @ ${next.x},${next.y},${next.z} — lava adjacent`)
    return null
  }
  const face = pickFace(next, refPos)
  player._amCurrent = { ...next, face: next.face ?? face }
  player._amBreakMs = MINE_FALLBACK
  player._amConfirmed = false
  player._amStarted = false
  player._amStopped = false
  player._amServerAck = false
  player._amCamKey = null
  player._amSentAt = now
  return null
}

function handleBreakConfirm (player, data) {
  if (player._amPhase !== STAGE.CLUSTER) return
  const cur = player._amCurrent
  if (!cur) return

  if (data.name === 'level_event' && data.params) {
    const ev = data.params.event
    const pos = data.params.position
    if (!pos) return
    if (cur.x !== Math.floor(pos.x) || cur.y !== Math.floor(pos.y) || cur.z !== Math.floor(pos.z)) return
    if (ev === 'block_start_break' && !player._amServerAck) {
      player._amServerAck = true
      const speed = Number(data.params.data) || 0
      if (speed > 0) {
        const ticks = 65535 / speed
        player._amBreakMs = Math.max(50, Math.min(ticks * TICK_MS, 30000))
      }
    }
    if (ev === 'particle_destroy' && player._amStopped) {
      player._amConfirmed = true
      player._oreMap?.delete(`${cur.x},${cur.y},${cur.z}`)
    }
  }

  if (data.name === 'update_block' && data.params) {
    const pos = data.params.position
    const rid = data.params.block_runtime_id
    if (!pos) return
    const k = `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`
    if (cur.x === Math.floor(pos.x) && cur.y === Math.floor(pos.y) && cur.z === Math.floor(pos.z)) {
      if (isClearBlock(cur)) {
        if (player._amClearBaselineRid == null && rid != null && rid !== 0) {
          player._amClearBaselineRid = rid
        }
        if (!player._amStopped) return
        if (rid === 0 || rid == null) {
          player._amConfirmed = true
        } else if (player._amClearBaselineRid != null && rid !== player._amClearBaselineRid) {
          player._amConfirmed = true
        } else if (cur.rid != null && rid !== cur.rid) {
          player._amConfirmed = true
        }
      } else if (player._amStopped && cur.rid != null && rid !== cur.rid) {
        player._amConfirmed = true
        player._oreMap?.delete(k)
      } else if (player._amStopped && cur.rid == null && rid != null) {
        player._amConfirmed = true
        player._oreMap?.delete(k)
      }
    }
    const tracked = player._oreMap?.get(k)
    if (tracked && rid != null && rid !== tracked.rid) {
      player._oreMap.delete(k)
    }
  }
}

function buildRepositionDest (player, ore) {
  const anchor = player._amMineAnchor
  return {
    x: ore.x + 0.5,
    y: anchor?.y ?? (ore.y + EYE_OFFSET),
    z: ore.z + 0.5
  }
}

function pendingOreCount (player) {
  return (player._amQueue?.length || 0) + (player._amCurrent ? 1 : 0)
}

module.exports = {
  beginOreMining,
  runMiningTick,
  injectBreakActions,
  handleBreakConfirm,
  buildRepositionDest,
  buildZipQueue,
  resetOreMinerState,
  pendingOreCount
}