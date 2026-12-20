'use strict'

const path = require('path')
const fs = require('fs')
const nbt = require('prismarine-nbt')

let RUNTIME_ID_TO_NAME = null
try {
  RUNTIME_ID_TO_NAME = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'block-palette.json'), 'utf8'))
  if (!Array.isArray(RUNTIME_ID_TO_NAME)) RUNTIME_ID_TO_NAME = null
} catch (e) { console.error('[HeadBreaker] Could not load block-palette.json:', e.message) }

const ACTION_MAP = {
  start_break: 1,
  stop_break: 2,
  crack_break: 5
}

function breakBlockLocal(player, authParams, target, face = 1, state, breakDuration = 0) {
  if (!player || !authParams || !target || !state) return false

  const now = Date.now()
  const pos = { x: Math.floor(target.x), y: Math.floor(target.y), z: Math.floor(target.z) }
  let currentActions = []

  if (!state.startedAt) {
    state.startedAt = now
    state.stoppedSent = false

    currentActions = [
      { action: 'start_break', position: pos, face },
      { action: 'crack_break', position: pos, face }
    ]
  } else if (!state.stoppedSent && (now - state.startedAt) >= breakDuration) {
    state.stoppedSent = true

    currentActions = [
      { action: 'stop_break', position: pos, face },
      { action: 'crack_break', position: pos, face }
    ]
  } else {
    currentActions = [
      { action: 'crack_break', position: pos, face }
    ]
  }

  if (authParams.position) {
    const look = lookAt(authParams.position, pos)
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

function sendPlayerAction(player, actionName, position, face = 1) {
  const actionId = ACTION_MAP[actionName]
  if (actionId === undefined) return
  try {
    player.upstream.queue('player_action', {
      runtime_entity_id: BigInt(player._hbRid || 1),
      action: actionId,
      position,
      result_position: { x: 0, y: 0, z: 0 },
      face
    })
  } catch (e) {}
}

function lookAt(playerPos, blockPos) {
  const eyeY = playerPos.y + 1.62
  const dx = (blockPos.x + 0.5) - playerPos.x
  const dy = (blockPos.y + 0.5) - eyeY
  const dz = (blockPos.z + 0.5) - playerPos.z
  const horiz = Math.sqrt(dx * dx + dz * dz)
  
  return {
    yaw: (Math.atan2(-dx, dz) * 180) / Math.PI,
    pitch: (Math.atan2(-dy, horiz) * 180) / Math.PI
  }
}

function scanChunkForBlocks(params) {
  const chunkX = params.x, chunkZ = params.z, subChunkCount = params.sub_chunk_count, payload = params.payload
  if (!payload || subChunkCount <= 0) return { blocks: [] }
  const blocks = []; let off = 0
  for (let sci = 0; sci < subChunkCount; sci++) {
    if (off >= payload.length) break
    const sub = parseSubChunk(payload, off)
    if (!sub) break
    off = sub.end
    const subY = sub.subY !== undefined ? sub.subY : (sci - 4)
    extractBlocksFromSub(sub, chunkX, chunkZ, subY, blocks)
  }
  return { blocks }
}

function extractBlocksFromSub(sub, chunkX, chunkZ, subY, blocksOut) {
  const baseY = subY * 16

  for (let layerIdx = 0; layerIdx < sub.layers.length; layerIdx++) {
    const layer = sub.layers[layerIdx]
    if (!layer || layer.indices.length !== 4096 || layer.palette.length === 0) continue

    for (let i = 0; i < 4096; i++) {
      const block = layer.palette[layer.indices[i]]
      if (!block || !block.name || block.name === 'minecraft:air' || block.name === 'minecraft:cave_air') continue
      
      const lx = (i >> 8) & 0xF, lz = (i >> 4) & 0xF, ly = i & 0xF
      const worldX = chunkX * 16 + lx
      const worldY = baseY + ly
      const worldZ = chunkZ * 16 + lz

      if (layerIdx === 0) {
        blocksOut.push({ x: worldX, y: worldY, z: worldZ })
      } 
    }
  }
}

function parseSubChunk(buf, off) {
  if (off >= buf.length) return null
  const version = buf.readUInt8(off++); let layerCount, subY
  if (version === 1) layerCount = 1
  else if (version === 8) { if (off >= buf.length) return null; layerCount = buf.readUInt8(off++) }
  else if (version === 9) { if (off + 1 >= buf.length) return null; layerCount = buf.readUInt8(off++); subY = buf.readInt8(off++) }
  else return null
  const layers = []
  for (let i = 0; i < layerCount; i++) { const layer = parseStorageLayer(buf, off); if (!layer) return null; off = layer.end; layers.push(layer) }
  return { version, subY, layers, end: off }
}

function parseStorageLayer(buf, off) {
  if (off >= buf.length) return null
  const flags = buf.readUInt8(off++), bpb = flags >> 1, isRuntime = (flags & 1) === 1
  let indices
  if (bpb === 0) { indices = new Array(4096).fill(0) }
  else {
    const blocksPerWord = Math.floor(32 / bpb), wordCount = Math.ceil(4096 / blocksPerWord)
    if (off + wordCount * 4 > buf.length) return null
    indices = new Array(4096); const mask = (1 << bpb) - 1; let bi = 0
    for (let w = 0; w < wordCount; w++) { const word = buf.readUInt32LE(off); off += 4; for (let b = 0; b < blocksPerWord && bi < 4096; b++) indices[bi++] = (word >> (bpb * b)) & mask }
  }
  let palSize
  if (isRuntime) { const v = readVarInt(buf, off); if (!v) return null; palSize = v.value; off = v.end }
  else { if (off + 4 > buf.length) return null; palSize = buf.readInt32LE(off); off += 4 }
  if (palSize < 0 || palSize > 4096) return null
  const palette = []
  for (let i = 0; i < palSize; i++) {
    if (isRuntime) {
      const v = readZigzagVarint(buf, off); if (!v) return null
      const name = (RUNTIME_ID_TO_NAME && v.value >= 0 && v.value < RUNTIME_ID_TO_NAME.length) ? RUNTIME_ID_TO_NAME[v.value] : null
      palette.push({ name: name || ('runtime:' + v.value) }); off = v.end
    } else {
      const entry = readNbtCompound(buf, off); if (!entry) return null; palette.push(entry.block); off = entry.end
    }
  }
  return { bpb, isRuntime, indices, palette, end: off }
}

function readVarInt(buf, off) { let value = 0, shift = 0, n = 0; while (true) { if (off + n >= buf.length || n > 5) return null; const byte = buf.readUInt8(off + n); n++; value |= (byte & 0x7F) << shift; shift += 7; if ((byte & 0x80) === 0) break }; return { value, end: off + n } }
function readZigzagVarint(buf, off) { const v = readVarInt(buf, off); if (!v) return null; return { value: (v.value >>> 1) ^ -(v.value & 1), end: v.end } }
function readNbtCompound(buf, off) {
  try {
    const proto = nbt.protos && nbt.protos.little; if (!proto) return null
    const slice = buf.slice(off), result = proto.parsePacketBuffer('nbt', slice)
    const consumed = result && result.metadata && result.metadata.size; if (!consumed || consumed > slice.length) return null
    let blockName = 'unknown', blockStates = {}
    try { const s = nbt.simplify(result.data); if (s && typeof s.name === 'string') blockName = s.name; if (s && s.states) blockStates = s.states } catch (e) { const root = result.data && result.data.value; if (root && root.name && typeof root.name.value === 'string') blockName = root.name.value }
    return { block: { name: blockName, states: blockStates }, end: off + consumed }
  } catch (e) { return null }
}

module.exports = {
  name: 'HeadBreaker',
  description: 'Automatically breaks any block at your head level.',

  onPlayer(player) {
    player._hbEnabled = true
    player._hbTarget = null
    player._hbFace = 1
    player._hbState = null
    player._hbRid = null
    if (!player._hbBlockMap) player._hbBlockMap = new Map()

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._hbRid = data.params.runtime_entity_id
        if (player._hbBlockMap) player._hbBlockMap.clear()
        return
      }
      if (data.name === 'change_dimension' || data.name === 'transfer') {
        if (player._hbBlockMap) player._hbBlockMap.clear()
        return
      }

      if (data.name === 'update_block' && data.params) {
        const pos = data.params.position
        if (!pos || !player._hbBlockMap) return
        const key = `${pos.x},${pos.y},${pos.z}`
        player._hbBlockMap.delete(key)
      }

      if (player._hbEnabled && data.name === 'level_chunk' && data.params) {
        try {
          const params = data.params
          if (params.payload && params.sub_chunk_count > 0) {
            const found = scanChunkForBlocks(params)
            for (const block of found.blocks) {
              const key = `${block.x},${block.y},${block.z}`
              if (!player._hbBlockMap.has(key)) {
                player._hbBlockMap.set(key, true)
                if (player._hbBlockMap.size > 5000) player._hbBlockMap.delete(player._hbBlockMap.keys().next().value)
              }
            }
          }
        } catch (e) {}
      }
    })

    player.on('serverbound', (data) => {
      if (!player._hbEnabled || !data || !data.params) return
      const p = data.params

      if (data.name === 'player_auth_input') {
        const playerPos = p.position
        if (!playerPos) return

        if (player._hbTarget) {
          const targetKey = `${player._hbTarget.x},${player._hbTarget.y},${player._hbTarget.z}`
          const finished = breakBlockLocal(
            player,
            p,
            player._hbTarget,
            player._hbFace,
            player._hbState,
            0
          )

          if (finished) {
            if (player._hbBlockMap) {
              player._hbBlockMap.delete(targetKey)
            }
            player._hbTarget = null
            player._hbState = null
          }
          return
        }

        const px = Math.floor(playerPos.x)
        const hY = Math.floor(playerPos.y + 0.5) // Standard eye/head height level
        const pz = Math.floor(playerPos.z)

        let target = null

        if (player._hbBlockMap) {
          const headKey = `${px},${hY},${pz}`
          if (player._hbBlockMap.has(headKey)) {
            target = { x: px, y: hY, z: pz }
          }
        }

        if (target) {
          player._hbTarget = target
          player._hbState = { startedAt: 0, stoppedSent: false }

          const finished = breakBlockLocal(
            player,
            p,
            player._hbTarget,
            player._hbFace,
            player._hbState,
            0
          )

          if (finished) {
            if (player._hbBlockMap) {
              const targetKey = `${player._hbTarget.x},${player._hbTarget.y},${player._hbTarget.z}`
              player._hbBlockMap.delete(targetKey)
            }
            player._hbTarget = null
            player._hbState = null
          }
        }
      }
    })
  }
}