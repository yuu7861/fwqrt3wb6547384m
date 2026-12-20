'use strict'
const MIN_TP_DISTANCE = 1.5
const MAX_PACKET_STEP = 3.0
const ARRIVE_DISTANCE = 1.5
const TARGET_Y_OFFSET = 1

function startTpToNearestOre(player, authParams) {
  if (player._oreMap.size === 0) return
  const pos = authParams.position
  const filter = player._amFilter
  const visitedBlocks = new Set()
  const veins = []

  for (const ore of player._oreMap.values()) {
    if (filter && !ore.name.includes(filter)) continue
    const blockKey = `${ore.x},${ore.y},${ore.z}`
    if (visitedBlocks.has(blockKey)) continue
    const currentVein = []
    const queue = [ore]
    visitedBlocks.add(blockKey)

    while (queue.length > 0) {
      const current = queue.shift()
      currentVein.push(current)
      for (const neighbor of player._oreMap.values()) {
        if (filter && !neighbor.name.includes(filter)) continue
        const nKey = `${neighbor.x},${neighbor.y},${neighbor.z}`
        if (visitedBlocks.has(nKey)) continue
        if (Math.abs(current.x - neighbor.x) <= 1 &&
            Math.abs(current.y - neighbor.y) <= 1 &&
            Math.abs(current.z - neighbor.z) <= 1) {
          visitedBlocks.add(nKey)
          queue.push(neighbor)
        }
      }
    }
    veins.push(currentVein)
  }

  let bestVein = null
  let bestOreInVein = null
  let bestVeinSize = -1
  let bestDist = Infinity

  for (const vein of veins) {
    let closestSafeOreInVein = null
    let closestVeinDist = Infinity
    for (const ore of vein) {
      const targetX = ore.x + 0.5, targetY = ore.y + TARGET_Y_OFFSET, targetZ = ore.z + 0.5
      const txFloor = Math.floor(targetX), tyFloor = Math.floor(targetY), tzFloor = Math.floor(targetZ)

      if (player._lavaMap.has(`${txFloor},${tyFloor},${tzFloor}`) ||
          player._lavaMap.has(`${txFloor},${tyFloor + 1},${tzFloor}`) ||
          player._lavaMap.has(`${txFloor},${tyFloor - 1},${tzFloor}`)) {
        continue
      }
      if (isLavaInPath(pos, { x: targetX, y: targetY, z: targetZ }, player._lavaMap)) continue

      const dx = ore.x - pos.x, dy = ore.y - pos.y, dz = ore.z - pos.z
      const d = dx * dx + dy * dy + dz * dz
      if (d < MIN_TP_DISTANCE * MIN_TP_DISTANCE) continue
      if (d < closestVeinDist) {
        closestVeinDist = d
        closestSafeOreInVein = ore
      }
    }
    if (!closestSafeOreInVein) continue
    if (vein.length > bestVeinSize) {
      bestVeinSize = vein.length
      bestDist = closestVeinDist
      bestOreInVein = closestSafeOreInVein
      bestVein = vein
    } else if (vein.length === bestVeinSize && closestVeinDist < bestDist) {
      bestDist = closestVeinDist
      bestOreInVein = closestSafeOreInVein
      bestVein = vein
    }
  }

  if (!bestOreInVein) return
  player._amTargetPos = { x: bestOreInVein.x + 0.5, y: bestOreInVein.y + TARGET_Y_OFFSET, z: bestOreInVein.z + 0.5 }
  player._amCurrentVein = bestVein
  player._amPhase = 'tp'
}

function stepFlight(player, authParams) {
  const pos = authParams.position, dest = player._amTargetPos
  if (!dest) {
    player._amPhase = 'idle'
    return
  }

  let currentX = pos.x, currentY = pos.y, currentZ = pos.z
  let lastTickValue = authParams.tick || 0n
  const dx = dest.x - currentX, dy = dest.y - currentY, dz = dest.z - currentZ
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

  if (dist < ARRIVE_DISTANCE) {
    currentX = dest.x; currentY = dest.y; currentZ = dest.z
    player._amPhase = 'mine'
    player._amMineInit = false
  } else {
    const step = Math.min(MAX_PACKET_STEP, dist)
    const ratio = step / dist
    currentX += dx * ratio; currentY += dy * ratio; currentZ += dz * ratio
  }

  lastTickValue++

  authParams.position.x = currentX
  authParams.position.y = currentY
  authParams.position.z = currentZ
  authParams.tick = BigInt(lastTickValue)
  if (authParams.delta) { authParams.delta.x = 0; authParams.delta.y = 0; authParams.delta.z = 0 }

  player.queue('move_player', {
    runtime_id: Number(player._amRid),
    position: { x: currentX, y: currentY, z: currentZ },
    pitch: authParams.pitch || 0,
    yaw: authParams.yaw || 0,
    head_yaw: authParams.yaw || 0,
    mode: 'teleport',
    on_ground: false,
    ridden_runtime_id: 0,
    teleport: { cause: 'unknown', source_entity_type: 0 },
    tick: 0n
  })
}

function isLavaInPath(start, end, lavaMap) {
  const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz))) * 2
  for (let i = 0; i <= steps; i++) {
    const r = steps === 0 ? 0 : i / steps
    const px = Math.floor(start.x + dx * r)
    const py = Math.floor(start.y + dy * r)
    const pz = Math.floor(start.z + dz * r)
    for (let xOff = -1; xOff <= 1; xOff++) {
      for (let yOff = -1; yOff <= 1; yOff++) {
        for (let zOff = -1; zOff <= 1; zOff++) {
          if (lavaMap.has(`${px + xOff},${py + yOff},${pz + zOff}`)) return true
        }
      }
    }
  }
  return false
}

module.exports = { startTpToNearestOre, stepFlight }