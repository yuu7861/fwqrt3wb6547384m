'use strict'

module.exports = {
  name: 'LbreachStateManager',
  description: 'Disables lbreach on death and re-enables on respawn',

  onPlayer(player) {
    player._lbreachWasEnabled = false

    player.on('clientbound', (data) => {
      const rid = String(player._disablerRid || player._runtimeId || player._kaRid)

      if (data.name === 'entity_event' && data.params) {
        if (data.params.event_id === 'death_smoke_cloud' && String(data.params.runtime_entity_id) === rid) {
          if (player._lbreachEnabled || player._infinitereachEnabled) {
            player._lbreachWasEnabled = true
            player._lbreachEnabled = false
            player._infinitereachEnabled = false
          }
        }
      }

      if (data.name === 'set_health' && data.params?.health <= 0) {
        if (player._lbreachEnabled || player._infinitereachEnabled) {
          player._lbreachWasEnabled = true
          player._lbreachEnabled = false
          player._infinitereachEnabled = false
        }
      }

      if (data.name === 'respawn' || (data.name === 'play_status' && data.params?.status === 'player_spawn')) {
        if (player._lbreachWasEnabled) {
          player._lbreachEnabled = true
          player._infinitereachEnabled = true
          player._lbreachWasEnabled = false
        }
      }
    })
  }
}