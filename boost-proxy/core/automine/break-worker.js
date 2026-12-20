'use strict'

const {
  EYE_OFFSET,
  MINE_REACH,
  MINE_TIMEOUT,
  MINE_GAP,
  MINE_FALLBACK,
  TICK_MS,
  VEIN_TIMEOUT_MS
} = require('./constants')
const { sqDist } = require('./clusters')

function posKey (x, y, z) {
  return `${x},${y},${z}`
}

function getBreakState (player) {
  if (!player._amBreakState) {
    player._amBreakState = {
      active: false,
      knownAir: new Set(),
      current: null,
      sentAt: 0,
      breakMs: MINE_FALLBACK,
      confirmed: false,
      started: false,
      stopped: false,
      serverAck: false,
      nextAt: 0,
      brokenSpots: [],
      lastConfirmAt: 0
    }
  }
  return player._amBreakState
}

function oreAt (player, x, y, z) {
  return player._oreMap?.get(posKey(x, y, z)) ?? null
}

function clusterKeySet (player) {
  const set = new Set()
  for (const o of (player._amCluster || [])) {
    set.add(posKey(o.x, o.y, o.z))
  }
  return set
}

function lavaNear (player, x, y, z) {
  const lava = player._amLavaMap
  if (!lava || lava.size === 0) return false
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (lava.has(posKey(x + dx, y + dy, z + dz))) return true
      }
    }
  }
  return false
}

function blockFeetY (pos) {
  return Math.floor(pos.y - EYE_OFFSET)
}

function blockHeadY (pos) {
  return blockFeetY(pos) + 1
}

function pickFace (block, playerPos) {
  if (!playerPos) return 1
  const dx = playerPos.x - (block.x + 0.5)
  const dy = playerPos.y - (block.y + 0.5)
  const dz = playerPos.z - (block.z + 0.5)
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  const az = Math.abs(dz)
  if (ay >= ax && ay >= az) return dy >= 0 ? 1 : 0
  if (ax >= az) return dx >= 0 ? 5 : 4
  return dz >= 0 ? 3 : 2
}

function lookAt (playerPos, block) {
  const eyeY = playerPos.y
  const dx = (block.x + 0.5) - playerPos.x
  const dy = (block.y + 0.5) - eyeY
  const dz = (block.z + 0.5) - playerPos.z
  const horiz = Math.sqrt(dx * dx + dz * dz)
  return {
    yaw: (Math.atan2(-dx, dz) * 180) / Math.PI,
    pitch: (Math.atan2(-dy, horiz) * 180) / Math.PI
  }
}

function sendPlayerAction (player, action, pos, face) {
  const map = { start_break: 1, stop_break: 2, crack_break: 5, abort_break: 3 }
  const actionId = map[action]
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

function resolveRefPos (player, authPos) {
  return player._amMineAnchor || authPos || player._lastPosition || player._amPos
}

function pendingQueue (player, state) {
  const clusterKeys = clusterKeySet(player)
  const out = []
  for (const v of (player._amBreakQueue || [])) {
    const k = posKey(v.x, v.y, v.z)
    if (!clusterKeys.has(k)) continue
    if (state.knownAir.has(k)) continue
    out.push(v)
  }
  return out
}

function syncClusterToOreMap (player) {
  if (!player._oreMap) return
  for (const o of (player._amCluster || [])) {
    const k = posKey(o.x, o.y, o.z)
    if (!player._oreMap.has(k)) {
      player._oreMap.set(k, { x: o.x, y: o.y, z: o.z, rid: o.rid, name: o.name })
    }
  }
}

function pickNextTarget (player, state, refPos) {
  const pending = pendingQueue(player, state)
  if (!pending.length) return null

  const headY = blockHeadY(refPos)
  let bestIdx = -1
  let bestDist = Infinity

  for (let i = 0; i < pending.length; i++) {
    if (Math.floor(pending[i].y) !== headY) continue
    const dist = Math.sqrt(sqDist(pending[i], refPos))
    if (dist <= MINE_REACH && dist < bestDist) {
      bestDist = dist
      bestIdx = i
    }
  }

  if (bestIdx < 0) {
    for (let i = 0; i < pending.length; i++) {
      const dist = Math.sqrt(sqDist(pending[i], refPos))
      if (dist <= MINE_REACH && dist < bestDist) {
        bestDist = dist
        bestIdx = i
      }
    }
  }

  if (bestIdx < 0) {
    let repoIdx = 0
    let repoDist = Infinity
    for (let i = 0; i < pending.length; i++) {
      const dist = Math.sqrt(sqDist(pending[i], refPos))
      if (dist < repoDist) {
        repoDist = dist
        repoIdx = i
      }
    }
    return { reposition: pending[repoIdx], dist: repoDist }
  }

  return { target: pending[bestIdx], dist: bestDist }
}

function buildRepositionDest (player, ore) {
  const anchor = player._amMineAnchor
  const stand = player._amStand
  const y = anchor?.y ?? (stand ? stand.y + EYE_OFFSET + 2 : ore.y + EYE_OFFSET + 2)
  return { x: ore.x + 0.5, y, z: ore.z + 0.5 }
}

function confirmCurrent (player, state) {
  const cur = state.current
  if (!cur) return
  const k = posKey(cur.x, cur.y, cur.z)
  state.knownAir.add(k)
  state.brokenSpots.push({ x: cur.x + 0.5, y: cur.y + 0.5, z: cur.z + 0.5 })
  player._oreMap?.delete(k)
  state.current = null
  state.breakMs = MINE_FALLBACK
  state.confirmed = false
  state.started = false
  state.stopped = false
  state.serverAck = false
  state.nextAt = Date.now() + MINE_GAP
  state.lastConfirmAt = Date.now()
  console.log(`[AutoMine] ore break confirm @ ${cur.x},${cur.y},${cur.z}`)
}

function checkClusterDone (player, state, onDone) {
  if (pendingQueue(player, state).length > 0) return false
  const total = player._amBreakQueue?.length || 0
  console.log(`[AutoMine] cluster done (${total} ores)`)
  onDone?.()
  return true
}

function runClusterBreakTick (player, authParams, onDone) {
  const state = getBreakState(player)
  if (!state.active || player._amPhase !== 'cluster') return null

  const now = Date.now()
  const cur = state.current
  const refPos = resolveRefPos(player, authParams?.position)

  if (cur) {
    const pos = { x: Math.floor(cur.x), y: Math.floor(cur.y), z: Math.floor(cur.z) }

    if (state.confirmed) {
      confirmCurrent(player, state)
      if (checkClusterDone(player, state, onDone)) return { done: true }
      return null
    }

    const elapsed = now - state.sentAt
    const giveUp = Math.max(MINE_TIMEOUT, state.breakMs + 6000)

    if (elapsed > giveUp) {
      const wasMining = state.started
      cur._retries = (cur._retries || 0) + 1
      if (cur._retries <= 2) {
        console.log(`[AutoMine] ore timeout — requeue @ ${pos.x},${pos.y},${pos.z} (${cur._retries}/2)`)
      } else {
        console.log(`[AutoMine] ore timeout — skip @ ${pos.x},${pos.y},${pos.z}`)
        state.knownAir.add(posKey(cur.x, cur.y, cur.z))
      }
      state.current = null
      state.breakMs = MINE_FALLBACK
      state.confirmed = false
      state.started = false
      state.stopped = false
      state.serverAck = false
      state.nextAt = now + MINE_GAP
      if (checkClusterDone(player, state, onDone)) return { done: true }
      return wasMining ? { actions: [{ action: 'abort_break', position: pos, face: cur.face || 1 }] } : null
    }

    if (!state.started) {
      state.started = true
      state.stopped = false
      const left = pendingQueue(player, state).length
      const tag = cur.name?.replace('minecraft:', '') || 'ore'
      console.log(`[AutoMine] mining ${tag} @ ${pos.x},${pos.y},${pos.z} (${left} left)`)
      return {
        actions: [
          { action: 'start_break', position: pos, face: cur.face || 1 },
          { action: 'crack_break', position: pos, face: cur.face || 1 }
        ],
        lookAt: { x: cur.x, y: cur.y, z: cur.z }
      }
    }

    const breakWait = Math.max(state.breakMs / 3, 250)
    if (!state.stopped && elapsed >= breakWait) {
      state.stopped = true
      return {
        actions: [
          { action: 'stop_break', position: pos, face: cur.face || 1 },
          { action: 'crack_break', position: pos, face: cur.face || 1 }
        ],
        lookAt: { x: cur.x, y: cur.y, z: cur.z }
      }
    }

    return {
      actions: [{ action: 'crack_break', position: pos, face: cur.face || 1 }],
      lookAt: { x: cur.x, y: cur.y, z: cur.z }
    }
  }

  if (now < state.nextAt) return null
  if (!refPos) return null

  const pick = pickNextTarget(player, state, refPos)
  if (!pick) {
    if (checkClusterDone(player, state, onDone)) return { done: true }
    return null
  }

  if (pick.reposition) {
    const tag = pick.reposition.name?.replace('minecraft:', '') || 'ore'
    console.log(`[AutoMine] reposition for ${tag} @ ${pick.reposition.x},${pick.reposition.y},${pick.reposition.z} (${pick.dist.toFixed(1)}m)`)
    return { reposition: pick.reposition }
  }

  const next = pick.target
  const face = pickFace(next, refPos)
  state.current = { ...next, face }
  state.breakMs = MINE_FALLBACK
  state.confirmed = false
  state.started = true
  state.stopped = false
  state.serverAck = false
  state.sentAt = now

  const pos = { x: Math.floor(next.x), y: Math.floor(next.y), z: Math.floor(next.z) }
  const tag = next.name?.replace('minecraft:', '') || 'ore'
  const left = pendingQueue(player, state).length
  console.log(`[AutoMine] mining ${tag} @ ${pos.x},${pos.y},${pos.z} (${left} left)`)

  return {
    actions: [
      { action: 'start_break', position: pos, face },
      { action: 'crack_break', position: pos, face }
    ],
    lookAt: { x: next.x, y: next.y, z: next.z }
  }
}

function injectBreakActions (player, authParams, result) {
  if (!result?.actions?.length || !authParams) return

  if (result.lookAt && authParams.position) {
    const look = lookAt(authParams.position, result.lookAt)
    authParams.pitch = look.pitch
    authParams.yaw = look.yaw
    authParams.head_yaw = look.yaw
  }

  if (authParams.input_data && typeof authParams.input_data === 'object') {
    authParams.input_data.block_action = true
    authParams.input_data.block_breaking_delay_enabled = true
  }

  const existing = Array.isArray(authParams.block_action) ? authParams.block_action : []
  authParams.block_action = [...existing, ...result.actions]

  for (const act of result.actions) {
    sendPlayerAction(player, act.action, act.position, act.face)
  }
}

function handleClusterLevelEvent (player, data) {
  const state = getBreakState(player)
  if (!state.active || player._amPhase !== 'cluster') return

  const cur = state.current
  if (!cur || !data.params?.position) return

  const pos = data.params.position
  if (cur.x !== Math.floor(pos.x) || cur.y !== Math.floor(pos.y) || cur.z !== Math.floor(pos.z)) return

  const ev = data.params.event
  if (ev === 'block_start_break' && !state.serverAck) {
    state.serverAck = true
    const speed = Number(data.params.data) || 0
    if (speed > 0) {
      const ticks = 65535 / speed
      state.breakMs = Math.max(50, Math.min(ticks * TICK_MS, 30000))
    }
  }

  if (ev === 'particle_destroy' && state.stopped) {
    state.confirmed = true
    state.knownAir.add(posKey(cur.x, cur.y, cur.z))
    player._oreMap?.delete(posKey(cur.x, cur.y, cur.z))
  }
}

function handleClusterUpdateBlock (player, params, onDone) {
  const state = getBreakState(player)
  if (!state.active || player._amPhase !== 'cluster') return
  if (!params?.position) return

  const pos = params.position
  const bx = Math.floor(pos.x)
  const by = Math.floor(pos.y)
  const bz = Math.floor(pos.z)
  const k = posKey(bx, by, bz)
  if (!queueHasPos(player, bx, by, bz)) return

  const rid = params.block_runtime_id
  const cur = state.current

  if (rid === 0 || rid == null) {
    state.knownAir.add(k)
    player._oreMap?.delete(k)
    if (cur && cur.x === bx && cur.y === by && cur.z === bz) {
      state.confirmed = true
    }
    return
  }

  if (!cur || cur.x !== bx || cur.y !== by || cur.z !== bz) return
  if (!state.stopped) return

  const oreRid = cur.rid ?? cur.id
  if (oreRid == null || rid !== oreRid) {
    state.confirmed = true
    state.knownAir.add(k)
    player._oreMap?.delete(k)
  }
}

function resetBreakForVein (player) {
  const state = getBreakState(player)
  state.active = false
  state.knownAir.clear()
  state.current = null
  state.sentAt = 0
  state.breakMs = MINE_FALLBACK
  state.confirmed = false
  state.started = false
  state.stopped = false
  state.serverAck = false
  state.nextAt = 0
  state.brokenSpots = []
  state.lastConfirmAt = 0
}

function activateMining (player) {
  syncClusterToOreMap(player)
  const state = getBreakState(player)
  const qKeys = new Set((player._amBreakQueue || []).map(v => posKey(v.x, v.y, v.z)))

  state.active = true
  state.current = null
  state.sentAt = 0
  state.breakMs = MINE_FALLBACK
  state.confirmed = false
  state.started = false
  state.stopped = false
  state.serverAck = false
  state.nextAt = 0
  state.brokenSpots = []
  state.lastConfirmAt = 0

  if (player._amBodyCleared) {
    for (const k of player._amBodyCleared) {
      if (qKeys.has(k)) state.knownAir.add(k)
    }
  }

  const pending = pendingQueue(player, state)
  console.log(`[AutoMine] ore queue: ${player._amBreakQueue?.length || 0} total, ${pending.length} to mine`)
}

function stopBreak (player) {
  const state = getBreakState(player)
  state.active = false
  state.current = null
  if (player._amBreakQueue) player._amBreakQueue.length = 0
}

function countPendingQueue (player, state) {
  return pendingQueue(player, state || getBreakState(player)).length
}

function queueHasPos (player, x, y, z) {
  const k = posKey(x, y, z)
  return (player._amBreakQueue || []).some(v => posKey(v.x, v.y, v.z) === k)
}

module.exports = {
  getBreakState,
  resetBreakForVein,
  activateMining,
  stopBreak,
  runClusterBreakTick,
  injectBreakActions,
  handleClusterLevelEvent,
  handleClusterUpdateBlock,
  lavaNear,
  queueHasPos,
  countPendingQueue,
  buildRepositionDest
}