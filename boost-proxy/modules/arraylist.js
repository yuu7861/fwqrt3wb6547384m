'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')

const MODULE_FLAGS = [
  ['_flyEnabled',       'Fly'],
  ['_cflyFlying',       'CreativeFly'],
  ['_speedEnabled',     'Speed'],
  ['_killauraEnabled',  'KillAura'],
  ['_boostauraEnabled','BoostAura'],
  ['_infauraEnabled',   'InfAura'],
  ['_antihitEnabled',   'AntiHit'],
  ['_reachEnabled',     'Reach'],
  ['_antikbEnabled',    'Velocity'],
  ['_disablerEnabled',  'Disabler'],
  ['_nofallEnabled',    'NoFall'],
  ['_noslowEnabled',    'NoSlow'],
  ['_phaseEnabled',     'Phase'],
  ['_airjumpEnabled',   'AirJump'],
  ['_antivoidEnabled',  'AntiVoid'],
  ['_autohubEnabled',   'AutoHub'],
  ['_hasteEnabled',     'Haste'],
  ['_fbEnabled',        'Fullbright'],
  ['_tracersEnabled',   'Tracers'],
  ['_stashEnabled',     'StashFinder'],
  ['_chestTpEnabled',   'AutoChest'],
  ['_tpmineEnabled',    'TpMine'],
  ['_automineEnabled',  'AutoMine'],
  ['_autobreakEnabled', 'AutoBreak'],
  ['_spamEnabled',      'Spammer'],
  ['_coordleakEnabled', 'CoordLeak'],
  ['_friendsEnabled',   'Friends'],
  ['_topEnabled',       'Top'],
  ['_dupeEnabled',      'Dupe'],
  ['_camtpPhase',       'CamTP'],
  ['_playerTpPhase',    'PlayerTP'],
  ['_lookupPhase',      'Lookup'],
  ['_joinAlertEnabled', 'JoinAlert'],
  ['_pmEnabled', 'PacketMine'],
  ['_autoeatEnabled', 'AutoEat'],
  ['_lbreachEnabled', 'LbReach'],
  ['_autoswitchEnabled', 'AutoSwitch'],
  ['_disableWarningsEnabled', 'DisableWarnings'],
  ['_radarEnabled', 'Radar'],
  ['_desyncEnabled', 'Desync'],
  ['_modalertEnabled', 'ModAlert'],
  ['_triggerbotEnabled', 'TriggerBot'],
  ['_criticalsEnabled', 'Criticals'],
  ['_aimbotEnabled', 'AimBot'],
  ['_noclipEnabled', 'NoClip'],
  ['_timerEnabled', 'Timer'],
  ['_omEnabled', 'OreMiner'],
  ['_tpauraEnabled', 'TPAura'],
  ['_damageTextEnabled', 'DamageText'],
  ['_lagspoofEnabled', 'LagSpoofer'],
  ['_auraEnabled', 'KillAura'],
  ['_formBlockerEnabled', 'FormBlocker'],
  ['_disablerNewEnabled', 'NewSM'],
  ['_armorRadarEnabled', 'ArmorDetector'],
  ['_mtagsEnabled', 'MobTags'],
  ['_hbEnabled', 'AntiHBlock'],
  ['_stashTpEnabled', 'StashTP'],
  ['_godmodeEnabled', 'GodMode'],
  ['_stealerEnabled', 'ChestStealer'],
  ['_autoLogThreshold', 'AutoLog'],
  ['_antihubauraEnabled', 'HubHandler'],
  ['_tipsEnabled', 'Tips'],
  ['_infinitereachEnabled', 'KillauraReach'],
  ['_kaEnabled', 'KillAura'],
  ['_tpEnabled', 'TpAura'],
]

function sendActionBar(player, text) {
  player.queue('set_title', {
    type: 'action_bar_message',
    text,
    fade_in_time:  0,
    stay_time:     2147483647,
    fade_out_time: 0,
    xuid: '',
    platform_online_id: '',
    filtered_message: ''
  })
}

function buildHUD(player) {
  const active = []
  for (const [flag, label] of MODULE_FLAGS) {
    const val = player[flag]
    if (val === true ||
        (flag === '_camtpPhase' && val === 'freecam') ||
        (flag === '_playerTpPhase' && (val === 'flying' || val === 'scanning')) ||
        (flag === '_lookupPhase' && (val === 'scanning' || val === 'flying'))) {
      active.push(label)
    }
  }

  if (active.length === 0) return ''

  active.sort((a, b) => b.length - a.length)

  const lines = active.map(name => '§f' + name)

  return lines.join('\n')
}

module.exports = {
  name: 'Arraylist',
  description: 'Boost-themed white arraylist',

  onEnable(relay, config, logger) {
    registerCommand('arraylist', 'Arraylist.', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'off') {
        player._arraylistEnabled = false
        sendActionBar(player, ' ')
        sendMessage(player, theme.toggle('Arraylist', false))
      } else if (arg === 'on') {
        player._arraylistEnabled = true
        player._alLastText = null
        sendMessage(player, theme.toggle('Arraylist', true))
      } else {
        const state = player._arraylistEnabled !== false ? 'ON' : 'OFF'
        sendMessage(player, theme.line('Arraylist', `§7is currently §f${state}`))
      }
    })
  },

  onPlayer(player, relay, config, logger) {
    player._arraylistEnabled = true
    player._alTick   = 0
    player._alLastText = null

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input') return
      if (player._arraylistEnabled === false) return

      player._alTick++
      if (player._alTick % 2 !== 0) return

      const text = buildHUD(player)

      if (text === player._alLastText && player._alTick % 5 !== 0) return
      player._alLastText = text

      sendActionBar(player, text || ' ')
    })
  }
}