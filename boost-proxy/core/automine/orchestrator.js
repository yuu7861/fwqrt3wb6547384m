'use strict'

const theme = require('../theme')
const { sendMessage } = require('../../modules/chat-commands')
const { prepareInstantTp } = require('../tp-prep')
const { triggerModuleTpPulse } = require('../mod-status')
const { pickCluster, clusterCentroid } = require('./clusters')
const {
  MIN_TP_DIST,
  DEFAULT_RADIUS,
  VEIN_TIMEOUT_MS,
  MINE_TIMEOUT,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  POST_TP_BREAK_MS
} = require('./constants')
const { beginOreMining, resetOreMinerState, pendingOreCount } = require('./ore-miner')
const { initPickupQueue, clearPickupState } = require('./pickup')
const { STAGE, signalStageComplete, initStageRouter } = require('./stages')

const ORE_ALIASES = new Map([
  ['diamond', 'diamond_ore'],
  ['emerald', 'emerald_ore'],
  ['iron', 'iron_ore'],
  ['gold', 'gold_ore'],
  ['redstone', 'redstone_ore'],
  ['lapis', 'lapis_ore'],
  ['quartz', 'nether_quartz_ore'],
  ['coal', 'coal_ore'],
  ['debris', 'ancient_debris'],
  ['copper', 'copper_ore']
])

function getState (player) {
  if (!player._automineState) {
    player._automineState = {
      active: false,
      blockNames: [],
      alias: null,
      radius: DEFAULT_RADIUS,
      retryCount: 0,
      veinGen: 0,
      startTime: null
    }
  }
  return player._automineState
}

function resolveOreNames (tokens) {
  const names = []
  const aliases = []
  for (const tok of tokens) {
    const key = tok.toLowerCase()
    let resolved = ORE_ALIASES.get(key)
    if (!resolved) {
      if (key.includes('ore') || key === 'ancient_debris') resolved = key
      else resolved = key + '_ore'
    }
    const full = resolved.startsWith('minecraft:') ? resolved : `minecraft:${resolved}`
    if (!names.includes(full)) {
      names.push(full)
      aliases.push(key)
    }
  }
  return { names, alias: aliases.join(' ') }
}

function applyFilter (player, blockNames) {
  if (blockNames.length === 1) {
    player._amFilter = blockNames[0].replace('minecraft:', '')
  } else if (blockNames.length > 1) {
    player._amFilter = blockNames.map(n => n.replace('minecraft:', '')).join('|')
  } else {
    player._amFilter = null
  }
}

function pickVein (player) {
  if (!player._oreMap?.size || !player._amPos) return null

  const st = getState(player)
  const pos = player._amPos
  const minD2 = st.veinGen > 0 ? MIN_TP_DIST * MIN_TP_DIST : 0
  let best = null

  const savedFilter = player._amFilter
  if (st.blockNames.length) {
    for (const name of st.blockNames) {
      player._amFilter = name.replace('minecraft:', '')
      const chosen = pickCluster(player)
      if (!chosen) continue
      const c = clusterCentroid(chosen.cluster)
      const d2 = (c.x - pos.x) ** 2 + (c.y - pos.y) ** 2 + (c.z - pos.z) ** 2
      if (d2 < minD2) continue
      if (!best || chosen.cluster.length > best.cluster.length ||
          (chosen.cluster.length === best.cluster.length && d2 < best.d2)) {
        best = { ...chosen, d2, oreName: name }
      }
    }
    player._amFilter = savedFilter
    return best
  }

  const chosen = pickCluster(player)
  if (!chosen) return null
  const c = clusterCentroid(chosen.cluster)
  const d2 = (c.x - pos.x) ** 2 + (c.y - pos.y) ** 2 + (c.z - pos.z) ** 2
  if (d2 < minD2) return null
  return { ...chosen, d2 }
}

function fillBreakQueue () {}

function finishClusterPhase (player) {
  const st = getState(player)
  if (!st.active) return
  if (player._amPhase !== STAGE.CLUSTER) return

  if (player._amBrokenSpots?.length) {
    player._amPickupSpots = player._amBrokenSpots.map(s => ({ x: s.x, y: s.y, z: s.z }))
  } else {
    player._amPickupSpots = []
  }

  if (player._amClusterTimeout) {
    clearTimeout(player._amClusterTimeout)
    player._amClusterTimeout = null
  }
  resetOreMinerState(player)
  player._amPhase = STAGE.CLUSTER_COMPLETE
  signalStageComplete(player, STAGE.CLUSTER_COMPLETE)
}

function startPickupPhase (player) {
  const st = getState(player)
  if (!st.active) return

  if (player._amPickupEnabled === false) {
    clearPickupState(player)
    player._amCluster = []
    player._amPhase = STAGE.PICKUP_COMPLETE
    signalStageComplete(player, STAGE.PICKUP_COMPLETE)
    return
  }

  const count = initPickupQueue(player)
  if (count === 0) {
    player._amCluster = []
    player._amPhase = STAGE.PICKUP_COMPLETE
    signalStageComplete(player, STAGE.PICKUP_COMPLETE)
    return
  }

  player._amPhase = STAGE.PICKUP
  player._amCluster = []
  console.log(`[AutoMine] pickup pass: ${count} spots`)
}

function tpToVein (player, chosen) {
  const { cluster, dest, centroid } = chosen
  if (!player._amPos && !player._lastPosition) return false

  resetOreMinerState(player)
  prepareInstantTp(player, 'automine')

  player._amPhase = STAGE.FLYING
  player._amCluster = cluster
  player._amTarget = dest
  player._amStand = chosen.stand
  player._amAnchor = {
    x: chosen.stand.x,
    y: chosen.stand.y,
    z: chosen.stand.z,
    name: chosen.stand.name,
    rid: chosen.stand.rid
  }
  player._amMineAnchor = null
  player._lastVeinTpTarget = { x: dest.x, y: dest.y, z: dest.z }
  player._amPulseCount = cluster.length
  triggerModuleTpPulse(player, 'automine')

  const filterTxt = player._amFilter ? ` §8(${player._amFilter})` : ''
  sendMessage(player, theme.line('AutoMine',
    `§7→ §f${cluster.length}§7 ore${cluster.length === 1 ? '' : 's'} @ ${Math.floor(centroid.x)}, ${Math.floor(centroid.y)}, ${Math.floor(centroid.z)}${filterTxt}`))

  return true
}

function armClusterTimeout (player) {
  const st = getState(player)
  const myGen = st.veinGen
  if (player._amClusterTimeout) clearTimeout(player._amClusterTimeout)

  const tick = () => {
    if (!st.active || st.veinGen !== myGen) return
    if (player._amPhase !== STAGE.CLUSTER) return
    const pending = pendingOreCount(player)
    if (pending === 0) return
    const idle = Date.now() - (player._amLastConfirmAt || 0)
    if (idle < MINE_TIMEOUT) {
      player._amClusterTimeout = setTimeout(tick, MINE_TIMEOUT - idle + 500)
      return
    }
    console.log('[AutoMine] cluster timeout — pickup/next')
    finishClusterPhase(player)
  }

  player._amClusterTimeout = setTimeout(tick, MINE_TIMEOUT + 5000)
}

function startClusterPhase (player) {
  beginOreMining(player)
  player._amLastConfirmAt = Date.now()
  armClusterTimeout(player)
}

function doNextVein (player) {
  const st = getState(player)
  if (!st.active || !player._automineEnabled) return

  if (!player._amPos && !player._lastPosition) {
    setTimeout(() => doNextVein(player), 500)
    return
  }
  if (!player._amPos && player._lastPosition) {
    player._amPos = { ...player._lastPosition }
  }

  const chosen = pickVein(player)
  if (!chosen) {
    st.retryCount++
    const delay = Math.min(RETRY_BASE_MS * st.retryCount, RETRY_MAX_MS)
    if (st.retryCount <= 3) {
      sendMessage(player, theme.line('AutoMine', `§7no safe veins — retry in ${Math.floor(delay / 1000)}s`))
    }
    player._amPhase = STAGE.IDLE
    player._amNextAt = Date.now() + delay
    return
  }

  st.retryCount = 0
  player._amNextAt = 0

  if (!tpToVein(player, chosen)) {
    st.retryCount++
    setTimeout(() => doNextVein(player), RETRY_BASE_MS)
    return
  }

  st.veinGen++
  const myGen = st.veinGen
  setTimeout(() => {
    if (!st.active || st.veinGen !== myGen) return
    const phase = player._amPhase
    if (phase !== STAGE.FLYING && phase !== STAGE.VERIFY) return
    console.log('[AutoMine] TP/verify timeout — next')
    resetOreMinerState(player)
    doNextVein(player)
  }, VEIN_TIMEOUT_MS + POST_TP_BREAK_MS)
}

function startAutomine (player, blockNames, alias) {
  const st = getState(player)
  st.active = true
  st.blockNames = blockNames
  st.alias = alias
  st.retryCount = 0
  st.startTime = Date.now()
  player._automineEnabled = true
  player._amPickupEnabled = player._amPickupEnabled !== false
  player._amPhase = STAGE.IDLE
  player._amNextAt = 0
  applyFilter(player, blockNames)
  doNextVein(player)
}

function stopAutomine (player, reason) {
  const st = getState(player)
  st.active = false
  player._automineEnabled = false
  player._amPhase = STAGE.IDLE
  player._amTarget = null
  player._amCluster = []
  player._amNextAt = 0
  resetOreMinerState(player)
  clearPickupState(player)
  player._amAnchor = null
  if (reason) sendMessage(player, theme.toggle('AutoMine', false) + reason)
}

function initLegacyState (player) {
  initStageRouter(player)
  player._automineEnabled = false
  player._amPhase = STAGE.IDLE
  player._amFilter = null
  player._amRid = null
  player._amPos = null
  player._amPickupEnabled = true
  player._amNextAt = 0
  player._amTarget = null
  player._amAnchor = null
  player._amPickupSpots = []
  player._amPickupQueue = []
  player._amPickupTarget = null
  player._amBrokenSpots = []
  player._amQueue = []
  getState(player)
}

module.exports = {
  ORE_ALIASES,
  getState,
  resolveOreNames,
  initLegacyState,
  startAutomine,
  stopAutomine,
  doNextVein,
  finishClusterPhase,
  startPickupPhase,
  startClusterPhase,
  pickVein,
  clusterCentroid
}