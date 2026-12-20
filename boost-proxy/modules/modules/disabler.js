'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

// Brief raw-passthrough burst so chest open packets keep real ticks without
// exposing movement long enough for Lifeboat AC to kick.
const CONTAINER_BURST_MS = 350
const CONTAINER_BURST_EXTEND_MS = 200

const BREAK_ACTION_RE = /break|crack|predict|abort|continue/i

function auraBurstActive (player) {
  return !!(
    (player._killauraEnabled && player._kaGuardUntil && Date.now() < player._kaGuardUntil) ||
    (player._boostauraEnabled && player._boostsuraGuardUntil && Date.now() < player._boostauraGuardUntil)
  )
}

// Modules that need auth_input tick=0 (AC bypass). Passive tweaks (haste/noslow/
// nofall/fullbright) are excluded — they don't need tick zero and must NOT
// trigger fly abilities.
function movementActive (player) {
  return !!(
    player._flyEnabled || player._cflyFlying ||
    player._speedEnabled || player._phaseEnabled || player._airjumpEnabled ||
    player._antihitEnabled ||
    auraBurstActive(player) ||
    player._spectatorEnabled || player._specPhase === 'on' || player._specPhase === 'down' ||
    player._camtpPhase === 'flying' || player._camtpPhase === 'freecam' ||
    player._playerTpPhase === 'flying' || player._playerTpPhase === 'scanning' ||
    player._tpminePhase === 'flying' ||
    (player._tpmineEnabled && player._tpminePhase && player._tpminePhase !== 'idle') ||
    player._chestTpPhase === 'flying' ||
    player._surfaceTpPhase === 'flying' ||
    player._smscanPhase === 'flying' || player._smscanPhase === 'scanning' ||
    (player._automineEnabled && player._amPhase && player._amPhase !== 'idle') ||
    player._tpFlying || player._scanning || player._reachActive || player._infauraEnabled
  )
}

// Only these should receive update_abilities with flying=true. Granting fly for
// killaura/tick-zero alone caused 24/7 flight when .fly was off.
function shouldGrantFly (player) {
  return !!(
    
    player._antihitEnabled ||
    player._spectatorEnabled || player._specPhase === 'on' || player._specPhase === 'down' ||
    player._camtpPhase === 'flying' || player._camtpPhase === 'freecam' ||
    player._playerTpPhase === 'flying' || player._playerTpPhase === 'scanning' ||
    player._surfaceTpPhase === 'flying' ||
    player._smscanPhase === 'flying' || player._smscanPhase === 'scanning'
  )
}

function isOpenBlockAction (data) {
  const ba = data.params?.block_action
  if (!Array.isArray(ba) || !ba.length) return false
  return ba.some(a => a.action && !BREAK_ACTION_RE.test(String(a.action)))
}

function isInteractionAuthInput (data) {
  const flags = data.params?.input_data
  if (flags && (
    flags.item_interact || flags.item_stack_request || flags.start_using_item ||
    flags.item_use
  )) return true
  if (data.params?.item_stack_request || data.params?.transaction) return true
  return isOpenBlockAction(data)
}

function isContainerInteraction (data) {
  if (!data || !data.params) return false
  if (data.name === 'item_stack_request') return true
  if (data.name === 'inventory_transaction') {
    const tx = data.params.transaction
    if (!tx) return false
    const type = String(tx.transaction_type || '')
    if (type === 'item_use' || type === 'item_release' || type === 'item_use_on_entity') return true
    const td = tx.transaction_data
    if (td && td.action_type && /use|click|open/i.test(String(td.action_type))) return true
  }
  if (data.name === 'player_auth_input') return isInteractionAuthInput(data)
  return false
}

function inContainerBurst (player) {
  return player._containerBurstUntil && Date.now() < player._containerBurstUntil
}

function inChestTpGrace (player) {
  return player._chestTpGraceUntil && Date.now() < player._chestTpGraceUntil
}

function inCflyLandGuard (player) {
  return player._cflyLandGuardUntil && Date.now() < player._cflyLandGuardUntil
}

function shouldBlockCorrections (player) {
  return movementActive(player) || inCflyLandGuard(player)
}

function shouldZeroTicks (player) {
  return movementActive(player) || inChestTpGrace(player) || inCflyLandGuard(player) ||
    (player._disablerEnabled && player._cflyEnabled) ||
    (player._disablerEnabled && (player._killauraEnabled || player._boostauraEnabled))
}

function armContainerBurst (player, des, extraMs = 0) {
  const until = Date.now() + CONTAINER_BURST_MS + extraMs
  if (!player._containerBurstUntil || until > player._containerBurstUntil) {
    player._containerBurstUntil = until
  }
  if (des) des._meteorRawPassthrough = true
}

module.exports = {
  name: 'Disabler',
  description: 'Disables Lifeboat AC (tick zero exploit)',
  autoEnable: true,

  onPlayer (player, relay) {
    if (player._disablerEnabled === undefined) player._disablerEnabled = true
    player._disablerRid = null

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._disablerRid = data.params.runtime_entity_id
      }
      if (data.name === 'entity_event' && data.params) {
        if (data.params.event_id === 'death_smoke_cloud' && String(data.params.runtime_entity_id) === String(player._disablerRid)) {
          disableAllMovement(player)
        }
      }
      if (data.name === 'set_health' && data.params && data.params.health <= 0) disableAllMovement(player)
      if (data.name === 'respawn') disableAllMovement(player)

      if (data.name === 'container_open' || data.name === 'inventory_content' || data.name === 'item_stack_response') {
        armContainerBurst(player, null, CONTAINER_BURST_EXTEND_MS)
      }

      if (!player._disablerEnabled) return
      if (!shouldBlockCorrections(player)) return
      if (data.name === 'correct_player_movement') {
        des.canceled = true
        return
      }
      if (data.name === 'move_player' && data.params) {
        const rid = data.params.runtime_id
        if (rid != null && player._disablerRid != null && String(rid) === String(player._disablerRid)) {
          des.canceled = true
        }
      }
    })

    player.on('serverbound', (data, des) => {
      if (!player._disablerEnabled) return

      if (isContainerInteraction(data)) {
        armContainerBurst(player, des)
        if (!shouldZeroTicks(player)) return
      }

      if (data.name !== 'player_auth_input') return

      if (isInteractionAuthInput(data)) {
        armContainerBurst(player, des)
        if (!shouldZeroTicks(player)) return
      }

      const useRealTicks = inContainerBurst(player) && !movementActive(player) &&
        !player._cflyEnabled && !inCflyLandGuard(player)

      if (useRealTicks) {
        if (des) des._meteorRawPassthrough = true
        return
      }

      if (!shouldZeroTicks(player)) {
        if (player._disablerWasFlying) {
          player._disablerWasFlying = false
          stripFlyAbilities(player)
        }
        return
      }

      data.params.tick = typeof data.params.tick === 'bigint' ? 0n : 0

      if (player._cflyFlying) {
        player._disablerWasFlying = true
        if (!player._disablerAbilitiesTick) player._disablerAbilitiesTick = 0
        player._disablerAbilitiesTick++
        if (player._disablerAbilitiesTick % 2 === 0) {
          sendKeepCfly(player)
        }
        return
      }

      if (!shouldGrantFly(player)) {
        if (player._disablerWasFlying) {
          player._disablerWasFlying = false
          stripFlyAbilities(player)
        }
        return
      }

      player._disablerWasFlying = true
      if (!player._disablerAbilitiesTick) player._disablerAbilitiesTick = 0
      player._disablerAbilitiesTick++
      if (player._disablerAbilitiesTick % 2 === 0) {
        sendGrantFly(player)
      }
    })
  },

  onEnable (relay) {
    registerCommand('disabler', 'Toggle Lifeboat AC bypass (.disabler on/off)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._disablerEnabled = true; sendMsg(player, theme.toggle('Disabler', true, '— Lifeboat AC disabled')) }
      else if (arg === 'off') {
        player._disablerEnabled = false
        player._disablerWasFlying = false
        stripFlyAbilities(player)
        sendMsg(player, theme.toggle('Disabler', false))
      }
      else sendMsg(player, theme.line('Disabler', `is ${theme.status(player._disablerEnabled)}`))
    })
  }
}

function disableAllMovement (player) {
  player._flyEnabled = false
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
  if (player._playerTpPhase && player._playerTpPhase !== 'idle') { player._playerTpPhase = 'idle'; player._playerTpTarget = null }
  player._reachActive = false
  player._infauraEnabled = false
  if (player._chestTpEnabled) { player._chestTpEnabled = false; player._chestTpPhase = 'idle' }
  if (player._camtpPhase && player._camtpPhase !== 'off') { player._camtpPhase = 'off' }
  if (player._surfaceTpPhase && player._surfaceTpPhase !== 'idle') { player._surfaceTpPhase = 'idle'; player._surfaceTpTarget = null }
  if (player._smscanPhase && player._smscanPhase !== 'idle') { player._smscanPhase = 'idle'; player._smscanTarget = null }
  if (player._amPhase && player._amPhase !== 'idle') player._amPhase = 'idle'
  player._disablerWasFlying = false
  player._containerBurstUntil = 0
  player._chestTpGraceUntil = 0
  stripFlyAbilities(player)
}

// Silver-proxy cfly keep-alive — flying on, noclip off, speed from _cflySpeed.
function sendKeepCfly (player) {
  const rid = player._runtimeId || player._disablerRid
  if (!rid) return
  const speed = player._cflySpeed || 6
  const flySpeed = speed * 0.05
  const verticalFlySpeed = Math.min(1.0, speed * 0.17)
  try {
    player.queue('update_abilities', {
      entity_unique_id: BigInt(rid),
      permission_level: 'member',
      command_permission: 'normal',
      abilities: [{
        type: 'base',
        allowed: {
          build: true, mine: true, doors_and_switches: true, open_containers: true,
          attack_players: true, attack_mobs: true, operator_commands: true,
          teleport: true, invulnerable: true, flying: true, may_fly: true,
          instant_build: true, lightning: true, fly_speed: true, walk_speed: true,
          muted: true, world_builder: true, no_clip: true, privileged_builder: true
        },
        enabled: {
          build: true, mine: true, doors_and_switches: true, open_containers: true,
          attack_players: true, attack_mobs: true, operator_commands: false,
          teleport: false, invulnerable: false, flying: true, may_fly: true,
          instant_build: false, lightning: false, fly_speed: true, walk_speed: true,
          muted: false, world_builder: false, no_clip: false, privileged_builder: false
        },
        fly_speed: flySpeed,
        vertical_fly_speed: verticalFlySpeed,
        walk_speed: 0.10000000149011612
      }]
    })
  } catch (e) {}
}

function sendGrantFly (player) {
  const rid = player._runtimeId || player._disablerRid
  if (!rid) return
  const noClip = !!player._antihitEnabled
  try {
    player.queue('update_abilities', {
      entity_unique_id: BigInt(rid),
      permission_level: 'member',
      command_permission: 'normal',
      abilities: [{
        type: 'base',
        allowed: {
          build: true, mine: true, doors_and_switches: true, open_containers: true,
          attack_players: true, attack_mobs: true, operator_commands: true,
          teleport: true, invulnerable: true, flying: true, may_fly: true,
          instant_build: true, lightning: true, fly_speed: true, walk_speed: true,
          muted: true, world_builder: true, no_clip: true, privileged_builder: true
        },
        enabled: {
          build: true, mine: true, doors_and_switches: true, open_containers: true,
          attack_players: true, attack_mobs: true, operator_commands: false,
          teleport: false, invulnerable: false, flying: true, may_fly: true,
          instant_build: false, lightning: false, fly_speed: true, walk_speed: true,
          muted: false, world_builder: false, no_clip: noClip, privileged_builder: false
        },
        fly_speed: 0.05000000074505806,
        vertical_fly_speed: 0.05000000074505806,
        walk_speed: 0.10000000149011612
      }]
    })
  } catch (e) {}
}

function stripFlyAbilities (player) {
  const rid = player._runtimeId || player._disablerRid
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

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }