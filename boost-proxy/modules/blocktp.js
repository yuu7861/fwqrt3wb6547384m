'use strict'

const IGNORE_BLOCKS = new Set([
  'minecraft:air', 'minecraft:cave_air', 'minecraft:stone', 'minecraft:dirt',
  'minecraft:grass_block', 'minecraft:bedrock', 'minecraft:water',
  'minecraft:flowing_water', 'minecraft:lava', 'minecraft:flowing_lava',
  'minecraft:deepslate', 'minecraft:tuff', 'minecraft:granite',
  'minecraft:diorite', 'minecraft:andesite', 'minecraft:sand', 'minecraft:gravel'
])

const ARRIVE_DISTANCE = 0.1
const MAX_PACKET_STEP = 3.0

function instantFlight(player, authParams, dest, rid, options = {}) {
  if (!dest) return true
  let currentX = authParams.position.x
  let currentY = authParams.position.y
  let currentZ = authParams.position.z
  let lastTickValue = typeof authParams.tick === 'bigint' ? Number(authParams.tick) : (Number(authParams.tick) || 0)
  let isFlying = true

  while (isFlying) {
    const dx = dest.x - currentX
    const dy = dest.y - currentY
    const dz = dest.z - currentZ
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (dist < ARRIVE_DISTANCE) {
      currentX = dest.x; currentY = dest.y; currentZ = dest.z; isFlying = false
    } else {
      const step = Math.min(MAX_PACKET_STEP, dist)
      const ratio = step / dist
      currentX += dx * ratio; currentY += dy * ratio; currentZ += dz * ratio
    }
    lastTickValue++
    if (isFlying) {
      player.upstream.queue('player_auth_input', {
        ...authParams,
        position: { x: currentX, y: currentY, z: currentZ },
        tick: BigInt(lastTickValue),
        delta: authParams.delta ? { x: 0, y: 0, z: 0 } : undefined
      })
    }
  }

  authParams.position.x = currentX; authParams.position.y = currentY; authParams.position.z = currentZ
  authParams.tick = BigInt(lastTickValue)
  if (authParams.delta) { authParams.delta.x = 0; authParams.delta.y = 0; authParams.delta.z = 0 }

  player.queue('move_player', {
    runtime_id: Number(rid),
    position: { x: currentX, y: currentY, z: currentZ },
    pitch: authParams.pitch || 0, yaw: authParams.yaw || 0, head_yaw: authParams.yaw || 0,
    mode: 'teleport', on_ground: false, ridden_runtime_id: 0,
    teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n
  })
  return true
}

const path = require('path')
const fs = require('fs')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

let RUNTIME_ID_TO_NAME = null
try {
  RUNTIME_ID_TO_NAME = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'block-palette.json'), 'utf8'))
} catch (e) {}

function parseChunkBlocks(player, params) {
  try {
    if (!params.payload || params.sub_chunk_count <= 0) return
    const chunkX = params.x, chunkZ = params.z, subChunkCount = params.sub_chunk_count, payload = params.payload
    let off = 0
    for (let sci = 0; sci < subChunkCount; sci++) {
      if (off >= payload.length) break
      const version = payload.readUInt8(off++)
      let layerCount = 0, subY
      if (version === 1) layerCount = 1
      else if (version === 8) layerCount = payload.readUInt8(off++)
      else if (version === 9) { layerCount = payload.readUInt8(off++); subY = payload.readInt8(off++) }
      else break

      const baseY = (subY !== undefined ? subY : (sci - 4)) * 16

      for (let i = 0; i < layerCount; i++) {
        const flags = payload.readUInt8(off++), bpb = flags >> 1, isRuntime = (flags & 1) === 1
        let indices = []
        if (bpb === 0) indices = new Array(4096).fill(0)
        else {
          const blocksPerWord = Math.floor(32 / bpb), wordCount = Math.ceil(4096 / blocksPerWord)
          const mask = (1 << bpb) - 1; let bi = 0
          for (let w = 0; w < wordCount; w++) {
            const word = payload.readUInt32LE(off); off += 4
            for (let b = 0; b < blocksPerWord && bi < 4096; b++) indices[bi++] = (word >> (bpb * b)) & mask
          }
        }
        let palSize
        if (isRuntime) {
          let value = 0, shift = 0, n = 0
          while (true) { const byte = payload.readUInt8(off + n); n++; value |= (byte & 0x7F) << shift; shift += 7; if ((byte & 0x80) === 0) break }
          palSize = value; off += n
        } else { palSize = payload.readInt32LE(off); off += 4 }

        const palette = []
        for (let p = 0; p < palSize; p++) {
          if (isRuntime) {
            let value = 0, shift = 0, n = 0
            while (true) { const byte = payload.readUInt8(off + n); n++; value |= (byte & 0x7F) << shift; shift += 7; if ((byte & 0x80) === 0) break }
            const zz = (value >>> 1) ^ -(value & 1); off += n
            palette.push(RUNTIME_ID_TO_NAME ? RUNTIME_ID_TO_NAME[zz] : 'unknown')
          } else {
            const result = require('prismarine-nbt').protos.little.parsePacketBuffer('nbt', payload.slice(off))
            try { palette.push(require('prismarine-nbt').simplify(result.data).name) } catch(e) { palette.push('unknown') }
            off += result.metadata.size
          }
        }

        if (i === 0) {
          for (let idx = 0; idx < 4096; idx++) {
            const name = palette[indices[idx]]
            if (!name || IGNORE_BLOCKS.has(name)) continue
            const lx = (idx >> 8) & 0xF, lz = (idx >> 4) & 0xF, ly = idx & 0xF
            const wx = chunkX * 16 + lx, wy = baseY + ly, wz = chunkZ * 16 + lz
            player._blockMap.set(`${wx},${wy},${wz}`, { x: wx, y: wy, z: wz, name })
          }
        }
      }
    }
  } catch (e) {}
}

module.exports = {
  name: 'BlockTP',
  description: 'Teleport to the nearest matched block',
  onPlayer(player, relay) {
    player._blockTpRid = null; player._blockTpAuth = null; player._blockMap = new Map(); player._isScanning = false
    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) { player._blockTpRid = data.params.runtime_entity_id; player._blockMap.clear() }
      if (player._isScanning && data.name === 'level_chunk' && data.params) parseChunkBlocks(player, data.params)
    })
    player.on('serverbound', (data) => { if (data.name === 'player_auth_input' && data.params?.position) player._blockTpAuth = data.params })
  },
  onEnable(relay) {
    registerCommand('scan', 'Toggle block scanning', (player) => {
      player._isScanning = !player._isScanning
      player.queue('text', { type: 'system', needs_translation: false, category: 0, message: `§eScan: ${player._isScanning ? '§aON' : '§cOFF'}`, xuid: '', platform_chat_id: '', has_filtered_message: false })
    })
    registerCommand('blocktp', 'Teleport to a block.', (player, args) => {
      const query = (args[0] || '').toLowerCase()
      if (!query || !player._blockTpAuth) return
      const pos = player._blockTpAuth.position
      let close = null, minDist = Infinity
      for (const block of player._blockMap.values()) {
        if (!block.name.includes(query)) continue
        const d = (block.x - pos.x) ** 2 + (block.y - pos.y) ** 2 + (block.z - pos.z) ** 2
        if (d < minDist) { minDist = d; close = block }
      }
      if (close) instantFlight(player, player._blockTpAuth, { x: close.x + 0.5, y: close.y + 1, z: close.z + 0.5 }, player._blockTpRid)
    })
  }
}