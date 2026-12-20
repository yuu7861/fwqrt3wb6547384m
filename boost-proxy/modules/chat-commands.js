'use strict'

const theme = require('../core/theme')

const commands = {}
let _config = null

function registerCommand(name, description, handler, usage = null) {
  commands[name.toLowerCase()] = { description, handler, usage }
}

function sendMessage(player, text) {
  player.queue('text', {
    type: 'system',
    needs_translation: false,
    category: 0,
    message: text,
    xuid: '',
    platform_chat_id: '',
    has_filtered_message: false
  })
}

function onDeath(player, fn) {
  if (!player._meteorDeathCallbacks) player._meteorDeathCallbacks = []
  player._meteorDeathCallbacks.push(fn)
}

function deathDisable(player, flag, name) {
  onDeath(player, () => {
    if (player[flag]) {
      player[flag] = false
      sendMessage(player, theme.toggle(name, false) + ' §8(death)')
    }
  })
}

const MOVEMENT_FLAGS = [
  ['_flyEnabled', 'Fly'],
  ['_cflyFlying', 'CreativeFly'],
  ['_speedEnabled', 'Speed'],
  ['_phaseEnabled', 'Phase'],
  ['_airjumpEnabled', 'AirJump'],
  ['_noslowEnabled', 'NoSlow'],
  ['_hasteEnabled', 'Haste'],
  ['_meteorauraEnabled', 'MeteorAura'],
  ['_killauraEnabled', 'KillAura'],
  ['_antihitEnabled', 'AntiHit'],
  ['_automineEnabled', 'AutoMine'],
  ['_tpmineEnabled', 'TpMine']
]

function sendMessage (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }

function disableMovementOnDeath(player) {
  const disabled = new Set()
  for (const [flag, name] of MOVEMENT_FLAGS) {
    if (player[flag]) {
      player[flag] = false
      disabled.add(name)
    }
  }
  if (disabled.size === 0) return
  const list = [...disabled].join('§7, §c')
  sendMessage(player, `${theme.label} §c§lDeath §8» §7disabled §c${list}`)
}

function parseMeteorCommand(raw) {
  const text = (raw || '').trim()
  if (!text.startsWith('/')) return null
  let body = text.slice(1)
  const p = theme.prefix
  if (p && body.startsWith(p)) body = body.slice(p.length)
  const parts = body.split(' ').filter(Boolean)
  if (!parts[0]) return null
  return { cmd: parts[0].toLowerCase(), args: parts.slice(1) }
}

registerCommand('help', 'Shows all available commands', (player, args) => {
  const sorted = Object.entries(commands).sort((a, b) => a[0].localeCompare(b[0]))
  const pad = Math.max(...sorted.map(([c]) => c.length))
  const lines = [`§b§l━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`, `  §b§lBOOST §r§7Commands  §8(${sorted.length})`, `§b§l━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`, '']
  for (const [cmd, info] of sorted) {
    const spaces = ' '.repeat(pad - cmd.length + 2)
    lines.push(`  §b/${cmd}§r${spaces}${info.description}`)
  }
  lines.push('', 'Use §b/<cmd> §8to run a command')
  sendMessage(player, lines.join('\n'))
})

module.exports = {
  name: 'Chat Commands',
  description: 'Configurable command system (.help)',
  registerCommand,
  sendMessage,
  onDeath,
  deathDisable,
  onEnable(relay, config, logger) {
    _config = config
  },
  onPlayer(player, relay, config, logger) {
    _config = config
    let ready = false
    player.on('clientbound', (data, des) => {
      const { name, params } = data
      if (!ready && name === 'play_status') ready = true
      if (name === 'start_game' && params) player._runtimeId = params.runtime_entity_id
      if (name === 'entity_event' && params && params.event_id === 'death_smoke_cloud' && String(params.runtime_entity_id) === String(player._runtimeId)) {
        disableMovementOnDeath(player)
        if (player._meteorDeathCallbacks) for (const cb of player._meteorDeathCallbacks) try { cb() } catch (e) {}
      }
      if (ready && (name === 'move_player' || name === 'correct_player_movement')) player._lastPos = params.position || params
      if (name === 'available_commands' && params && params.command_data) {
        const purple = theme.primary || '§5'
        const p = theme.prefix
        const enumValue = (prms, value) => {
          let i = prms.enum_values.indexOf(value)
          if (i === -1) i = prms.enum_values.push(value) - 1
          return i
        }
        const softEnum = (prms, nameEnum, values) => {
          let i = prms.dynamic_enums.findIndex(e => e.name === nameEnum)
          if (i === -1) return prms.dynamic_enums.push({ name: nameEnum, values }) - 1
          for (const v of values) if (!prms.dynamic_enums[i].values.includes(v)) prms.dynamic_enums[i].values.push(v)
          return i
        }
        const hardEnum = (prms, nameEnum, values) => {
          const indices = values.map(v => enumValue(prms, v))
          let i = prms.enums.findIndex(e => e.name === nameEnum && e.values.every((v, j) => v === indices[j]))
          if (i === -1) i = prms.enums.push({ name: nameEnum, values: indices }) - 1
          return i
        }
        const meteorCommands = Object.entries(commands).map(([cmd, info]) => {
          const parameters = []
          if (info.usage) {
            for (const [paramName, configParam] of Object.entries(info.usage)) {
              let valueType = 56
              let enumType = "valid"
              if (configParam.type === "enum") {
                valueType = softEnum(params, configParam.enumName ?? `${cmd}_${paramName}`, configParam.values)
                enumType = "soft_enum"
              } else if (configParam.type === "boolean") {
                valueType = hardEnum(params, `${cmd}_${paramName}`, ["true", "false"])
                enumType = "enum"
              } else if (configParam.type === "int") valueType = "int"
              else if (configParam.type === "float") valueType = "float"
              else if (configParam.type === "target") valueType = "target"
              parameters.push({ parameter_name: paramName, value_type: valueType, enum_type: enumType, optional: configParam.optional ?? false, options: { unused: 0, collapse_enum: 0, has_semantic_constraint: 0, as_chained_command: 0, unknown2: 0 } })
            }
          }
          return { name: `${p}${cmd}`, description: `${purple}${info.description}`, flags: 0, permission_level: 'any', alias: -1, chained_subcommand_offsets: [], overloads: [{ chaining: false, parameters }] }
        })
        params.command_data.push(...meteorCommands)
        des.canceled = true
        player.queue('available_commands', params)
      }
    })
    player.on('serverbound', ({ name, params }, des) => {
      if (name !== 'command_request') return
      const parsed = parseMeteorCommand(params.command)
      if (!parsed || !commands[parsed.cmd]) return
      des.canceled = true
      if (config.get('logging.logCommands')) logger.command(player.profile?.name || 'Unknown', params.command)
      try { commands[parsed.cmd].handler(player, parsed.args) } catch (err) {
        logger.error(`Command error (${parsed.cmd}): ${err.message}`)
        sendMessage(player, theme.error(`Error: ${err.message}`))
      }
    })
  }
}