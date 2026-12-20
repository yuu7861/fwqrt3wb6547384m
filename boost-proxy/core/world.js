'use strict'

/**
 * World Tracker — gives the proxy full knowledge of the block world.
 *
 * Parses level_chunk + subchunk payloads (same decode as the ore scanner, but
 * keeps EVERY block, not just ores), applies live update_block changes, and
 * exposes lookups:
 *
 *   world.attach(player)               wire up packet listeners (once per join)
 *   world.getBlock(player, x,y,z)      -> 'minecraft:stone' | 'minecraft:air' | null(unknown)
 *   world.isSolid(player, x,y,z)       -> true if a non-air, non-passable block
 *   world.raycast(player, origin, dir, range) -> { x,y,z, face, name } | null
 *
 * Storage: per-player Map keyed "x,y,z" -> runtime id, plus a name lookup via
 * start_game.block_properties palette via chunk-scan. Capped so memory stays bounded around the player.
 */

const nbt = require('prismarine-nbt')
const { applyStartGamePalette, getPalette, nameFromRid: ridToName } = require('./chunk-scan')

const MAX_BLOCKS = 200000  // ~ a generous radius around the player

// Blocks you can walk/see through — treated as non-solid for raycast/targeting
const PASSABLE = new Set([
  'minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:water',
  'minecraft:flowing_water', 'minecraft:lava', 'minecraft:flowing_lava',
  'minecraft:tallgrass', 'minecraft:short_grass', 'minecraft:grass',
  'minecraft:seagrass', 'minecraft:fern', 'minecraft:large_fern',
  'minecraft:vine', 'minecraft:snow_layer'
])

function nameFromRid (player, rid) {
  return ridToName(rid, getPalette(player))
}

function key (x, y, z) { return `${x},${y},${z}` }

function attach (player) {
  if (player._worldAttached) return
  player._worldAttached = true
  player._blocks = new Map()   // "x,y,z" -> { rid, name }

  player.on('clientbound', (data) => {
    if (data.name === 'start_game' && data.params) {
      applyStartGamePalette(player, data.params)
      player._blocks.clear()
      return
    }
    if (data.name === 'change_dimension' || data.name === 'transfer') {
      player._blocks.clear()
      return
    }

    // Live single-block changes
    if (data.name === 'update_block' && data.params) {
      const p = data.params.position
      const rid = data.params.block_runtime_id
      if (p && typeof rid === 'number') {
        setBlock(player, Math.floor(p.x), Math.floor(p.y), Math.floor(p.z), rid)
      }
      return
    }

    // Full chunk
    if (data.name === 'level_chunk' && data.params) {
      const scc = data.params.sub_chunk_count
      if (player._chunkLog === undefined) player._chunkLog = 0
      if (player._chunkLog < 5) {
        console.log(`[World] level_chunk x=${data.params.x} z=${data.params.z} sub_chunk_count=${scc} payloadLen=${data.params.payload ? data.params.payload.length : 0}`)
        player._chunkLog++
      }
      try {
        if (data.params.payload && data.params.payload.length > 0 && scc !== -1) {
          const before = player._blocks.size
          ingestChunk(player, data.params)
          if (player._chunkLog <= 5) console.log(`[World] stored ${player._blocks.size - before} blocks (total ${player._blocks.size})`)
        } else if (player._chunkLog <= 5) {
          console.log(`[World] chunk has no inline payload (sub_chunk_count=${scc}) — likely subchunk-request mode`)
        }
      } catch (e) { console.log('[World] chunk parse error:', e.message) }
    }

    // Subchunk-request response (modern Bedrock streams blocks here)
    if (data.name === 'subchunk' && data.params) {
      try { ingestSubchunkPacket(player, data.params) } catch (e) {}
    }
  })
}

function setBlock (player, x, y, z, rid) {
  const name = nameFromRid(player, rid) || ('runtime:' + rid)
  player._blocks.set(key(x, y, z), { rid, name })
  // crude cap: if oversized, drop the oldest ~10%
  if (player._blocks.size > MAX_BLOCKS) {
    let drop = Math.floor(MAX_BLOCKS * 0.1)
    for (const k of player._blocks.keys()) { player._blocks.delete(k); if (--drop <= 0) break }
  }
}

function getBlock (player, x, y, z) {
  const b = player._blocks?.get(key(Math.floor(x), Math.floor(y), Math.floor(z)))
  return b ? b.name : null
}

function isSolid (player, x, y, z) {
  const name = getBlock(player, x, y, z)
  if (name === null) return false      // unknown = treat as non-solid
  if (name.startsWith('runtime:')) return false
  return !PASSABLE.has(name)
}

// Voxel raycast (DDA-ish, fixed small steps). origin {x,y,z}, dir normalized-ish.
function raycast (player, origin, dir, range) {
  const step = 0.08
  let lastKey = null
  for (let d = 0; d <= range; d += step) {
    const bx = Math.floor(origin.x + dir.x * d)
    const by = Math.floor(origin.y + dir.y * d)
    const bz = Math.floor(origin.z + dir.z * d)
    const k = key(bx, by, bz)
    if (k === lastKey) continue
    lastKey = k
    if (isSolid(player, bx, by, bz)) {
      return { x: bx, y: by, z: bz, name: getBlock(player, bx, by, bz), face: faceFromDir(dir) }
    }
  }
  return null
}

function faceFromDir (dir) {
  const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z)
  if (ay >= ax && ay >= az) return dir.y > 0 ? 0 : 1   // 0=down face, 1=up
  if (az >= ax) return dir.z > 0 ? 2 : 3               // 2=north, 3=south
  return dir.x > 0 ? 4 : 5                             // 4=west, 5=east
}

// ─── Chunk decode (all blocks) ────────────────────────────────────────────
function ingestChunk (player, params) {
  const chunkX = params.x
  const chunkZ = params.z
  const scc = params.sub_chunk_count
  const payload = params.payload
  const pal = getPalette(player)
  if (!payload || payload.length === 0 || scc === -1) return

  let off = 0
  const trySub = (sub, subY) => {
    if (!sub) return
    storeSub(player, sub, chunkX, chunkZ, subY, pal)
  }

  if (scc === -2) {
    while (off < payload.length) {
      const sub = parseSubChunk(payload, off, pal)
      if (!sub) break
      off = sub.end
      trySub(sub, sub.subY)
    }
  } else if (scc > 0) {
    for (let sci = 0; sci < scc && off < payload.length; sci++) {
      const sub = parseSubChunk(payload, off, pal)
      if (!sub) break
      off = sub.end
      trySub(sub, sub.subY !== undefined ? sub.subY : (sci - 4))
    }
  } else {
    while (off < payload.length) {
      const sub = parseSubChunk(payload, off, pal)
      if (!sub) break
      off = sub.end
      trySub(sub, sub.subY)
    }
  }
}

// ─── Subchunk-request response: each entry is one sub-chunk ────────────────
function ingestSubchunkPacket (player, params) {
  const origin = params.origin || { x: 0, y: 0, z: 0 }
  const entries = params.entries
  if (!Array.isArray(entries)) return
  let stored = 0
  for (const e of entries) {
    if (!e || !e.payload || e.payload.length === 0) continue
    if (e.result && e.result !== 'success' && e.result !== 'success_all_air') continue
    const cx = (origin.x || 0) + (e.dx || 0)
    const dySub = (origin.y || 0) + (e.dy || 0)
    const cz = (origin.z || 0) + (e.dz || 0)
    const pal = getPalette(player)
    const sub = parseSubChunk(e.payload, 0, pal)
    if (!sub) continue
    const before = player._blocks.size
    storeSub(player, sub, cx, cz, sub.subY !== undefined ? sub.subY : dySub, pal)
    stored += player._blocks.size - before
  }
  if (player._scLog === undefined) player._scLog = 0
  if (player._scLog < 5) { console.log(`[World] subchunk: ${entries.length} entries, +${stored} blocks (total ${player._blocks.size})`); player._scLog++ }
}

function storeSub (player, sub, chunkX, chunkZ, subY, blockPalette) {
  if (subY == null || subY < -4) return
  const baseY = subY * 16
  const layer = sub.layers && sub.layers[0]
  if (!layer || layer.indices.length !== 4096 || layer.palette.length === 0) return
  for (let i = 0; i < 4096; i++) {
    const block = layer.palette[layer.indices[i]]
    if (!block || !block.name) continue
    let name = block.name
    if (name.startsWith('runtime:')) {
      const rid = parseInt(name.slice(8), 10)
      if (!isNaN(rid)) name = nameFromRid(player, rid) || name
    } else if (block.rid != null && blockPalette) {
      const resolved = nameFromRid(player, block.rid)
      if (resolved) name = resolved
    }
    if (name === 'minecraft:air') continue
    const lx = (i >> 8) & 0xF, lz = (i >> 4) & 0xF, ly = i & 0xF
    const x = chunkX * 16 + lx, y = baseY + ly, z = chunkZ * 16 + lz
    player._blocks.set(key(x, y, z), { rid: block.rid || 0, name })
  }
}

function parseSubChunk (buf, off, blockPalette) {
  if (off >= buf.length) return null
  const version = buf.readUInt8(off++); let layerCount, subY
  if (version === 1) layerCount = 1
  else if (version === 8) { if (off >= buf.length) return null; layerCount = buf.readUInt8(off++) }
  else if (version === 9 || version === 10) { if (off + 1 >= buf.length) return null; layerCount = buf.readUInt8(off++); subY = buf.readInt8(off++) }
  else return null
  const layers = []
  for (let i = 0; i < layerCount; i++) { const l = parseStorageLayer(buf, off, blockPalette); if (!l) return null; off = l.end; layers.push(l) }
  return { version, subY, layers, end: off }
}

function parseStorageLayer (buf, off, blockPalette) {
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
      const name = blockPalette ? ridToName(v.value, blockPalette) : null
      palette.push({ name: name || ('runtime:' + v.value), rid: v.value }); off = v.end
    } else {
      const entry = readNbtCompound(buf, off); if (!entry) return null; palette.push(entry.block); off = entry.end
    }
  }
  return { bpb, isRuntime, indices, palette, end: off }
}

function readVarInt (buf, off) { let value = 0, shift = 0, n = 0; while (true) { if (off + n >= buf.length || n > 5) return null; const byte = buf.readUInt8(off + n); n++; value |= (byte & 0x7F) << shift; shift += 7; if ((byte & 0x80) === 0) break }; return { value, end: off + n } }
function readZigzagVarint (buf, off) { const v = readVarInt(buf, off); if (!v) return null; return { value: (v.value >>> 1) ^ -(v.value & 1), end: v.end } }

function readNbtCompound (buf, off) {
  try {
    const proto = nbt.protos && nbt.protos.little; if (!proto) return null
    const slice = buf.slice(off), result = proto.parsePacketBuffer('nbt', slice)
    const consumed = result?.metadata?.size; if (!consumed || consumed > slice.length) return null
    let blockName = 'unknown', blockStates = {}
    try { const s = nbt.simplify(result.data); if (s && typeof s.name === 'string') blockName = s.name; if (s?.states) blockStates = s.states } catch (_) { const r = result.data?.value; if (r?.name && typeof r.name.value === 'string') blockName = r.name.value }
    return { block: { name: blockName, states: blockStates }, end: off + consumed }
  } catch (_) { return null }
}

module.exports = { attach, getBlock, isSolid, raycast, nameFromRid }
