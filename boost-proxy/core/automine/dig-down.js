'use strict'

const {
  EYE_OFFSET,
  DIG_DOWN_DEPTH
} = require('./constants')
const {
  newBreakSession,
  tickPremineBreak,
  injectPremineActions,
  handlePremineLevelEvent,
  handlePremineUpdateBlock
} = require('./premine-break')

function posKey (p) {
  return `${p.x},${p.y},${p.z}`
}

function resolveEye (player, authParams) {
  return player._amMineAnchor || authParams?.position || player._amTarget || null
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

function digDownPositions (eye) {
  const bx = Math.floor(eye.x)
  const bz = Math.floor(eye.z)
  const feetY = Math.floor(eye.y - EYE_OFFSET)
  const out = []
  for (let i = 1; i <= DIG_DOWN_DEPTH; i++) {
    out.push({ x: bx, y: feetY - i, z: bz, label: `down-${i}` })
  }
  return out
}

function isPositionCleared (player, pos) {
  return player._amBodyCleared?.has(posKey(pos)) === true
}

function findNextDigTarget (player, authParams) {
  const eye = resolveEye(player, authParams)
  if (!eye) return null
  for (const pos of digDownPositions(eye)) {
    if (isPositionCleared(player, pos)) continue
    return pos
  }
  return null
}

function pendingDigCount (player, authParams) {
  const eye = resolveEye(player, authParams)
  if (!eye) return 0
  let n = 0
  for (const pos of digDownPositions(eye)) {
    if (!isPositionCleared(player, pos)) n++
  }
  return n
}

function markDigCleared (player, target, reason) {
  if (!player._amBodyCleared) player._amBodyCleared = new Set()
  const k = posKey(target)
  player._amBodyCleared.add(k)
  if (player._oreMap?.has(k)) player._oreMap.delete(k)
  console.log(`[AutoMine] dig ${target.label} done (${reason}) @ ${target.x},${target.y},${target.z}`)
}

function stepAnchorDown (player, authParams) {
  if (!player._amMineAnchor || !player._amRid) return

  player._amMineAnchor.y -= 1
  const dest = { ...player._amMineAnchor }
  player._amPos = { ...dest }

  if (authParams?.position) {
    authParams.position.x = dest.x
    authParams.position.y = dest.y
    authParams.position.z = dest.z
    if (authParams.delta) {
      authParams.delta.x = 0
      authParams.delta.y = 0
      authParams.delta.z = 0
    }
  }

  const movePkt = {
    runtime_id: Number(player._amRid),
    position: dest,
    pitch: authParams?.pitch || 0,
    yaw: authParams?.yaw || 0,
    head_yaw: authParams?.yaw || 0,
    mode: 'teleport',
    on_ground: true,
    ridden_runtime_id: 0,
    teleport: { cause: 'unknown', source_entity_type: 0 },
    tick: 0n
  }

  try {
    if (typeof player.write === 'function') player.write('move_player', movePkt)
    else player.queue('move_player', movePkt)
  } catch (e) {
    try { player.queue('move_player', movePkt) } catch (_) {}
  }

  console.log(`[AutoMine] dig step down @ ${dest.x},${dest.y.toFixed(2)},${dest.z}`)
}

function setDigTarget (player, target, authParams) {
  const eye = resolveEye(player, authParams)
  const state = newBreakSession()
  const k = posKey(target)
  const ore = player._oreMap?.get(k)
  if (ore?.rid != null) state.baselineRid = ore.rid

  player._amDigTarget = target
  player._amDigState = state
  player._amDigFace = eye ? faceTowardBlock(eye, target) : 0
  console.log(`[AutoMine] dig ${target.label} @ ${target.x},${target.y},${target.z}`)
}

function advanceDigTarget (player, authParams) {
  player._amDigTarget = null
  player._amDigState = null

  if (pendingDigCount(player, authParams) === 0) {
    player._amDigDownDone = true
    console.log(`[AutoMine] dig down complete (${DIG_DOWN_DEPTH} blocks)`)
    return
  }

  const next = findNextDigTarget(player, authParams)
  if (!next) {
    player._amDigDownDone = true
    return
  }
  setDigTarget(player, next, authParams)
}

function beginDigDown (player, authParams) {
  const eye = resolveEye(player, authParams)
  if (!eye) return false

  player._amDigTarget = null
  player._amDigState = null
  player._amDigDownDone = false
  player._amPhase = 'digdown'

  const pending = pendingDigCount(player, authParams)
  console.log(`[AutoMine] dig down ${DIG_DOWN_DEPTH} blocks (${pending} remaining)`)

  const target = findNextDigTarget(player, authParams)
  if (!target) {
    player._amDigDownDone = true
    return true
  }

  setDigTarget(player, target, authParams)
  return true
}

function runDigDownTick (player, authParams) {
  if (player._amDigDownDone) return { done: true }

  let target = player._amDigTarget
  if (!target) {
    if (pendingDigCount(player, authParams) === 0) {
      player._amDigDownDone = true
      return { done: true }
    }
    target = findNextDigTarget(player, authParams)
    if (!target) {
      player._amDigDownDone = true
      return { done: true }
    }
    setDigTarget(player, target, authParams)
    target = player._amDigTarget
  }

  const state = player._amDigState
  if (!target || !state) return null

  if (state.confirmed) {
    markDigCleared(player, target, 'confirm')
    stepAnchorDown(player, authParams)
    advanceDigTarget(player, authParams)
    return null
  }

  const result = tickPremineBreak(player, authParams, target, player._amDigFace, state)
  if (result) injectPremineActions(player, authParams, result)
  return null
}

function handleDigDownConfirm (player, data) {
  if (player._amPhase !== 'digdown' || player._amDigDownDone) return
  const target = player._amDigTarget
  const state = player._amDigState
  if (!target || !state || state.confirmed) return

  if (data.name === 'level_event') {
    handlePremineLevelEvent(player, target, state, data)
    return
  }

  if (data.name === 'update_block') {
    handlePremineUpdateBlock(player, target, state, data)
  }
}

function clearDigDownState (player) {
  player._amDigTarget = null
  player._amDigState = null
  player._amDigDownDone = false
}

function isDigDownDone (player) {
  if (player._amPhase !== 'digdown' || !player._amDigDownDone) return false
  return pendingDigCount(player, { position: player._amMineAnchor }) === 0
}

module.exports = {
  beginDigDown,
  runDigDownTick,
  handleDigDownConfirm,
  clearDigDownState,
  isDigDownDone
}