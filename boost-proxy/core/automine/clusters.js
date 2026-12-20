'use strict'

const { MIN_ORE_Y } = require('./constants')
const {
  lavaNear,
  buildSafePath,
  isClusterLavaSafe
} = require('./lava-hazards')

function sqDist (a, b) {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const dz = a.z - b.z
  return dx * dx + dy * dy + dz * dz
}

function clusterCentroid (cluster) {
  let cx = 0
  let cy = 0
  let cz = 0
  for (const o of cluster) {
    cx += o.x
    cy += o.y
    cz += o.z
  }
  const n = cluster.length
  return { x: cx / n, y: cy / n, z: cz / n }
}

function floodVein (oreMap, seed, filter) {
  const cluster = []
  const seen = new Set()
  const stack = [seed]
  seen.add(`${seed.x},${seed.y},${seed.z}`)
  while (stack.length) {
    const cur = stack.pop()
    cluster.push(cur)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dy === 0 && dz === 0) continue
          const nk = `${cur.x + dx},${cur.y + dy},${cur.z + dz}`
          if (seen.has(nk)) continue
          const n = oreMap.get(nk)
          if (!n) continue
          if (filter && !n.name.includes(filter)) continue
          seen.add(nk)
          stack.push(n)
        }
      }
    }
  }
  return cluster
}

const NEIGHBOR_OFFSETS = []
for (let dx = -1; dx <= 1; dx++) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      if (dx === 0 && dy === 0 && dz === 0) continue
      NEIGHBOR_OFFSETS.push([dx, dy, dz])
    }
  }
}

function clusterTouchesHazard (cluster, lavaMap, gravelMap) {
  if (!cluster?.length) return false
  for (const ore of cluster) {
    for (const [dx, dy, dz] of NEIGHBOR_OFFSETS) {
      const key = `${ore.x + dx},${ore.y + dy},${ore.z + dz}`
      if (lavaMap?.has(key)) return true
      if (gravelMap?.has(key)) return true
    }
  }
  return false
}

function orderRoute (points, from) {
  const remaining = points.slice()
  const route = []
  let cur = from
  while (remaining.length) {
    let bi = 0
    let bd = Infinity
    for (let i = 0; i < remaining.length; i++) {
      const d = sqDist(remaining[i], cur)
      if (d < bd) {
        bd = d
        bi = i
      }
    }
    cur = remaining.splice(bi, 1)[0]
    route.push(cur)
  }
  return route
}

function clusterTopOre (cluster) {
  let top = cluster[0]
  for (const o of cluster) {
    if (o.y > top.y) top = o
  }
  return top
}

function clusterStandPoint (cluster, centroid) {
  let bestD2 = Infinity
  let candidates = []
  for (const o of cluster) {
    const dx = o.x - centroid.x
    const dz = o.z - centroid.z
    const d2 = dx * dx + dz * dz
    if (d2 < bestD2 - 1e-6) {
      bestD2 = d2
      candidates = [o]
    } else if (Math.abs(d2 - bestD2) < 1e-6) {
      candidates.push(o)
    }
  }
  let best = candidates[0] || cluster[0]
  for (const o of candidates) {
    if (o.y > best.y) best = o
  }
  return { x: best.x, y: best.y, z: best.z }
}

function buildClusterDest (stand) {
  return {
    x: stand.x + 0.5,
    y: stand.y + 2.62,
    z: stand.z + 0.5
  }
}

function buildCentroidDest (centroid, cluster) {
  const stand = clusterStandPoint(cluster, centroid)
  return {
    x: Math.floor(centroid.x) + 0.5,
    y: stand.y + 2.62,
    z: Math.floor(centroid.z) + 0.5
  }
}

function headBlockFromPos (pos) {
  return {
    x: Math.floor(pos.x),
    y: Math.floor(pos.y + 0.5),
    z: Math.floor(pos.z)
  }
}

function headBlockFromStand (stand) {
  if (!stand) return null
  return { x: stand.x, y: stand.y + 1, z: stand.z }
}

function pickCluster (player) {
  const oreMap = player._oreMap
  if (!oreMap || oreMap.size === 0) return null
  if (!player._amRid || !player._amPos) return null

  const pos = player._amPos
  const filter = player._amFilter
  let candidates = [...oreMap.values()]
  if (filter) candidates = candidates.filter(o => o.name.includes(filter))
  if (candidates.length === 0) return null

  const lavaMap = player._amLavaMap
  const gravelMap = player._amGravelMap
  const visited = new Set()
  const clusters = []
  for (const seed of candidates) {
    const seedKey = `${seed.x},${seed.y},${seed.z}`
    if (visited.has(seedKey)) continue
    const matchKey = filter || seed.name
    const cluster = floodVein(oreMap, seed, matchKey)
    for (const o of cluster) visited.add(`${o.x},${o.y},${o.z}`)
    if (cluster.length) clusters.push(cluster)
  }

  clusters.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length
    const ca = clusterCentroid(a)
    const cb = clusterCentroid(b)
    return sqDist(pos, ca) - sqDist(pos, cb)
  })

  for (const cluster of clusters) {
    const c = clusterCentroid(cluster)
    const stand = clusterStandPoint(cluster, c)
    const dest = buildCentroidDest(c, cluster)
    if (dest.y < MIN_ORE_Y) continue
    if (clusterTouchesHazard(cluster, lavaMap, gravelMap)) continue
    if (!isClusterLavaSafe(cluster, dest, lavaMap, pos)) continue
    const path = buildSafePath(lavaMap, pos, dest)
    if (!path) continue
    return { cluster, dest, centroid: c, stand, anchor: clusterTopOre(cluster), path }
  }
  return null
}

module.exports = {
  sqDist,
  clusterCentroid,
  clusterTopOre,
  floodVein,
  pickCluster,
  clusterStandPoint,
  buildClusterDest,
  buildCentroidDest,
  headBlockFromPos,
  headBlockFromStand,
  orderRoute,
  lavaNear,
  buildSafePath,
  clusterTouchesHazard
}