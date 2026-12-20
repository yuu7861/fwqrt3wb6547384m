'use strict'

const {
  MINE_FALLBACK,
  MINE_TIMEOUT,
  TICK_MS
} = require('./constants')

function posKey (p) {
  return `${p.x},${p.y},${p.z}`
}

function newBreakSession () {
  return {
    sentAt: 0,
    breakMs: MINE_FALLBACK,
    confirmed: false,
    started: false,
    stopped: false,
    serverAck: false,
    baselineRid: null,
    lastStartResend: 0,
    retryCount: 0
  }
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

function resetBreakSession (session) {
  session.sentAt = 0
  session.breakMs = MINE_FALLBACK
  session.confirmed = false
  session.started = false
  session.stopped = false
  session.serverAck = false
  session.baselineRid = null
  session.lastStartResend = 0
}

function tickPremineBreak (player, authParams, target, face, session) {
  if (!target || !session || session.confirmed) return null

  const now = Date.now()
  const pos = {
    x: Math.floor(target.x),
    y: Math.floor(target.y),
    z: Math.floor(target.z)
  }

  if (!session.sentAt) session.sentAt = now
  const elapsed = now - session.sentAt
  const giveUp = Math.max(MINE_TIMEOUT, session.breakMs + 6000)

  if (elapsed > giveUp) {
    session.retryCount = (session.retryCount || 0) + 1
    console.log(`[AutoMine] premine retry ${session.retryCount} @ ${pos.x},${pos.y},${pos.z}`)
    resetBreakSession(session)
    session.sentAt = now
    return {
      actions: [{ action: 'abort_break', position: pos, face: face || 1 }],
      lookAt: pos
    }
  }

  if (!session.started) {
    session.started = true
    session.stopped = false
    session.lastStartResend = elapsed
    return {
      actions: [
        { action: 'start_break', position: pos, face: face || 1 },
        { action: 'crack_break', position: pos, face: face || 1 }
      ],
      lookAt: pos
    }
  }

  if (!session.serverAck) {
    if (elapsed - session.lastStartResend >= 500) {
      session.lastStartResend = elapsed
      return {
        actions: [
          { action: 'start_break', position: pos, face: face || 1 },
          { action: 'crack_break', position: pos, face: face || 1 }
        ],
        lookAt: pos
      }
    }
    return {
      actions: [{ action: 'crack_break', position: pos, face: face || 1 }],
      lookAt: pos
    }
  }

  if (!session.stopped && elapsed >= session.breakMs) {
    session.stopped = true
    return {
      actions: [
        { action: 'stop_break', position: pos, face: face || 1 },
        { action: 'crack_break', position: pos, face: face || 1 }
      ],
      lookAt: pos
    }
  }

  return {
    actions: [{ action: 'crack_break', position: pos, face: face || 1 }],
    lookAt: pos
  }
}

function injectPremineActions (player, authParams, result) {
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

function handlePremineLevelEvent (player, target, session, data) {
  if (!target || !session || session.confirmed) return
  if (!data.params?.position) return

  const pos = data.params.position
  if (target.x !== Math.floor(pos.x) ||
      target.y !== Math.floor(pos.y) ||
      target.z !== Math.floor(pos.z)) {
    return
  }

  const ev = data.params.event
  if (ev === 'block_start_break' && !session.serverAck) {
    session.serverAck = true
    const speed = Number(data.params.data) || 0
    if (speed > 0) {
      const ticks = 65535 / speed
      session.breakMs = Math.max(50, Math.min(ticks * TICK_MS, 30000))
    }
  }

  // particle_destroy alone can fire before the server clears the block — ignore for premine.
}

function handlePremineUpdateBlock (player, target, session, data) {
  if (!target || !session || session.confirmed) return
  if (data.name !== 'update_block' || !data.params?.position) return

  const pos = data.params.position
  if (target.x !== Math.floor(pos.x) ||
      target.y !== Math.floor(pos.y) ||
      target.z !== Math.floor(pos.z)) {
    return
  }

  const rid = data.params.block_runtime_id
  const k = posKey(target)
  const ore = player._oreMap?.get(k)

  if (session.baselineRid == null && rid != null && rid !== 0) {
    session.baselineRid = ore?.rid ?? rid
  }

  if (rid === 0 || rid == null) {
    session.confirmed = true
    return
  }

  if (!session.stopped) return

  const baseline = session.baselineRid ?? ore?.rid
  if (baseline != null && rid !== baseline) {
    session.confirmed = true
  }
}

module.exports = {
  newBreakSession,
  resetBreakSession,
  tickPremineBreak,
  injectPremineActions,
  handlePremineLevelEvent,
  handlePremineUpdateBlock
}