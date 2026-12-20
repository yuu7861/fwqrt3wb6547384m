'use strict'

/**
 * Sends a player arm swing animation packet to the client
 * @param {Object} player - The proxy player instance
 */
function swing(player) {
  player.queue('animate', {
    action_id: 1,
    runtime_entity_id: BigInt(player._itemUserRid || player._lbreachRid || 1),
    rowing_time: 0
  })
}

module.exports = {
  swing
}