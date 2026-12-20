'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const OUT_DIR = path.join(__dirname, '..', 'captures')

if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true })
}

const ALL_EAT_PACKETS = new Set([
  'player_auth_input',
  'inventory_transaction',
  'actor_event',
  'mob_equipment',
  'animate',
  'player_action',
  'item_stack_request'
])

function bigintReplacer (_k, v) { return typeof v === 'bigint' ? v.toString() : v }
function num (t) { return typeof t === 'bigint' ? Number(t) : (Number(t) || 0) }

module.exports = {
  name: 'EatAndBreakLogger',
  description: 'Capture exact consumption and block breaking packets safely',

  onPlayer (player) {
    player._elEnabled = false; player._elBuffer = []; player._elRid = null; player._elStart = 0
    player._blEnabled = false; player._blBuffer = []; player._blStart = 0
    player._eatPos = { x: 0, y: 0, z: 0 }; player._eatRot = { x: 0, y: 0, z: 0 }
    player._eatInventory = []; player._lastClientTick = BigInt(0)

    function recEat (entry) {
      if (!player._elEnabled) return
      entry.t = Date.now() - player._elStart
      player._elBuffer.push(entry)
    }

    function recBreak (entry) {
      if (!player._blEnabled) return
      entry.t = Date.now() - player._blStart
      player._blBuffer.push(entry)
    }

    player.on('serverbound', (data) => {
      if (!data || !data.params) return
      const p = data.params
      if (data.name === 'player_auth_input') {
        if (p.position) player._eatPos = p.position
        if (p.rotation) player._eatRot = p.rotation
        if (p.tick !== undefined) player._lastClientTick = BigInt(p.tick)
        if (player._elEnabled) recEat({ dir: 'C→S', packet: 'player_auth_input', tick: num(p.tick), pitch: p.pitch, yaw: p.yaw, position: p.position, input_flags: p.input_data ? Object.fromEntries(Object.entries(p.input_data).map(([k, v]) => [k, !!v])) : {}, full_params: p })
        if (player._blEnabled) recBreak({ dir: 'C→S', packet: 'player_auth_input', tick: num(p.tick), position: p.position, input_flags: p.input_data ? Object.fromEntries(Object.entries(p.input_data).map(([k, v]) => [k, !!v])) : {}, full_params: p })
        return
      }
      if (player._elEnabled && ALL_EAT_PACKETS.has(data.name)) recEat({ dir: 'C→S', packet: data.name, full_params: p })
      if (player._blEnabled && ['inventory_transaction', 'player_block_action', 'player_action'].includes(data.name)) recBreak({ dir: 'C→S', packet: data.name, full_params: p })
    })

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) { player._elRid = data.params.runtime_entity_id; return }
      if (!data || !data.params) return
      const p = data.params
      if (data.name === 'inventory_content' && p.container_id === 0) player._eatInventory = p.input || []
      if (data.name === 'inventory_slot' && p.container_id === 0) player._eatInventory[p.slot] = p.item
      if (player._elEnabled && ((data.name === 'actor_event' && String(p.runtime_entity_id) === String(player._elRid)) || data.name === 'entity_status')) recEat({ dir: 'S→C', packet: data.name, full_params: p })
      if (player._blEnabled && ['level_event', 'block_update', 'acknowledge_player_block_action'].includes(data.name)) recBreak({ dir: 'S→C', packet: data.name, full_params: p })
    })
  },

  onEnable () {
    const logHandler = (player, type, args) => {
      const action = (args[0] || '').toLowerCase()
      const isEat = type === 'eat'
      if (!action) {
        if (isEat) { player._elEnabled = !player._elEnabled; if (player._elEnabled) { player._elBuffer = []; player._elStart = Date.now() } }
        else { player._blEnabled = !player._blEnabled; if (player._blEnabled) { player._blBuffer = []; player._blStart = Date.now() } }
        sendMsg(player, theme.toggle(isEat ? 'EatLogger' : 'BreakLogger', isEat ? player._elEnabled : player._blEnabled))
      } else if (action === 'save') {
        const buffer = isEat ? player._elBuffer : player._blBuffer
        if (isEat) player._elEnabled = false; else player._blEnabled = false
        if (buffer.length === 0) { sendMsg(player, theme.error('Nothing captured.')); return }
        const file = flushLog(player, type, buffer)
        sendMsg(player, theme.line(isEat ? 'EatLogger' : 'BreakLogger', `§a${buffer.length} packets saved §7→ §f${path.basename(file)}`))
      } else if (action === 'clear') {
        if (isEat) player._elBuffer = []; else player._blBuffer = []
        sendMsg(player, theme.line(isEat ? 'EatLogger' : 'BreakLogger', '§7buffer cleared'))
      } else if (action === 'status') {
        const enabled = isEat ? player._elEnabled : player._blEnabled
        const bufLen = isEat ? player._elBuffer.length : player._blBuffer.length
        sendMsg(player, theme.line(isEat ? 'EatLogger' : 'BreakLogger', `${enabled ? '§aRECORDING' : '§cidle'} §7· buffered: §f${bufLen}`))
      }
    }

    const enumCfg = { args: { action: { type: 'enum', values: ['save', 'clear', 'status'], optional: true } } }
    registerCommand('eatlog', 'Toggle EatLogger', (p, a) => logHandler(p, 'eat', a), enumCfg)
    registerCommand('breaklog', 'Toggle BreakLogger', (p, a) => logHandler(p, 'break', a), enumCfg)
    
    registerCommand('replay', 'Replay log', (player, args) => {
      const type = (args[0] || 'eat').toLowerCase()
      const buffer = type === 'break' ? player._blBuffer : player._elBuffer
      if (!buffer || buffer.length === 0) { sendMsg(player, theme.error(`No internal frames captured for: ${type}`)); return }
      sendMsg(player, theme.line('ReplayEngine', `§aReplaying ${buffer.length} frames...`))
      const baseTick = player._lastClientTick > BigInt(0) ? player._lastClientTick : BigInt(1000)
      let initialLoggedTick = null
      const snapX = player._eatPos.x, snapY = player._eatPos.y, snapZ = player._eatPos.z
      const snapPitch = player._eatRot.x, snapYaw = player._eatRot.y
      for (const entry of buffer.filter(f => f.dir === 'C→S')) {
        setTimeout(() => {
          if (!player.upstream) return
          try {
            if (entry.packet === 'player_auth_input') {
              if (initialLoggedTick === null) initialLoggedTick = BigInt(entry.tick || 0)
              const outbound = Object.assign({}, entry.full_params, { pitch: snapPitch, yaw: snapYaw, head_yaw: snapYaw, position: { x: snapX, y: snapY, z: snapZ }, tick: baseTick + (BigInt(entry.tick || 0) - initialLoggedTick) })
              player.upstream.queue('player_auth_input', outbound)
            } else {
              player.upstream.queue(entry.packet, entry.full_params)
            }
          } catch (err) {}
        }, entry.t)
      }
    }, { args: { type: { type: 'enum', values: ['eat', 'break'], optional: true } } })
  }
}

function flushLog (player, type, buffer) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(OUT_DIR, `${type}-capture-${stamp}.json`)
  fs.writeFileSync(file, JSON.stringify({ captured_at: new Date().toISOString(), type, sequence: buffer }, bigintReplacer, 2))
  return file
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }