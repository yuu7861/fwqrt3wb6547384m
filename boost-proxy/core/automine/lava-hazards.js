'use strict'

const { EYE_OFFSET } = require('./constants')

/** Blocks between player/ore and lava — fire damage reaches ~2 blocks on Lifeboat. */
const LAVA_CLEARANCE = 2

const FACE_OFFSETS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1]
]

const NEIGHBOR_OFFSETS = []
for (let dx = -1; dx <= 1; dx++) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      if (dx === 0 && dy === 0 && dz === 0) continue
      NEIGHBOR_OFFSETS.push([dx, dy, dz])
    }
  }
}

function posKey (x, y, z) {
  return `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`
}

function lavaHas (lavaMap, x, y, z) {
  if (!lavaMap?.size) return false
  return lavaMap.has(posKey(x, y, z))
}

function lavaBox (lavaMap, x, y, z, radius = LAVA_CLEARANCE) {
  if (!lavaMap?.size) return false
  const bx = Math.floor(x)
  const by = Math.floor(y)
  const bz = Math.floor(z)
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (lavaMap.has(`${bx + dx},${by + dy},${bz + dz}`)) return true
      }
    }
  }
  return false
}

/** TpMine-style path sampling with wide clearance per step. */
function lavaInPath (lavaMap, start, end, clearance = LAVA_CLEARANCE) {
  if (!lavaMap?.size || !start || !end) return false
  const dx = end.x - start.x
  const dy = end.y - start.y
  const dz = end.z - start.z
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz))) * 3)
  for (let i = 0; i <= steps; i++) {
    const r = i / steps
    const px = start.x + dx * r
    const py = start.y + dy * r
    const pz = start.z + dz * r
    if (lavaBox(lavaMap, px, py, pz, clearance)) return true
  }
  return false
}

function lavaInColumn (lavaMap, x, z, yLo, yHi, pad = LAVA_CLEARANCE) {
  if (!lavaMap?.size) return false
  const bx = Math.floor(x)
  const bz = Math.floor(z)
  const lo = Math.floor(Math.min(yLo, yHi))
  const hi = Math.ceil(Math.max(yLo, yHi))
  for (let y = lo; y <= hi; y++) {
    for (let dx = -pad; dx <= pad; dx++) {
      for (let dz = -pad; dz <= pad; dz++) {
        if (lavaMap.has(`${bx + dx},${y},${bz + dz}`)) return true
      }
    }
  }
  return false
}

function lavaNear (lavaMap, point, radius = LAVA_CLEARANCE) {
  if (!point) return false
  return lavaBox(lavaMap, point.x, point.y, point.z, radius)
}

function minerFeetY (eyeY) {
  return Math.floor(eyeY - EYE_OFFSET)
}

/** Body + footing volume at the actual mining eye position (centroid X/Z). */
function playerBodyBlocks (eyePos) {
  if (!eyePos) return []
  const bx = Math.floor(eyePos.x)
  const bz = Math.floor(eyePos.z)
  const feetY = minerFeetY(eyePos.y)
  const blocks = []
  for (let y = feetY - 2; y <= feetY + 2; y++) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        blocks.push({ x: bx + dx, y, z: bz + dz })
      }
    }
  }
  return blocks
}

function clearBlocksForEye (eyePos) {
  const bx = Math.floor(eyePos.x)
  const bz = Math.floor(eyePos.z)
  const feetY = minerFeetY(eyePos.y)
  return [
    { x: bx, y: feetY + 1, z: bz },
    { x: bx, y: feetY, z: bz }
  ]
}

function clusterTouchesLava (cluster, lavaMap, clearance = LAVA_CLEARANCE) {
  if (!cluster?.length || !lavaMap?.size) return false
  for (const ore of cluster) {
    if (lavaBox(lavaMap, ore.x, ore.y, ore.z, clearance)) return true
  }
  return false
}

/** Landing site at eye dest — matches ore-miner centroid X/Z and body height. */
function miningSiteSafe (lavaMap, eyePos) {
  if (!eyePos) return true
  if (!lavaMap?.size) return true

  for (const block of playerBodyBlocks(eyePos)) {
    if (lavaBox(lavaMap, block.x, block.y, block.z, 0)) return false
    if (lavaBox(lavaMap, block.x, block.y, block.z, 1)) return false
  }

  const feetY = minerFeetY(eyePos.y)
  if (lavaInColumn(lavaMap, eyePos.x, eyePos.z, feetY - 5, feetY + 3, LAVA_CLEARANCE)) {
    return false
  }

  for (const block of clearBlocksForEye(eyePos)) {
    if (lavaBox(lavaMap, block.x, block.y, block.z, LAVA_CLEARANCE)) return false
  }

  return true
}

function breakTargetSafe (lavaMap, x, y, z) {
  if (!lavaMap?.size) return true
  return !lavaBox(lavaMap, x, y, z, LAVA_CLEARANCE)
}

function repositionSafe (lavaMap, from, dest) {
  if (!dest) return false
  if (!lavaMap?.size) return true
  if (!miningSiteSafe(lavaMap, dest)) return false
  if (from && lavaInPath(lavaMap, from, dest)) return false
  return true
}

function pickupSpotSafe (lavaMap, spot) {
  if (!spot || !lavaMap?.size) return true
  return !lavaBox(lavaMap, spot.x, spot.y, spot.z, LAVA_CLEARANCE)
}

function isClusterLavaSafe (cluster, dest, lavaMap, startPos) {
  if (clusterTouchesLava(cluster, lavaMap)) return false
  if (!miningSiteSafe(lavaMap, dest)) return false
  if (startPos && lavaInPath(lavaMap, startPos, dest)) return false
  return true
}

function buildSafePath (lavaMap, start, dest) {
  if (!lavaInPath(lavaMap, start, dest)) {
    return [{ x: dest.x, y: dest.y, z: dest.z }]
  }
  return null
}

function lavaThreatActive (player) {
  if (!player?._automineEnabled || !player._amLavaMap?.size) return false
  const eye = player._amMineAnchor || player._amTarget || player._amPos
  if (!eye) return false
  return !miningSiteSafe(player._amLavaMap, eye)
}

module.exports = {
  LAVA_CLEARANCE,
  posKey,
  lavaHas,
  lavaBox,
  lavaNear,
  lavaInPath,
  lavaInColumn,
  clusterTouchesLava,
  miningSiteSafe,
  breakTargetSafe,
  repositionSafe,
  pickupSpotSafe,
  isClusterLavaSafe,
  buildSafePath,
  clearBlocksForEye,
  playerBodyBlocks,
  minerFeetY,
  lavaThreatActive
}