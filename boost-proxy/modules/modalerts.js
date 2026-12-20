'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const MOD_PATTERNS = [
  /^mod[_\-\s]/i, /[_\-\s]mod$/i,
  /^staff[_\-\s]/i, /[_\-\s]staff$/i,
  /^admin[_\-\s]/i, /[_\-\s]admin$/i,
  /^lbmod/i, /^lb_mod/i, /^lbstaff/i, /^lbadmin/i,
  /^helper[_\-\s]/i, /[_\-\s]helper$/i,
  /^sr[_\-\s]mod/i, /^jr[_\-\s]mod/i,
  /^trainee[_\-\s]/i,
  /\[mod\]/i, /\[staff\]/i, /\[admin\]/i, /\[helper\]/i
]

const KNOWN_MODS = new Set([
  'puggy231','critly6084','notranean','watermelon5418','tanmanstyle','poqsicle',
  'bassbump8','allied forc3','allied_forc3','silverstream688','ashara fos',
  'ashara_fos','lazinesses','omoria','xbon 27','xbon_27','itzrubyrose2',
  'issmyt','mobfox','my1legocraft','xpandaladyx','holydeesus','mootburrito9652',
  'oreoaxolotl1','snow_flow7010','cxitty','mprettygirlnc23','itzoreox','xyunami',
  'notkeru','piolin177515','modulo 7','modulo_7','watermelon54187','kingk6316',
  'softwareslicer','holydeesus','imp deadly','imp_deadly','x unii x','x_unii_x',
  'playeryouhate','eua123go tcd','eua123go_tcd','gobbler wintry garli446',
  'wintry_garli446','misqkii','supposedjoker40','ytzblackkoutz','straykids4life',
  'jolie_morenita','im a uniform','im_a_uniform','jolie morenita','taticsoulz',
  'chillarchy','zacknewalt','noddae','al4la','mr blue ii','mr_blue_ii',
  'hheavennleaa','itzmay3173','queenewfie','nz9z','toxica nika','toxica_nika',
  'sloopykatie','cainesio','subtotalmeat1','exposed mrk','exposed_mrk','mapajama',
  'itzruby rose2','itzruby_rose2','issmyt','itsjustclar','slilvy','liquid rhyx',
  'liquid_rhyx','oreoaxolot!1','duckymuffins','geewhiizz','eeviumm','dozaiiv',
  'mylo20032868','clubamericas','zblqde1654','redheadgamer314','mightypieajr',
  'shgru','ineptsky3255696','unova1111','lcdestroysU','alfrostbite0100'
])

function isStaff (name) {
  if (!name) return false
  const lower = name.toLowerCase()
  if (KNOWN_MODS.has(lower)) return true
  for (const pattern of MOD_PATTERNS) {
    if (pattern.test(name)) return true
  }
  return false
}

function sendHub (player) {
  if (!player.upstream) return
  player.upstream.queue('text', { type: 'chat', needs_translation: false, source_name: player.profile?.name || '', message: '/hub', xuid: player.profile?.xuid || '', platform_chat_id: '', filtered_message: '' })
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: '' }) }

function sendTitle (p, title, subtitle) {
  p.queue('set_title', { type: 'title', text: title, fade_in_time: 5, stay_time: 60, fade_out_time: 20, xuid: '', platform_online_id: '' })
  p.queue('set_title', { type: 'subtitle', text: subtitle, fade_in_time: 5, stay_time: 60, fade_out_time: 20, xuid: '', platform_online_id: '' })
}

module.exports = {
  name: 'ModAlert',
  description: 'Alerts when a mod joins or goes spectator',

  onPlayer (player, relay) {
    player._modalertEnabled = false
    player._modalertAutohub = false
    player._modalertKnownStaff = new Set()
    player._modalertNearbyAlerted = new Set()
    player._modalertPlayerList = new Map()
    player._modalertSpectatorMap = new Map()

    player.on('clientbound', (data) => {
      if (data.name === 'player_list' && data.params?.records) {
        const type = data.params.type || data.params.records.type
        const records = data.params.records.records || []

        if (type === 'add' || type === 0) {
          for (const record of records) {
            if (!record.username) continue
            const id = record.uuid || record.username
            player._modalertPlayerList.set(id, record.username)
            if (!player._modalertEnabled || player._modalertKnownStaff.has(id)) continue

            if (isStaff(record.username)) {
              player._modalertKnownStaff.add(id)
              sendMsg(player, `§4[!] §cMod Online §4[!] §f${record.username}`)
              sendTitle(player, '§cMod Online', `§f${record.username}`)
              if (player._modalertAutohub) {
                sendMsg(player, theme.line('ModAlert', '§7Autohub triggered — sending to hub'))
                setTimeout(() => sendHub(player), 500)
              }
            }
          }
        } else if (type === 'remove' || type === 1) {
          for (const record of records) {
            const id = record.uuid || record.username
            if (player._modalertKnownStaff.has(id)) {
              const name = player._modalertPlayerList.get(id) || record.username || id
              player._modalertKnownStaff.delete(id)
              player._modalertNearbyAlerted.delete(id)
              player._modalertSpectatorMap.delete(id)
              if (player._modalertEnabled) sendMsg(player, `§f${name} §7(staff) left the server`)
            }
            player._modalertPlayerList.delete(id)
          }
        }
      }

      if (data.name === 'add_player' && data.params && player._modalertEnabled) {
        const name = data.params.username || data.params.name || ''
        const rid = data.params.runtime_id
        if (isStaff(name) && !player._modalertNearbyAlerted.has(rid)) {
          player._modalertNearbyAlerted.add(rid)
          sendMsg(player, `§4[!] §cMod Nearby §4[!] §f${name} §cis in render distance`)
          sendTitle(player, '§cMod Nearby', `§f${name}`)
          if (player._modalertAutohub) setTimeout(() => sendHub(player), 500)
        }
      }

      if (data.name === 'set_entity_data' && data.params && player._modalertEnabled) {
        const rid = data.params.runtime_entity_id
        if (!rid) return
        for (const entry of (data.params.metadata || [])) {
          if (!entry || (entry.key !== 'player_game_mode' && entry.key !== 46)) continue
          const isSpec = entry.value === 6 || entry.value === 'spectator'
          if (!isSpec) {
            player._modalertSpectatorMap.delete(String(rid))
            continue
          }
          if (player._modalertSpectatorMap.has(String(rid))) continue
          player._modalertSpectatorMap.set(String(rid), true)
          let name = ''
          for (const [, ent] of player._kaEntities || []) {
            if (String(ent.rid || '') === String(rid)) { name = ent.name || ''; break }
          }
          sendMsg(player, `§4[!] §cSpectator Detected §4[!]${name ? ` §f${name}` : ''}`)
          sendTitle(player, '§cSpectator Detected', name ? `§f${name}` : '§7unknown player')
          if (player._modalertAutohub) {
            sendMsg(player, theme.line('ModAlert', '§7Autohub triggered — sending to hub'))
            setTimeout(() => sendHub(player), 500)
          }
        }
      }

      if (data.name === 'remove_entity' && data.params) {
        player._modalertNearbyAlerted.delete(data.params.entity_id_self)
        player._modalertSpectatorMap.delete(String(data.params.entity_id_self))
      }
    })
  },

  onEnable () {
    registerCommand('modalert', 'ModAlert settings.', (player, args) => {
      const mode = (args[0] || '').toLowerCase()
      if (mode === 'autohub') {
        player._modalertAutohub = !player._modalertAutohub
        sendMsg(player, theme.line('ModAlert', `Autohub ${player._modalertAutohub ? '§aON' : '§cOFF'}`))
      } else {
        player._modalertEnabled = !player._modalertEnabled
        sendMsg(player, theme.toggle('ModAlert', player._modalertEnabled))
      }
    }, {
      mode: { type: 'enum', enumName: 'ModAlertMode', values: ['autohub'], optional: true }
    })
  }
}