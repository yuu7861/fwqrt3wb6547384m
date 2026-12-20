'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const CONFIG_DIR = path.join(__dirname, '..', 'player-configs')
try { fs.mkdirSync(CONFIG_DIR, { recursive: true }) } catch (_) {}

const KEYS = [
  '_flyEnabled', '_flySpeed', '_disablerEnabled', '_killauraEnabled', '_killauraCPS',
  '_killauraRange', '_meteorauraEnabled', '_meteorauraReach', '_antihitEnabled',
  '_antihitRadius', '_antihitSpeed', '_antihitHeight', '_antikbEnabled', '_antikbPercent',
  '_nofallEnabled', '_noslowEnabled', '_phaseEnabled', '_airjumpEnabled', '_speedEnabled',
  '_speedMultiplier', '_hasteEnabled', '_hasteLevel', '_fbEnabled', '_tracersEnabled',
  '_cflyEnabled', '_cflySpeed', '_stashEnabled', '_chestTpEnabled', '_tpmineEnabled',
  '_tpmineFilter', '_automineEnabled', '_amFilter', '_spamEnabled', '_daEnabled',
  '_oreEspEnabled', '_pespEnabled', '_seEnabled', '_arraylistEnabled', '_joinAlertEnabled',
  '_spectatorEnabled', '_friendsList', '_infauraEnabled', '_reachEnabled', '_reachValue',
  '_antivoidEnabled', '_dupeEnabled', '_topEnabled', '_pmEnabled', '_autoeatEnabled',
  '_lbreachEnabled', '_autoswitchEnabled', '_disableWarningsEnabled', '_radarEnabled',
  '_desyncEnabled', '_modalertEnabled', '_triggerbotEnabled', '_criticalsEnabled',
  '_aimbotEnabled', '_timerEnabled', '_omEnabled', '_tpauraEnabled', '_damageTextEnabled',
  '_boostauraEnabled', '_autohubEnabled', '_coordleakEnabled', '_friendsEnabled',
  '_camtpPhase', '_playerTpPhase', '_lookupPhase', '_lagspoofEnabled', '_auraEnabled',
  '_formBlockerEnabled', '_disablerNewEnabled', '_armorRadarEnabled', '_mtagsEnabled',
  '_hbEnabled', '_stashTpEnabled', '_godmodeEnabled', '_cflyFlying'
]

function configPath(name) {
  return path.join(CONFIG_DIR, `${name.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}.json`)
}

function namedSavePath(playerName, saveName) {
  const dir = path.join(CONFIG_DIR, playerName.toLowerCase().replace(/[^a-z0-9_-]/g, '_'), 'saves')
  try { fs.mkdirSync(dir, { recursive: true }) } catch (_) {}
  return path.join(dir, `${saveName.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}.json`)
}

function listNamed(player) {
  const name = player.profile?.name
  if (!name) return []
  const dir = path.join(CONFIG_DIR, name.toLowerCase().replace(/[^a-z0-9_-]/g, '_'), 'saves')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => f.replace('.json', ''))
}

function saveNamed(player, saveName) {
  const data = {}
  for (const key of KEYS) {
    if (key === '_friendsList') {
      if (player._friends instanceof Set) data._friendsList = [...player._friends]
    } else {
      if (player[key] !== undefined) data[key] = player[key]
    }
  }
  try {
    fs.writeFileSync(namedSavePath(player.profile?.name || 'unknown', saveName), JSON.stringify(data, null, 2))
    return true
  } catch (e) { return false }
}

function loadNamed(player, saveName) {
  const fp = namedSavePath(player.profile?.name || 'unknown', saveName)
  if (!fs.existsSync(fp)) return false
  try {
    const data = JSON.parse(fs.readFileSync(fp, 'utf8'))
    for (const key of KEYS) {
      if (!(key in data)) continue
      if (key === '_friendsList') {
        if (!player._friends) player._friends = new Set()
        for (const f of (data._friendsList || [])) player._friends.add(f)
      } else {
        player[key] = data[key]
      }
    }
    return true
  } catch (e) { return false }
}

function deleteNamed(player, saveName) {
  try { fs.unlinkSync(namedSavePath(player.profile?.name || 'unknown', saveName)); return true } catch (_) { return false }
}

function save(player) {
  const name = player.profile?.name
  if (!name) return false
  const data = {}
  for (const key of KEYS) {
    if (key === '_friendsList') {
      if (player._friends instanceof Set) data._friendsList = [...player._friends]
    } else {
      if (player[key] !== undefined) data[key] = player[key]
    }
  }
  try {
    fs.writeFileSync(configPath(name), JSON.stringify(data, null, 2))
    return true
  } catch (e) {
    console.error('[Config] save failed:', e.message)
    return false
  }
}

function load(player) {
  const name = player.profile?.name
  if (!name) return false
  const fp = configPath(name)
  if (!fs.existsSync(fp)) return false
  try {
    const data = JSON.parse(fs.readFileSync(fp, 'utf8'))
    for (const key of KEYS) {
      if (!(key in data)) continue
      if (key === '_friendsList') {
        if (!player._friends) player._friends = new Set()
        for (const f of (data._friendsList || [])) player._friends.add(f)
      } else {
        player[key] = data[key]
      }
    }
    let migrated = false
    for (const dead of ['_reachEnabled', '_reachValue', '_infauraEnabled']) {
      if (dead in data) {
        delete player[dead]
        migrated = true
      }
    }
    if ('_infreachEnabled' in data) {
      if (data._infreachEnabled === true) player._meteorauraEnabled = true
      delete player._infreachEnabled
      migrated = true
    }
    if ('_infreachReach' in data) {
      if (typeof data._infreachReach === 'number') player._meteorauraReach = data._infreachReach
      delete player._infreachReach
      migrated = true
    }
    if (migrated) save(player)
    return true
  } catch (e) {
    console.error('[Config] load failed:', e.message)
    return false
  }
}

function reset(player) {
  const name = player.profile?.name
  if (!name) return false
  try { fs.unlinkSync(configPath(name)); return true } catch (_) { return false }
}

const PRESETS = {
  droopy: {
    label: 'Droopy preset',
    flags: {
      _fbEnabled: true,
      _cflyEnabled: true,
      _cflySpeed: 6,
      _nofallEnabled: true,
      _antikbEnabled: true,
      _tracersEnabled: true,
      _pespEnabled: true,
      _seEnabled: true
    }
  }
}

const AUTO_PRESETS = {
  'm3teorproxy': 'droopy',
  'andysalt0122': 'droopy'
}

function applyPreset(player, presetName) {
  const preset = PRESETS[presetName.toLowerCase()]
  if (!preset) return null
  const applied = []
  for (const [flag, value] of Object.entries(preset.flags)) {
    player[flag] = value
    applied.push(flag.replace(/^_/, '').replace(/Enabled$/, ''))
  }
  return { label: preset.label, applied }
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }

module.exports = {
  name: 'Config',
  description: 'Auto-save/load all module settings per player',

  onPlayer(player, relay) {
    player.on('clientbound', (data) => {
      if (data.name === 'start_game') {
        setTimeout(() => {
          if (load(player)) {
            sendMsg(player, theme.line('Config', '§7settings loaded'))
          }
          const name = (player.profile?.name || '').toLowerCase()
          const presetName = AUTO_PRESETS[name]
          if (presetName) {
            const result = applyPreset(player, presetName)
            if (result) {
              sendMsg(player, theme.toggle('Config', true, `§7auto-preset §f${result.label}`))
              console.log(`[Config] auto-applied "${presetName}" preset for ${player.profile?.name}`)
            }
          }
        }, 1500)
      }
    })

    player.on('close', () => {
      save(player)
      console.log(`[Config] saved for ${player.profile?.name || '?'}`)
    })
  },

  onEnable(relay) {
    registerCommand('config', 'Named configs (.config save/load/delete/list [name])', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      const name = (args[1] || '').toLowerCase().replace(/[^a-z0-9_-]/g, '')

      if (arg === 'save') {
        if (name) {
          if (saveNamed(player, name)) sendMsg(player, theme.line('Config', `§7saved as §f${name}`))
          else sendMsg(player, theme.error('Failed to save'))
        } else {
          save(player)
          sendMsg(player, theme.line('Config', '§7auto-config saved'))
        }
      } else if (arg === 'load') {
        if (name) {
          if (loadNamed(player, name)) {
            sendMsg(player, theme.line('Config', `§fLoaded §a${name}`))
          } else {
            const result = applyPreset(player, name)
            if (result) sendMsg(player, theme.line('Config', `§fLoaded preset §a${result.label}`))
            else sendMsg(player, theme.error(`No config or preset named "${name}"`))
          }
        } else {
          if (load(player)) sendMsg(player, theme.line('Config', '§7auto-config loaded'))
          else sendMsg(player, theme.error('No auto-config saved'))
        }
      } else if (arg === 'delete' || arg === 'del') {
        if (!name) { sendMsg(player, theme.error('.config delete <name>')); return }
        if (deleteNamed(player, name)) sendMsg(player, theme.line('Config', `§7deleted §f${name}`))
        else sendMsg(player, theme.error(`No config named "${name}"`))
      } else if (arg === 'list') {
        const saves = listNamed(player)
        const presets = Object.keys(PRESETS)
        const lines = [`§5§lYour saves: §f${saves.length ? saves.join('§7, §f') : '§8none'}`]
        if (presets.length) lines.push(`§5§lBuilt-in presets: §f${presets.join('§7, §f')}`)
        sendMsg(player, lines.join('\n'))
      } else if (arg === 'reset') {
        reset(player)
        sendMsg(player, theme.line('Config', '§7auto-config deleted'))
      } else {
        sendMsg(player, theme.line('Config', '.config save/load/delete/list [name]'))
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'ConfigAction',
        values: ['save', 'load', 'delete', 'del', 'list', 'reset'],
        optional: true
      },
      value: {
        type: 'string',
        optional: true
      }
    })
  }
}