'use strict'

const { instantFlight } = require('./instant-tp')

const STEP_SIZE = 7
const TICKS_PER_STEP = 3

function droopyFlight (player, authParams, dest, rid, opts = {}) {
  return instantFlight(player, authParams, dest, rid, {
    stepSize: STEP_SIZE,
    ticksPerStep: TICKS_PER_STEP,
    arriveDistance: opts.arriveDistance !== undefined ? opts.arriveDistance : 1.5,
    keepTick: opts.keepTick,
    tickZero: opts.tickZero
  })
}

function applyTimerBypass (authParams, state) {
  if (!authParams || !state) return
  const real = authParams.ticks_alive || 0
  if (state.virtualTicks == null) state.virtualTicks = real
  if (Math.abs(state.virtualTicks - real) > 5000 && state.virtualTicks < real) {
    state.virtualTicks = real
  }
  state.virtualTicks += 3
  authParams.ticks_alive = Math.floor(state.virtualTicks)
}

module.exports = { droopyFlight, applyTimerBypass }