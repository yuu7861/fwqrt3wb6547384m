'use strict'

/**
 * Body-block clear (head → torso → feet) via Dani breakBlockLocal.
 * Must fully finish every body block before ore mining starts.
 */

const {
  POST_TP_BREAK_MS,
  EYE_OFFSET
} = require('./constants')
const {
  newBreakSession,
  tickPremineBreak,
  injectPremineActions,
  handlePremineLevelEvent,
  handlePremineUpdateBlock
} = require('./premine-break')

const ACTION_MAP = {
  start_break: 1,
  stop_break: 2,
  crack_break: 5
}

const BODY_RADIUS = 0.31

function posKey (p) {
  return `${p.x},${p.y},${p.z}`
}

function posKeyXYZ (x, y, z) {
  return `${x},${y},${z}`
}

function sqDistToEye (eye, x, y, z) {
  const dx = (x + 0.5) - eye.x
  const dy = (y + 0.5) - eye.y
  const dz = (z + 0.5) - eye.z
  return dx * dx + dy * dy + dz * dz
}

function playerAABB (eye) {
  return {
    minX: Math.floor(eye.x - BODY_RADIUS),
    maxX: Math.floor(eye.x + BODY_RADIUS),
    minY: Math.floor(eye.y - EYE_OFFSET),
    maxY: Math.floor(eye.y + 0.2),
    minZ: Math.floor(eye.z - BODY_RADIUS),
    maxZ: Math.floor(eye.z + BODY_RADIUS)
  }
}

function blockInAABB (x, y, z, box) {
  return x >= box.minX && x <= box.maxX &&
    y >= box.minY && y <= box.maxY &&
    z >= box.minZ && z <= box.maxZ
}

function headYLevels (eye) {
  const levels = new Set()
  levels.add(Math.floor(eye.y))
  levels.add(Math.floor(eye.y - 0.05))
  levels.add(Math.floor(eye.y + 0.05))
  return [...levels].sort((a, b) => b - a)
}

function centerBodyColumn (eye) {
  const bx = Math.floor(eye.x)
  const bz = Math.floor(eye.z)
  const headY = Math.floor(eye.y)
  const torsoY = Math.floor(eye.y - 0.81)
  const feetY = Math.floor(eye.y - EYE_OFFSET)
  return [
    { x: bx, y: headY, z: bz, label: 'head', layer: 0, dist: sqDistToEye(eye, bx, headY, bz), center: true },
    { x: bx, y: torsoY, z: bz, label: 'torso', layer: 1, dist: sqDistToEye(eye, bx, torsoY, bz), center: true },
    { x: bx, y: feetY, z: bz, label: 'feet', layer: 2, dist: sqDistToEye(eye, bx, feetY, bz), center: true }
  ]
}

function oreBlocksNearBody (player, eye) {
  const hits = []
  const seen = new Set()

  for (const pos of clusterBlocksInBody(player, eye)) {
    const k = posKey(pos)
    if (seen.has(k)) continue
    seen.add(k)
    hits.push(pos)
  }

  hits.sort((a, b) => a.layer - b.layer || a.dist - b.dist)
  return hits
}

function bodyLayersFromEye (eye) {
  return centerBodyColumn(eye)
}

function bodyPositionsFromEye (eye) {
  return bodyLayersFromEye(eye)
}

function headBlockAtEye (eye) {
  return centerBodyColumn(eye).find(p => p.label === 'head') || null
}

function clusterBlocksInBody (player, eye) {
  const cluster = player._amCluster
  if (!Array.isArray(cluster) || !cluster.length) return []
  const box = playerAABB(eye)
  const hits = []
  for (const o of cluster) {
    if (!blockInAABB(o.x, o.y, o.z, box)) continue
    const headYs = headYLevels(eye)
    let label = 'body'
    if (headYs.includes(o.y)) label = 'head'
    else if (o.y === Math.floor(eye.y - 0.81)) label = 'torso'
    else if (o.y === Math.floor(eye.y - EYE_OFFSET)) label = 'feet'
    hits.push({
      x: o.x,
      y: o.y,
      z: o.z,
      label,
      layer: label === 'head' ? 0 : label === 'torso' ? 1 : 2,
      dist: sqDistToEye(eye, o.x, o.y, o.z),
      fromCluster: true
    })
  }
  hits.sort((a, b) => a.layer - b.layer || a.dist - b.dist)
  return hits
}

function lookAt (eye, blockPos) {
  const dx = (blockPos.x + 0.5) - eye.x
  const dy = (blockPos.y + 0.5) - eye.y
  const dz = (blockPos.z + 0.5) - eye.z
  const horiz = Math.sqrt(dx * dx + dz * dz)
  return {
    yaw: (Math.atan2(-dx, dz) * 180) / Math.PI,
    pitch: (Math.atan2(-dy, horiz) * 180) / Math.PI
  }
}

function faceTowardBlock (eye, block) {
  const dx = (block.x + 0.5) - eye.x
  const dy = (block.y + 0.5) - eye.y
  const dz = (block.z + 0.5) - eye.z
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  const az = Math.abs(dz)
  if (ay >= ax && ay >= az) return dy >= 0 ? 1 : 0
  if (ax >= az) return dx >= 0 ? 4 : 5
  return dz >= 0 ? 2 : 3
}

function sendPlayerAction (player, actionName, position, face = 1) {
  const actionId = ACTION_MAP[actionName]
  if (actionId === undefined || !player.upstream) return
  try {
    player.upstream.queue('player_action', {
      runtime_entity_id: BigInt(player._amRid || 1),
      action: actionId,
      position,
      result_position: { x: 0, y: 0, z: 0 },
      face
    })
  } catch (e) {}
}

function breakBlockLocal (player, authParams, target, face, state, breakDuration = 0) {
  if (!player || !authParams || !target || !state) return false

  const now = Date.now()
  const pos = { x: Math.floor(target.x), y: Math.floor(target.y), z: Math.floor(target.z) }
  let currentActions = []

  if (state.startedAt == null) {
    state.startedAt = now
    state.stoppedSent = false
    state.lastFireAt = now
    currentActions = [
      { action: 'start_break', position: pos, face },
      { action: 'crack_break', position: pos, face }
    ]
  } else if (!state.stoppedSent && (now - state.startedAt) >= breakDuration) {
    state.stoppedSent = true
    state.lastFireAt = now
    currentActions = [
      { action: 'stop_break', position: pos, face },
      { action: 'crack_break', position: pos, face }
    ]
  } else {
    currentActions = [
      { action: 'crack_break', position: pos, face }
    ]
  }

  const eye = resolveEye(player, authParams)
  if (eye) {
    const look = lookAt(eye, pos)
    authParams.pitch = look.pitch
    authParams.yaw = look.yaw
    authParams.head_yaw = look.yaw
  }

  if (authParams.input_data && typeof authParams.input_data === 'object') {
    authParams.input_data.block_action = true
    authParams.input_data.block_breaking_delay_enabled = true
  }

  const existingActions = Array.isArray(authParams.block_action) ? authParams.block_action : []
  authParams.block_action = [...existingActions, ...currentActions]

  for (const act of currentActions) {
    sendPlayerAction(player, act.action, act.position, act.face)
  }

  return state.stoppedSent
}

function resolveEye (player, authParams) {
  return player._amMineAnchor || authParams?.position || player._amTarget || null
}

function isCenterColumn (eye, pos) {
  return pos.x === Math.floor(eye.x) && pos.z === Math.floor(eye.z)
}

function isStandOre (player, pos) {
  const stand = player._amStand
  return stand && pos.x === stand.x && pos.z === stand.z && pos.y === stand.y
}

function isPositionCleared (player, pos) {
  return player._amBodyCleared?.has(posKey(pos)) === true
}

function needsBodyBreak (player, pos, authParams) {
  if (isPositionCleared(player, pos)) return false
  if (isStandOre(player, pos)) return false

  const k = posKey(pos)
  if (player._oreMap?.has(k)) return true
  if (pos.fromCluster) return true

  const eye = resolveEye(player, authParams)
  if (!eye) return false
  // Center suffocation column: stone, diorite, andesite, deepslate, etc.
  if (isCenterColumn(eye, pos)) return true

  return false
}

function collectBodyCandidates (player, authParams) {
  const eye = resolveEye(player, authParams)
  if (!eye) return []

  const seen = new Set()
  const candidates = []

  for (const pos of oreBlocksNearBody(player, eye)) {
    const k = posKey(pos)
    if (seen.has(k)) continue
    seen.add(k)
    candidates.push(pos)
  }

  for (const pos of centerBodyColumn(eye)) {
    const k = posKey(pos)
    if (seen.has(k)) continue
    seen.add(k)
    candidates.push(pos)
  }

  candidates.sort((a, b) => a.layer - b.layer || a.dist - b.dist)
  return candidates
}

function pendingBodyCount (player, authParams) {
  let n = 0
  for (const pos of collectBodyCandidates(player, authParams)) {
    if (needsBodyBreak(player, pos, authParams)) n++
  }
  return n
}

function isBodyScanComplete (player, authParams) {
  return pendingBodyCount(player, authParams) === 0
}

function findNextBodyTarget (player, authParams) {
  const eye = resolveEye(player, authParams)
  if (!eye) return null

  for (const pos of collectBodyCandidates(player, authParams)) {
    if (!needsBodyBreak(player, pos, authParams)) continue
    const k = posKey(pos)
    return {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      label: pos.label,
      unknown: !player._oreMap?.has(k) && !pos.fromCluster
    }
  }
  return null
}

function setBodyTarget (player, target, authParams) {
  const eye = resolveEye(player, authParams)
  const state = newBreakSession()
  const k = posKey(target)
  const ore = player._oreMap?.get(k)
  if (ore?.rid != null) state.baselineRid = ore.rid

  player._amHeadTarget = target
  player._amHeadState = state
  player._amHeadFace = eye ? faceTowardBlock(eye, target) : 1
  const tag = target.unknown ? 'suffocate' : target.label
  console.log(`[AutoMine] body ${tag} @ ${target.x},${target.y},${target.z}`)
}

function markPositionCleared (player, target, reason) {
  if (!player._amBodyCleared) player._amBodyCleared = new Set()
  const k = posKey(target)
  player._amBodyCleared.add(k)
  if (player._oreMap?.has(k)) player._oreMap.delete(k)
  console.log(`[AutoMine] body ${target.label || 'block'} done (${reason}) @ ${target.x},${target.y},${target.z}`)
}

function advanceBodyTarget (player, authParams) {
  player._amHeadTarget = null
  player._amHeadState = null

  if (isBodyScanComplete(player, authParams)) {
    player._amHeadClearDone = true
    const n = player._amBodyCleared?.size || 0
    console.log(`[AutoMine] body clear complete (${n} blocks)`)
    return
  }

  const next = findNextBodyTarget(player, authParams)
  if (!next) {
    player._amHeadClearDone = true
    console.log('[AutoMine] body clear done (exhausted)')
    return
  }
  setBodyTarget(player, next, authParams)
}

function beginHeadClear (player, authParams) {
  const eye = resolveEye(player, authParams)
  if (!eye) return false

  player._amBodyCleared = new Set()
  player._amHeadTarget = null
  player._amHeadState = null
  player._amHeadClearDone = false
  player._amPostTpBreakUntil = Date.now() + POST_TP_BREAK_MS
  player._amPhase = 'headclear'
  player._amMineAnchor = { x: eye.x, y: eye.y, z: eye.z }

  const pending = pendingBodyCount(player, authParams)
  const head = headBlockAtEye(eye)
  if (head) {
    console.log(`[AutoMine] head scan @ ${head.x},${head.y},${head.z} (${pending} body blocks)`)
  }

  const target = findNextBodyTarget(player, authParams)
  if (!target) {
    player._amHeadClearDone = true
    console.log('[AutoMine] body clear done (no targets)')
    return true
  }

  setBodyTarget(player, target, authParams)
  return true
}

function runHeadClearTick (player, authParams) {
  if (player._amHeadClearDone) return { done: true }

  let target = player._amHeadTarget
  if (!target) {
    if (isBodyScanComplete(player, authParams)) {
      player._amHeadClearDone = true
      return { done: true }
    }
    target = findNextBodyTarget(player, authParams)
    if (!target) {
      player._amHeadClearDone = true
      return { done: true }
    }
    setBodyTarget(player, target, authParams)
    target = player._amHeadTarget
  }

  const state = player._amHeadState
  if (!target || !state) return null

  if (state.confirmed) {
    markPositionCleared(player, target, 'confirm')
    advanceBodyTarget(player, authParams)
    return null
  }

  const result = tickPremineBreak(player, authParams, target, player._amHeadFace, state)
  if (result) injectPremineActions(player, authParams, result)
  return null
}

function handleHeadConfirm (player, data) {
  if (player._amPhase !== 'headclear' || player._amHeadClearDone) return
  const target = player._amHeadTarget
  const state = player._amHeadState
  if (!target || !state || state.confirmed) return

  if (data.name === 'level_event') {
    handlePremineLevelEvent(player, target, state, data)
    return
  }

  if (data.name === 'update_block') {
    handlePremineUpdateBlock(player, target, state, data)
  }
}

function clearHeadState (player) {
  player._amHeadTarget = null
  player._amHeadState = null
  player._amHeadClearDone = false
  player._amBodyCleared = null
  player._amPostTpBreakUntil = 0
}

function isHeadClearDone (player) {
  if (player._amPhase !== 'headclear' || !player._amHeadClearDone) return false
  return pendingBodyCount(player, { position: player._amMineAnchor }) === 0
}

function bodySkipKeys (player) {
  const anchor = player._amMineAnchor || player._amPos
  if (!anchor) return new Set()
  const keys = new Set()
  if (player._amBodyCleared) {
    for (const k of player._amBodyCleared) keys.add(k)
  }
  for (const p of bodyLayersFromEye(anchor)) {
    if (isStandOre(player, p)) keys.add(posKey(p))
  }
  return keys
}

module.exports = {
  breakBlockLocal,
  beginHeadClear,
  runHeadClearTick,
  handleHeadConfirm,
  clearHeadState,
  isHeadClearDone,
  pendingBodyCount,
  bodyPositionsFromEye,
  bodyLayersFromEye,
  headBlockAtEye,
  playerAABB,
  bodySkipKeys
}