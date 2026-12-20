'use strict'
const ACTION_MAP = { start_break: 1, stop_break: 2, crack_break: 5 }
const BODY_RADIUS = 0.31
const EYE_OFFSET = 1.62

function handleMinePhase(player, authParams) {
  if (!player._amMineInit) {
    player._amMineInit = true
    player._amCluster = player._amCurrentVein || []
    player._amVeinQueue = [...player._amCluster]
    player._amBodyCleared = new Set()
    player._amHeadTarget = null
    player._amHeadState = null
    player._amHeadClearDone = false
    player._amMineAnchor = { x: authParams.position.x, y: authParams.position.y, z: authParams.position.z }
    player._amPhase = 'headclear'
  }

  if (player._amPhase === 'headclear') {
    const res = runHeadClearTick(player, authParams)
    if (res && res.done) {
      player._amPhase = 'mine'
    }
  } else if (player._amPhase === 'mine') {
    const res = runVeinMineTick(player, authParams)
    if (res && res.done) {
      player._amPhase = 'idle'
    }
  }
}

function runHeadClearTick(player, authParams) {
  if (player._amHeadClearDone) return { done: true }
  let target = player._amHeadTarget
  if (!target) {
    if (pendingBodyCount(player, authParams) === 0) {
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
    player._amBodyCleared.add(`${target.x},${target.y},${target.z}`)
    player._amHeadTarget = null
    player._amHeadState = null
    return null
  }

  breakBlockLocal(player, authParams, target, player._amHeadFace, state, 150)
  return null
}

function runVeinMineTick(player, authParams) {
  if (!player._amVeinQueue || player._amVeinQueue.length === 0) return { done: true }
  let target = player._amVeinTarget
  if (!target) {
    target = player._amVeinQueue.shift()
    while (target && !player._oreMap.has(`${target.x},${target.y},${target.z}`)) {
      target = player._amVeinQueue.shift()
    }
    if (!target) return { done: true }
    player._amVeinTarget = target
    player._amVeinState = { startedAt: null, stoppedSent: false }
    player._amVeinFace = 1
  }
  const state = player._amVeinState
  if (state.confirmed || !player._oreMap.has(`${target.x},${target.y},${target.z}`)) {
    player._amVeinTarget = null
    player._amVeinState = null
    return null
  }
  breakBlockLocal(player, authParams, target, player._amVeinFace, state, 150)
  return null
}

function handleUpdateBlock(player, key) {
  if (player._amHeadTarget && `${player._amHeadTarget.x},${player._amHeadTarget.y},${player._amHeadTarget.z}` === key) {
    if (player._amHeadState) player._amHeadState.confirmed = true
  }
  if (player._amVeinTarget && `${player._amVeinTarget.x},${player._amVeinTarget.y},${player._amVeinTarget.z}` === key) {
    if (player._amVeinState) player._amVeinState.confirmed = true
  }
}

function handleLevelEvent(player, params) {
  if (params.event_id === 'particle_destroy_block') {
    const key = `${Math.floor(params.position.x)},${Math.floor(params.position.y)},${Math.floor(params.position.z)}`
    handleUpdateBlock(player, key)
  }
}

function sqDistToEye(eye, x, y, z) {
  const dx = (x + 0.5) - eye.x, dy = (y + 0.5) - eye.y, dz = (z + 0.5) - eye.z
  return dx * dx + dy * dy + dz * dz
}

function playerAABB(eye) {
  return {
    minX: Math.floor(eye.x - BODY_RADIUS), maxX: Math.floor(eye.x + BODY_RADIUS),
    minY: Math.floor(eye.y - EYE_OFFSET), maxY: Math.floor(eye.y + 0.2),
    minZ: Math.floor(eye.z - BODY_RADIUS), maxZ: Math.floor(eye.z + BODY_RADIUS)
  }
}

function blockInAABB(x, y, z, box) {
  return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && z >= box.minZ && z <= box.maxZ
}

function centerBodyColumn(eye) {
  const bx = Math.floor(eye.x), bz = Math.floor(eye.z), headY = Math.floor(eye.y), torsoY = Math.floor(eye.y - 0.81), feetY = Math.floor(eye.y - EYE_OFFSET)
  return [
    { x: bx, y: headY, z: bz, label: 'head', layer: 0, dist: sqDistToEye(eye, bx, headY, bz) },
    { x: bx, y: torsoY, z: bz, label: 'torso', layer: 1, dist: sqDistToEye(eye, bx, torsoY, bz) },
    { x: bx, y: feetY, z: bz, label: 'feet', layer: 2, dist: sqDistToEye(eye, bx, feetY, bz) }
  ]
}

function clusterBlocksInBody(player, eye) {
  const cluster = player._amCluster
  if (!Array.isArray(cluster) || !cluster.length) return []
  const box = playerAABB(eye)
  const hits = []
  for (const o of cluster) {
    if (!blockInAABB(o.x, o.y, o.z, box)) continue
    const headYs = [Math.floor(eye.y), Math.floor(eye.y - 0.05), Math.floor(eye.y + 0.05)]
    let label = 'body', layer = 2
    if (headYs.includes(o.y)) { label = 'head'; layer = 0 }
    else if (o.y === Math.floor(eye.y - 0.81)) { label = 'torso'; layer = 1 }
    else if (o.y === Math.floor(eye.y - EYE_OFFSET)) { label = 'feet'; layer = 2 }
    hits.push({ x: o.x, y: o.y, z: o.z, label, layer, dist: sqDistToEye(eye, o.x, o.y, o.z), fromCluster: true })
  }
  return hits
}

function collectBodyCandidates(player, authParams) {
  const eye = player._amMineAnchor
  if (!eye) return []
  const seen = new Set(), candidates = []
  for (const pos of clusterBlocksInBody(player, eye)) {
    const k = `${pos.x},${pos.y},${pos.z}`
    if (seen.has(k)) continue
    seen.add(k)
    candidates.push(pos)
  }
  for (const pos of centerBodyColumn(eye)) {
    const k = `${pos.x},${pos.y},${pos.z}`
    if (seen.has(k)) continue
    seen.add(k)
    candidates.push(pos)
  }
  candidates.sort((a, b) => a.layer - b.layer || a.dist - b.dist)
  return candidates
}

function needsBodyBreak(player, pos) {
  if (player._amBodyCleared && player._amBodyCleared.has(`${pos.x},${pos.y},${pos.z}`)) return false
  const k = `${pos.x},${pos.y},${pos.z}`
  if (player._oreMap && player._oreMap.has(k)) return true
  if (pos.fromCluster) return true
  const eye = player._amMineAnchor
  if (!eye) return false
  if (pos.x === Math.floor(eye.x) && pos.z === Math.floor(eye.z)) return true
  return false
}

function pendingBodyCount(player, authParams) {
  let n = 0
  for (const pos of collectBodyCandidates(player, authParams)) {
    if (needsBodyBreak(player, pos)) n++
  }
  return n
}

function findNextBodyTarget(player, authParams) {
  for (const pos of collectBodyCandidates(player, authParams)) {
    if (!needsBodyBreak(player, pos)) continue
    return { x: pos.x, y: pos.y, z: pos.z, label: pos.label }
  }
  return null
}

function setBodyTarget(player, target, authParams) {
  player._amHeadTarget = target
  player._amHeadState = { startedAt: null, stoppedSent: false }
  player._amHeadFace = 1
}

function lookAt(eye, blockPos) {
  const dx = (blockPos.x + 0.5) - eye.x, dy = (blockPos.y + 0.5) - eye.y, dz = (blockPos.z + 0.5) - eye.z
  const horiz = Math.sqrt(dx * dx + dz * dz)
  return { yaw: (Math.atan2(-dx, dz) * 180) / Math.PI, pitch: (Math.atan2(-dy, horiz) * 180) / Math.PI }
}

function breakBlockLocal(player, authParams, target, face, state, breakDuration) {
  const now = Date.now()
  const pos = { x: Math.floor(target.x), y: Math.floor(target.y), z: Math.floor(target.z) }
  let currentActions = []
  if (state.startedAt == null) {
    state.startedAt = now
    state.stoppedSent = false
    currentActions = [{ action: 'start_break', position: pos, face }, { action: 'crack_break', position: pos, face }]
  } else if (!state.stoppedSent && (now - state.startedAt) >= breakDuration) {
    state.stoppedSent = true
    currentActions = [{ action: 'stop_break', position: pos, face }, { action: 'crack_break', position: pos, face }]
  } else {
    currentActions = [{ action: 'crack_break', position: pos, face }]
  }

  const eye = player._amMineAnchor || authParams.position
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
    if (player.upstream) {
      player.upstream.queue('player_action', {
        runtime_entity_id: BigInt(player._amRid || 1),
        action: ACTION_MAP[act.action], position: act.position, result_position: { x: 0, y: 0, z: 0 }, face: act.face
      })
    }
  }
  return state.stoppedSent
}

module.exports = { handleMinePhase, handleLevelEvent, handleUpdateBlock }