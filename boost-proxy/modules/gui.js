'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')

const MODULE_FLAGS = [
  ['_flyEnabled',       'Fly'],
  ['_cflyFlying',       'CreativeFly'],
  ['_speedEnabled',     'Speed'],
  ['_killauraEnabled',  'KillAura'],
  ['_boostauraEnabled', 'BoostAura'],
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
  ['_chestTpEnabled',   'ChestTP'],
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
  ['_pmEnabled',        'PacketMine'],
  ['_autoeatEnabled',   'AutoEat'],
  ['_lbreachEnabled',   'LbReach'],
  ['_autoswitchEnabled','AutoSwitch'],
  ['_disableWarningsEnabled', 'DisableWarnings'],
  ['_radarEnabled',     'Radar'],
  ['_desyncEnabled',    'Desync'],
  ['_modalertEnabled',  'ModAlert'],
  ['_triggerbotEnabled','TriggerBot'],
  ['_criticalsEnabled', 'Criticals'],
  ['_aimbotEnabled',    'AimBot'],
  ['_noclipEnabled',    'NoClip'],
  ['_timerEnabled',     'Timer'],
  ['_omEnabled',        'OreMiner'],
  ['_tpauraEnabled',    'TPAura'],
  ['_damageTextEnabled','DamageText'],
  ['_lagspoofEnabled',  'LagSpoofer'],
  ['_auraEnabled',      'KillAura'],
  ['_formBlockerEnabled','FormBlocker'],
  ['_disablerNewEnabled','NewSM'],
  ['_armorRadarEnabled','ArmorDetector'],
  ['_mtagsEnabled',     'MobTags'],
  ['_hbEnabled',        'AntiHBlock'],
  ['_stashTpEnabled',   'StashTP'],
  ['_godmodeEnabled',   'GodMode'],
  ['_stealerEnabled',   'ChestStealer'],
  ['_autoLogThreshold', 'AutoLog']
]

const MAIN_FORM_ID = 88888
const SEARCH_FORM_ID = 88889

function sendGUI(player) {
  const query = (player._guiSearchQuery || '').toLowerCase()
  const filtered = []
  
  for (let i = 0; i < MODULE_FLAGS.length; i++) {
    const [flag, label] = MODULE_FLAGS[i]
    if (!query || label.toLowerCase().includes(query)) {
      filtered.push({ flag, label })
    }
  }

  const buttons = []
  if (player._guiSearchQuery) {
    buttons.push({ text: `§c[Clear Filter: "${player._guiSearchQuery}"]` })
  } else {
    buttons.push({ text: '§e[Search Modules]' })
  }

  filtered.forEach(item => {
    let state = false
    const val = player[item.flag]
    if (val === true || val === 'freecam' || val === 'flying' || val === 'scanning') {
      state = true
    }
    buttons.push({ text: `${item.label}\n${state ? '§a[ON]' : '§c[OFF]'}` })
  })

  player._guiFilteredMap = filtered

  player.queue('modal_form_request', {
    form_id: MAIN_FORM_ID,
    id: MAIN_FORM_ID,
    data: JSON.stringify({
      type: 'form',
      title: '§b§lBoost Modules GUI',
      content: query ? `§7Filtering by: "${query}"` : '§7Click a module to toggle its state:',
      buttons: buttons
    })
  })
}

function sendSearchForm(player) {
  player.queue('modal_form_request', {
    form_id: SEARCH_FORM_ID,
    id: SEARCH_FORM_ID,
    data: JSON.stringify({
      type: 'custom_form',
      title: '§b§lSearch Modules',
      content: [
        { type: 'input', text: '§7Enter module name:', placeholder: 'Fly', default: '' }
      ]
    })
  })
}

module.exports = {
  name: 'GUI',
  description: 'Module toggle user interface with search',

  onEnable(relay, config, logger) {
    registerCommand('gui', 'Open modules GUI.', (player) => {
      player._guiSearchQuery = ''
      sendGUI(player)
    })
  },

  onPlayer(player, relay, config, logger) {
    player.on('serverbound', (packet) => {
      if (packet.name !== 'modal_form_response') return
      
      const params = packet.params
      if (params.form_id !== MAIN_FORM_ID && params.form_id !== SEARCH_FORM_ID) return

      let responseData = params.data
      if (typeof responseData === 'string') {
        try {
          responseData = JSON.parse(responseData)
        } catch (e) {
          return
        }
      }

      if (responseData === null || responseData === undefined) return

      if (params.form_id === SEARCH_FORM_ID) {
        if (Array.isArray(responseData) && responseData[0]) {
          player._guiSearchQuery = String(responseData[0]).trim()
        }
        sendGUI(player)
        return
      }

      if (params.form_id === MAIN_FORM_ID) {
        const index = parseInt(responseData)
        if (isNaN(index) || index < 0) return

        if (index === 0) {
          if (player._guiSearchQuery) {
            player._guiSearchQuery = ''
            sendGUI(player)
          } else {
            sendSearchForm(player)
          }
          return
        }

        const adjustedIndex = index - 1
        const filtered = player._guiFilteredMap || []
        if (adjustedIndex < 0 || adjustedIndex >= filtered.length) return

        const item = filtered[adjustedIndex]
        const flag = item.flag
        const label = item.label

        if (flag === '_camtpPhase') {
          player[flag] = player[flag] === 'freecam' ? false : 'freecam'
        } else if (flag === '_playerTpPhase' || flag === '_lookupPhase') {
          player[flag] = player[flag] === 'flying' ? false : 'flying'
        } else {
          player[flag] = !player[flag]
        }

        const isNowEnabled = !!player[flag]
        sendMessage(player, theme.toggle(label, isNowEnabled))

        setTimeout(() => {
          sendGUI(player)
        }, 100)
      }
    })
  }
}