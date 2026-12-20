'use strict'

const path = require('path')
const fs = require('fs')
const nbt = require('prismarine-nbt')

let RUNTIME_ID_TO_NAME = null
try {
  RUNTIME_ID_TO_NAME = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'block-palette.json'), 'utf8'))
} catch (e) {}

module.exports = {
  name: 'LavaTracker',
  description: 'Tracks lava blocks in chunks',

  onPlayer(player, relay) {
    player.LavaMapNew = new Map()

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player.LavaMapNew.clear()
        return
      }
      if (data.name === 'change_dimension' || data.name === 'transfer') {
        player.LavaMapNew.clear()
        return
      }

      if (data.name === 'update_block' && data.params && data.params.position) {
        const pos = data.params.position
        const k = `${pos.x},${pos.y},${pos.z}`
        let isLava = false
        if (RUNTIME_ID_TO_NAME && RUNTIME_ID_TO_NAME[data.params.block_runtime_id]) {
          const entry = RUNTIME_ID_TO_NAME[data.params.block_runtime_id]
          const bName = typeof entry === 'string' ? entry : entry.name
          if (bName && (bName.toLowerCase().includes('lava') || bName.toLowerCase().includes('flowing_lava'))) {
            isLava = true
          }
        }
        if (isLava) {
          player.LavaMapNew.set(k, { x: pos.x, y: pos.y, z: pos.z })
        } else {
          player.LavaMapNew.delete(k)
        }
      }

      if (data.name === 'level_chunk' && data.params?.payload?.length > 10) {
        try {
          scanChunkForLava(data.params, player.LavaMapNew)
          while (player.LavaMapNew.size > 10000) {
            player.LavaMapNew.delete(player.LavaMapNew.keys().next().value)
          }
        } catch (e) {}
      }
    })
  }
}

function scanChunkForLava(params, lavaMap) {
  const subChunkCount = params.sub_chunk_count
  const payload = params.payload
  if (!payload || subChunkCount <= 0) return

  let off = 0
  const chunkX = params.x * 16
  const chunkZ = params.z * 16

  for (let sci = 0; sci < subChunkCount; sci++) {
    if (off >= payload.length) break
    const sub = parseSubChunk(payload, off)
    if (!sub) break
    off = sub.end

    const subY = sub.subY !== undefined ? sub.subY : (sci - 4)
    const chunkY = subY * 16

    if (sub.layers[0] && sub.layers[0].indices && sub.layers[0].palette) {
      const palette = sub.layers[0].palette
      const lavaIndices = new Set()
      
      for (let pi = 0; pi < palette.length; pi++) {
        if (palette[pi] && palette[pi].name) {
          const n = palette[pi].name.toLowerCase()
          if (n.includes('lava') || n.includes('flowing_lava')) {
            lavaIndices.add(pi)
          }
        }
      }

      if (lavaIndices.size > 0) {
        const indices = sub.layers[0].indices
        for (let i = 0; i < indices.length; i++) {
          if (lavaIndices.has(indices[i])) {
            const lx = (i >> 8) & 0xF
            const lz = (i >> 4) & 0xF
            const ly = i & 0xF
            const bx = chunkX + lx
            const by = chunkY + ly
            const bz = chunkZ + lz
            lavaMap.set(`${bx},${by},${bz}`, { x: bx, y: by, z: bz })
          }
        }
      }
    }
  }
}

function parseSubChunk(buf, off) {
  if (off >= buf.length) return null
  const version = buf[off++]
  let layerCount, subY
  if (version === 1) layerCount = 1
  else if (version === 8) {
    if (off >= buf.length) return null
    layerCount = buf[off++]
  } else if (version === 9) {
    if (off + 1 >= buf.length) return null
    layerCount = buf[off++]
    subY = buf.readInt8(off++)
  } else return null

  const layers = []
  for (let i = 0; i < layerCount; i++) {
    const layer = parseStorageLayer(buf, off)
    if (!layer) return null
    off = layer.end
    layers.push(layer)
  }
  return { version, subY, layers, end: off }
}

function parseStorageLayer(buf, off) {
  if (off >= buf.length) return null
  const flags = buf[off++]
  const bpb = flags >> 1
  const isRuntime = (flags & 1) === 1
  let indices

  if (bpb === 0) {
    indices = new Array(4096).fill(0)
  } else {
    const blocksPerWord = Math.floor(32 / bpb)
    const wordCount = Math.ceil(4096 / blocksPerWord)
    if (off + wordCount * 4 > buf.length) return null
    indices = new Array(4096)
    const mask = (1 << bpb) - 1
    let bi = 0
    for (let w = 0; w < wordCount; w++) {
      const word = buf.readUInt32LE(off)
      off += 4
      for (let b = 0; b < blocksPerWord && bi < 4096; b++) {
        indices[bi++] = (word >> (bpb * b)) & mask
      }
    }
  }

  let palSize
  if (isRuntime) {
    const v = readVarIntChunk(buf, off)
    if (!v) return null
    palSize = v.value
    off = v.end
  } else {
    if (off + 4 > buf.length) return null
    palSize = buf.readInt32LE(off)
    off += 4
  }

  if (palSize < 0 || palSize > 4096) return null
  const palette = []

  for (let i = 0; i < palSize; i++) {
    if (isRuntime) {
      const v = readZigzagVarintChunk(buf, off)
      if (!v) return null
      const entry = (RUNTIME_ID_TO_NAME && v.value >= 0 && v.value < RUNTIME_ID_TO_NAME.length) ? RUNTIME_ID_TO_NAME[v.value] : null
      const name = entry ? (typeof entry === 'string' ? entry : entry.name) : null
      palette.push({ name: name || ('runtime:' + v.value) })
      off = v.end
    } else {
      const entry = readNbtCompound(buf, off)
      if (!entry) return null
      palette.push(entry.block)
      off = entry.end
    }
  }

  return { bpb, isRuntime, indices, palette, end: off }
}

function readVarIntChunk(buf, off) {
  let value = 0, shift = 0, n = 0
  while (true) {
    if (off + n >= buf.length || n > 5) return null
    const byte = buf[off + n]
    n++
    value |= (byte & 0x7F) << shift
    shift += 7
    if ((byte & 0x80) === 0) break
  }
  return { value, end: off + n }
}

function readZigzagVarintChunk(buf, off) {
  const v = readVarIntChunk(buf, off)
  if (!v) return null
  return { value: (v.value >>> 1) ^ -(v.value & 1), end: v.end }
}

function readNbtCompound(buf, off) {
  try {
    const proto = nbt.protos && nbt.protos.little
    if (!proto) return null
    const slice = buf.slice(off)
    const result = proto.parsePacketBuffer('nbt', slice)
    const consumed = result && result.metadata && result.metadata.size
    if (!consumed || consumed > slice.length) return null
    let blockName = 'unknown'
    try {
      const s = nbt.simplify(result.data)
      if (s && typeof s.name === 'string') blockName = s.name
    } catch (e) {
      const root = result.data && result.data.value
      if (root && root.name && typeof root.name.value === 'string') blockName = root.name.value
    }
    return { block: { name: blockName }, end: off + consumed }
  } catch (e) { return null }
}