'use strict'

const { instantFlight } = require('../instant-tp')
const { prepareInstantTp } = require('../tp-prep')

const ARRIVE_DISTANCE = 1.5

function trackPosition (player, dest) {
  player._lastPosition = { x: dest.x, y: dest.y, z: dest.z }
  player._amPos = { x: dest.x, y: dest.y, z: dest.z }
}

function amInstantFlight (player, authParams, dest) {
  if (!dest || !player._amRid || !authParams) return false
  prepareInstantTp(player, 'automine')
  instantFlight(player, authParams, dest, player._amRid, {
    arriveDistance: ARRIVE_DISTANCE,
    tickZero: true
  })
  trackPosition(player, dest)
  return true
}

function amInstantFlightDirect (player, dest) {
  const from = player._amPos || player._lastPosition
  if (!from || !dest) return false
  const params = {
    position: { x: from.x, y: from.y, z: from.z },
    yaw: 0,
    pitch: 0,
    head_yaw: 0,
    tick: 0n,
    on_ground: true,
    input_data: {}
  }
  return amInstantFlight(player, params, dest)
}

module.exports = { amInstantFlight, amInstantFlightDirect, ARRIVE_DISTANCE }