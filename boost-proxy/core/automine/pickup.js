'use strict'

const { instantFlight } = require('../instant-tp')
const { prepareInstantTp } = require('../tp-prep')
const { orderRoute } = require('./clusters')
const { pickupSpotSafe } = require('./lava-hazards')

const ARRIVE_DISTANCE = 1.5

function initPickupQueue (player) {
  const spots = player._amPickupSpots || []
  player._amPickupSpots = []
  const from = player._amPos || player._amMineAnchor || player._lastPosition
  if (!from || !spots.length) {
    player._amPickupQueue = []
    player._amPickupTarget = null
    return 0
  }

  const lavaMap = player._amLavaMap
  const safeSpots = spots
    .map(s => ({ x: s.x, y: s.y, z: s.z }))
    .filter(s => pickupSpotSafe(lavaMap, s))
  player._amPickupQueue = orderRoute(safeSpots, from)
  player._amPickupTarget = null
  return player._amPickupQueue.length
}

function runPickupTick (player, authParams) {
  if (!player._amRid || !authParams?.position) return { done: false }

  if (!player._amPickupTarget) {
    if (!player._amPickupQueue?.length) return { done: true }
    player._amPickupTarget = player._amPickupQueue.shift()
  }

  const t = player._amPickupTarget
  prepareInstantTp(player, 'automine')
  const reached = instantFlight(player, authParams, t, player._amRid, {
    arriveDistance: ARRIVE_DISTANCE,
    tickZero: true
  })

  if (reached) {
    player._amPos = { x: t.x, y: t.y, z: t.z }
    player._amPickupTarget = null
    if (!player._amPickupQueue?.length) return { done: true }
  }

  return { done: false }
}

function clearPickupState (player) {
  player._amPickupQueue = []
  player._amPickupTarget = null
  player._amPickupSpots = []
}

module.exports = {
  initPickupQueue,
  runPickupTick,
  clearPickupState
}