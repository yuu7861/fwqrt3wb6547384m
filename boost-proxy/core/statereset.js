'use strict'

module.exports = {
  name: 'statereset',

  onPlayer (player, relay) {
    function resetStates () {
      player._flyEnabled = false
      player._lbreachEanbled = false
      player._cflyEnabled = false
      player._cflyFlying = false
      player._cflyLandGuardUntil = 0
      player._scanning = false
      player._tpFlying = false
      player._speedEnabled = false
      player._airjumpEnabled = false
      player._phaseEnabled = false
      player._antihitEnabled = false
      player._hasteEnabled = false
      player._noslowEnabled = false
      player._nofallEnabled = false
      player._fbEnabled = false
      player._killauraEnabled = false
      player._kaGuardUntil = 0
      player._boostauraEnabled = false
      player._boostauraGuardUntil = 0
      player._spectatorEnabled = false
      player._specPhase = 'off'
      player._tpmineEnabled = false
      player._tpminePhase = 'idle'
      player._tpmineTarget = null
      player._automineEnabled = false
      
      if (player._playerTpPhase && player._playerTpPhase !== 'idle') {
        player._playerTpPhase = 'idle'
        player._playerTpTarget = null
      }
      
      player._reachActive = false
      player._infauraEnabled = false
      
      if (player._chestTpEnabled) {
        player._chestTpEnabled = false
        player._chestTpPhase = 'idle'
      }
      if (player._camtpPhase && player._camtpPhase !== 'off') {
        player._camtpPhase = 'off'
      }
      if (player._surfaceTpPhase && player._surfaceTpPhase !== 'idle') {
        player._surfaceTpPhase = 'idle'
        player._surfaceTpTarget = null
      }
      if (player._smscanPhase && player._smscanPhase !== 'idle') {
        player._smscanPhase = 'idle'
        player._smscanTarget = null
      }
      if (player._amPhase && player._amPhase !== 'idle') {
        player._amPhase = 'idle'
      }
      
      player._disablerWasFlying = false
      player._containerBurstUntil = 0
      player._chestTpGraceUntil = 0

      const rid = player._runtimeId || player._disablerRid || player._infinitereachRid || player._kaRuntimeId
      if (!rid) return

      try { player.queue('set_player_game_type', { gamemode: 'survival' }) } catch (e) {}
      try {
        player.queue('update_abilities', {
          entity_unique_id: BigInt(rid),
          permission_level: 'member',
          command_permission: 'normal',
          abilities: [{
            type: 'base',
            allowed: {
              build: true, mine: true, doors_and_switches: true, open_containers: true,
              attack_players: true, attack_mobs: true, operator_commands: false,
              teleport: false, invulnerable: false, flying: false, may_fly: false,
              instant_build: false, lightning: false, fly_speed: false, walk_speed: true,
              muted: false, world_builder: false, no_clip: false, privileged_builder: false
            },
            enabled: {
              build: true, mine: true, doors_and_switches: true, open_containers: true,
              attack_players: true, attack_mobs: true, operator_commands: false,
              teleport: false, invulnerable: false, flying: false, may_fly: false,
              instant_build: false, lightning: false, fly_speed: false, walk_speed: true,
              muted: false, world_builder: false, no_clip: false, privileged_builder: false
            },
            fly_speed: 0.05000000074505806,
            vertical_fly_speed: 0.05000000074505806,
            walk_speed: 0.10000000149011612
          }]
        })
      } catch (e) {}
    }

    player.on('clientbound', (data) => {
      if (data.name === 'respawn' || data.name === 'change_dimension' || data.name === 'transfer') {
        resetStates()
      }
      if (data.name === 'set_health' && data.params && data.params.health <= 0) {
        resetStates()
      }
      if (data.name === 'entity_event' && data.params) {
        const rid = player._runtimeId || player._disablerRid || player._infinitereachRid || player._kaRuntimeId
        if (data.params.event_id === 'death_smoke_cloud' && rid != null && String(data.params.runtime_entity_id) === String(rid)) {
          resetStates()
        }
      }
    })
  }
}