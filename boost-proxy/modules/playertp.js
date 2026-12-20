'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const MAP_MIN = 0, MAP_MAX = 1200, MAP_SIZE = 1200
const SCAN_Y = 120, FLY_SPEED = 5, STRIP_GAP = 128
const ARRIVE_DISTANCE = 0.1
const MAX_PACKET_STEP = 3.0

module.exports = {
  name: 'PlayerTP',
  description: 'Scan map and TP to players',
  category: 'Movement',
  autoEnable: false,
  visible: true,

  onPlayer (player, relay) {
    player._playerTpRid = null; player._playerTpPos = null
    player._trackedPlayers = new Map(); player._deathPos = null
    player._playerTpPhase = 'idle'; player._playerTpTarget = null
    player._scanStrip = 0; player._scanDir = 1; player._scanAtCorner = false

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._playerTpRid = data.params.runtime_entity_id; player._trackedPlayers.clear()
      }
      if (data.name === 'respawn') {
        player._playerTpPhase = 'idle'; player._playerTpTarget = null
      }
      if (data.name === 'entity_event' && data.params && player._playerTpPos) {
        if (data.params.event_id === 'death_smoke_cloud' && String(data.params.runtime_entity_id) === String(player._playerTpRid)) {
          player._deathPos = { ...player._playerTpPos }
          player._playerTpPhase = 'idle'; player._playerTpTarget = null
          sendMsg(player, `§c☠ §7Death @ §f${Math.floor(player._deathPos.x)}, ${Math.floor(player._deathPos.y)}, ${Math.floor(player._deathPos.z)}`)
        }
      }
      if (player._playerTpPhase === 'scanning' || player._playerTpPhase === 'flying') {
        if (data.name === 'move_player' || data.name === 'correct_player_movement') {
          des.canceled = true
          return
        }
      }
      if (data.name === 'add_player' && data.params && player._playerTpPhase === 'scanning') {
        const name = (data.params.username || data.params.name || '').toLowerCase()
        const pos = data.params.position, rid = data.params.runtime_id
        if (name && pos) {
          player._trackedPlayers.set(name, { x: pos.x, y: pos.y, z: pos.z, displayName: data.params.username || name, rid })
          sendMsg(player, `§a+ §f${data.params.username || name} §7(${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)})`)
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position) return
      if (!player._playerTpRid) return
      
      if (player._playerTpPhase === 'flying') {
        stepFlight(player, data.params)
        return
      }

          player._playerTpPos = data.params.position
          const pos = data.params.position

      if (player._playerTpPhase === 'scanning') {
        if (pos.y < SCAN_Y - 5) { player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._playerTpRid), velocity: { x: 0, y: 3, z: 0 }, tick: 0n }); return }
        if (!player._scanAtCorner) {
          const ddx = MAP_MIN - pos.x, ddz = MAP_MIN - pos.z, d = Math.sqrt(ddx*ddx + ddz*ddz)
          if (d < 30) { player._scanAtCorner = true; sendMsg(player, theme.line('PlayerTP', '§7scanning...')) }
          else { const scale = FLY_SPEED / d; player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._playerTpRid), velocity: { x: ddx * scale, y: 0, z: ddz * scale }, tick: 0n }); return }
        }
        const currentTargetX = MAP_MIN + (player._scanStrip * STRIP_GAP)
        const targetZ = player._scanDir === 1 ? MAP_MAX : MAP_MIN
        const dz = targetZ - pos.z, dx2 = currentTargetX - pos.x
        if ((player._scanDir === 1 && pos.z > MAP_MAX - 50) || (player._scanDir === -1 && pos.z < MAP_MIN + 50)) {
          player._scanDir *= -1; player._scanStrip++
          if (player._scanStrip * STRIP_GAP > MAP_SIZE) {
            player._playerTpPhase = 'idle'; player._scanAtCorner = false
            player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._playerTpRid), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
            sendMsg(player, theme.line('PlayerTP', `§aDone! Found §f${player._trackedPlayers.size}§a players.`)); return
          }
        }
        let vx = 0, vz = FLY_SPEED * player._scanDir
        if (Math.abs(dx2) > 10) vx = Math.max(-FLY_SPEED, Math.min(FLY_SPEED, dx2 * 0.1))
        let vy = 0
        if (pos.y < SCAN_Y - 3) vy = 0.5
        else if (pos.y > SCAN_Y + 3) vy = -0.5
        player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._playerTpRid), velocity: { x: vx, y: vy, z: vz }, tick: 0n })
      }
    })
  },

  onEnable (relay) {
    registerCommand('playertp', 'Scan & TP to players.', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'scan') {
        if (player._playerTpPhase === 'scanning') {
          player._playerTpPhase = 'idle'
          if (player._playerTpRid) player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._playerTpRid), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
          sendMsg(player, theme.toggle('PlayerTP', false)); return
        }
        player._playerTpPhase = 'scanning'; player._scanStrip = 0; player._scanDir = 1; player._scanAtCorner = false
        sendMsg(player, theme.toggle('PlayerTP', true, '— scanning...')); return
      }
      if (arg === 'stop') {
        player._playerTpPhase = 'idle'; player._playerTpTarget = null
        if (player._playerTpRid) player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._playerTpRid), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
        sendMsg(player, theme.line('PlayerTP', '§7stopped')); return
      }
      if (!arg) {
        if (player._trackedPlayers.size === 0) { sendMsg(player, theme.line('PlayerTP', '§7No players. Use .playertp scan')); return }
        const myPos = player._playerTpPos || { x: 0, y: 0, z: 0 }
        const lines = [theme.heading(`Players (${player._trackedPlayers.size})`)]
        const sorted = [...player._trackedPlayers.entries()].sort((a, b) => dist(myPos, a[1]) - dist(myPos, b[1]))
        for (const [, info] of sorted.slice(0, 20)) lines.push(`  §f${info.displayName} §7(${Math.floor(dist(myPos, info))}m)`)
        lines.push('§7.playertp <name>')
        sendMsg(player, lines.join('\n')); return
      }
      let match = null
      for (const [name, info] of player._trackedPlayers) {
        if (name === arg || name.includes(arg)) { match = info; break }
      }
      if (!match) { sendMsg(player, theme.error(`Player "${arg}" not found.`)); return }
      if (!player._playerTpRid) { sendMsg(player, theme.error('Not ready')); return }
      player._playerTpTarget = { x: match.x, y: match.y, z: match.z }
      player._playerTpPhase = 'flying'
      sendMsg(player, theme.line('PlayerTP', `§7-> §f${match.displayName}`))
    }, {
      action: {
        type: 'enum',
        enumName: 'PlayerTpAction',
        values: ['scan', 'stop'],
        optional: true
      },
      name: {
        type: 'string',
        optional: true
      }
    })
    registerCommand('deathtp', 'TP to death location', (player, args) => {
      if (!player._deathPos) { sendMsg(player, theme.error('No death location saved.')); return }
      player._playerTpTarget = { ...player._deathPos }; player._playerTpPhase = 'flying'
      sendMsg(player, theme.line('PlayerTP', `§7flying to death location...`))
    })

    registerCommand('tp', 'TP to coords', (player, args) => {
      const x = parseFloat(args[0]), y = parseFloat(args[1]), z = parseFloat(args[2])
      if (isNaN(x) || isNaN(y) || isNaN(z)) { sendMsg(player, theme.error('.tp <x> <y> <z>')); return }
      
      player._playerTpTarget = { x, y, z }
      player._playerTpPhase = 'flying'
      sendMsg(player, theme.line('PlayerTP', `§7-> §f${Math.floor(x)}, ${Math.floor(y)}, ${Math.floor(z)}`))
    }, {
      x: { type: 'float' },
      y: { type: 'float' },
      z: { type: 'float' }
    })
  }
}

function stepFlight (player, authParams) {
  const dest = player._playerTpTarget
  if (!dest) return

  let currentX = authParams.position.x
  let currentY = authParams.position.y
  let currentZ = authParams.position.z
  let lastTickValue = authParams.tick || 0n

  while (player._playerTpPhase === 'flying') {
    const dx = dest.x - currentX
    const dy = dest.y - currentY
    const dz = dest.z - currentZ
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)

    if (distance < ARRIVE_DISTANCE) {
      currentX = dest.x
      currentY = dest.y
      currentZ = dest.z
      player._playerTpPhase = 'idle'
      player._playerTpTarget = null
    } else {
      let stepLimit = MAX_PACKET_STEP
      if (distance > 1000.0) {
        stepLimit = 3.5
      }
      const step = Math.min(stepLimit, distance)
      const ratio = step / distance
      currentX += dx * ratio
      currentY += dy * ratio
      currentZ += dz * ratio
    }

    lastTickValue++

    const subPacket = {
      ...authParams,
      position: { x: currentX, y: currentY, z: currentZ },
      tick: BigInt(lastTickValue)
    }
    player.upstream.queue('player_auth_input', subPacket)
  }

  authParams.position.x = currentX
  authParams.position.y = currentY
  authParams.position.z = currentZ
  authParams.tick = BigInt(lastTickValue)

  player._playerTpPos = { x: currentX, y: currentY, z: currentZ }

  player.queue('move_player', { 
    runtime_id: Number(player._playerTpRid), 
    position: { x: currentX, y: currentY, z: currentZ }, 
    pitch: authParams.pitch || 0, 
    yaw: authParams.yaw || 0, 
    head_yaw: authParams.yaw || 0, 
    mode: 'teleport', 
    on_ground: true, 
    ridden_runtime_id: 0, 
    teleport: { cause: 'unknown', source_entity_type: 0 }, 
    tick: 0n 
  })
  sendMsg(player, theme.line('PlayerTP', '§aArrived!'))
}

function dist (a, b) { const dx = (a.x||0) - (b.x||0), dz = (a.z||0) - (b.z||0); return Math.sqrt(dx*dx + dz*dz) }
function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }