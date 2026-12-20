'use strict'

const { CHUNK_RADIUS, SYNC_TP_STEP } = require('./constants')

function getTpState (player) {
  if (!player._amTpState) {
    player._amTpState = {
      active: false,
      lastAuthInput: null,
      lastPos: null,
      _chunkTimer: null,
      _awaitDimPos: false,
      suppressUntil: 0
    }
  }
  return player._amTpState
}

function cancelChunkTimer (state) {
  if (state._chunkTimer) {
    clearTimeout(state._chunkTimer)
    state._chunkTimer = null
  }
}

function requestChunks (player) {
  try {
    player.upstream.queue('request_chunk_radius', { chunk_radius: CHUNK_RADIUS })
  } catch (_) {}
}

function armFallback (player, pos) {
  const state = getTpState(player)
  cancelChunkTimer(state)
  state._chunkTimer = setTimeout(() => {
    state._chunkTimer = null
    if (!state.active) return
    const base = state.lastAuthInput
    if (base) {
      try {
        player.upstream.queue('player_auth_input', {
          ...base,
          position: { x: pos.x, y: pos.y, z: pos.z },
          on_ground: true,
          delta: { x: 0, y: 0, z: 0 },
          input_data: { ...base.input_data, jumping: false, start_jumping: false }
        })
      } catch (_) {}
    }
    state.active = false
    state.suppressUntil = Date.now() + 300
  }, 400)
}

function forceChunkLoad (player, pos) {
  requestChunks(player)
  armFallback(player, pos)
}

function doSyncTP (player, from, to) {
  const state = getTpState(player)
  if (!state.lastAuthInput && from) {
    state.lastAuthInput = {
      position: { x: from.x, y: from.y, z: from.z },
      yaw: 0,
      pitch: 0,
      head_yaw: 0,
      on_ground: true,
      input_data: {}
    }
  }
  const p = state.lastAuthInput
  if (!p) return false

  state.active = true
  state.suppressUntil = 0

  const actualFrom = p.position ?? from
  const dx = to.x - actualFrom.x
  const dy = to.y - actualFrom.y
  const dz = to.z - actualFrom.z
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
  const steps = Math.max(1, Math.ceil(dist / SYNC_TP_STEP))

  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    try {
      player.upstream.queue('player_auth_input', {
        ...p,
        position: {
          x: actualFrom.x + dx * t,
          y: actualFrom.y + dy * t,
          z: actualFrom.z + dz * t
        },
        on_ground: true,
        delta: { x: 0, y: 0, z: 0 },
        input_data: {
          ...p.input_data,
          jumping: false,
          start_jumping: false,
          sprinting: false,
          sneaking: false
        }
      })
    } catch (_) {
      state.active = false
      return false
    }
  }

  state.lastPos = { x: to.x, y: to.y, z: to.z }
  player._lastPosition = { x: to.x, y: to.y, z: to.z }
  player._amPos = { x: to.x, y: to.y, z: to.z }
  if (state.lastAuthInput?.position) {
    state.lastAuthInput = {
      ...state.lastAuthInput,
      position: { x: to.x, y: to.y, z: to.z }
    }
  }
  snapClient(player, to)
  return true
}

function snapClient (player, dest) {
  const rid = player._amRid ?? player._runtimeId
  if (rid == null || !dest) return

  const state = getTpState(player)
  const base = state.lastAuthInput || {}
  const yaw = base.yaw || 0

  try {
    player.queue('move_player', {
      runtime_id: Number(rid),
      position: { x: dest.x, y: dest.y, z: dest.z },
      pitch: base.pitch || 0,
      yaw,
      head_yaw: base.head_yaw ?? yaw,
      mode: 'teleport',
      on_ground: true,
      ridden_runtime_id: 0,
      teleport: { cause: 'unknown', source_entity_type: 0 },
      tick: 0n
    })
  } catch (_) {}

  cancelChunkTimer(state)
  state.active = false
  state.suppressUntil = Date.now() + 300
}

function isTpActive (player) {
  const state = getTpState(player)
  return state.active === true || (state.suppressUntil && Date.now() < state.suppressUntil)
}

function onAuthInputTrack (player, params) {
  const state = getTpState(player)
  if (params) state.lastAuthInput = { ...params }
  if (params?.position && !state._awaitDimPos) {
    if (!state.active) {
      state.lastPos = { x: params.position.x, y: params.position.y, z: params.position.z }
      player._lastPosition = { ...state.lastPos }
      if (!player._amPos) player._amPos = { ...state.lastPos }
    }
  }
}

function onClientbound (player, data, des) {
  const state = getTpState(player)
  const n = data.name
  const p = data.params

  if (p?.position && (n === 'move_player' || n === 'correct_player_movement')) {
    const pos = p.position
    if (pos.y < 10000 && pos.y > -10000) {
      player._serverConfirmedPosition = { x: pos.x, y: pos.y, z: pos.z, at: Date.now() }
    }
  }

  if (n === 'change_dimension' || n === 'transfer') {
    cancelChunkTimer(state)
    state.active = false
    state.lastAuthInput = null
    state.lastPos = null
    state._awaitDimPos = true
    return
  }

  if (state._awaitDimPos && (n === 'respawn' || (n === 'move_player' && p?.mode === 'reset'))) {
    const pos = p?.position
    if (pos && pos.y < 10000) {
      state.lastPos = { x: pos.x, y: pos.y, z: pos.z }
      player._lastPosition = { x: pos.x, y: pos.y, z: pos.z }
      player._amPos = { x: pos.x, y: pos.y, z: pos.z }
      if (state.lastAuthInput) state.lastAuthInput = { ...state.lastAuthInput, position: { ...pos } }
      state._awaitDimPos = false
    }
    return
  }

  if (state.active && n === 'move_player' && p?.mode === 'teleport') {
    cancelChunkTimer(state)
    const pos = p.position
    if (pos) {
      state.lastPos = { x: pos.x, y: pos.y, z: pos.z }
      player._lastPosition = { x: pos.x, y: pos.y, z: pos.z }
      player._amPos = { x: pos.x, y: pos.y, z: pos.z }
    }
    state.active = false
    state.suppressUntil = Date.now() + 300
    if (des) des.canceled = false
    return
  }

  if (state.active && (n === 'move_player' || n === 'correct_player_movement')) {
    if (des) des.canceled = true
  }
}

function shouldCancelAuth (player) {
  return getTpState(player).active === true
}

function clearTpState (player) {
  const state = getTpState(player)
  cancelChunkTimer(state)
  state.active = false
  state.suppressUntil = 0
}

module.exports = {
  getTpState,
  doSyncTP,
  snapClient,
  forceChunkLoad,
  isTpActive,
  onAuthInputTrack,
  onClientbound,
  shouldCancelAuth,
  clearTpState
}