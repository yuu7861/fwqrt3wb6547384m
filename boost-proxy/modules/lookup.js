'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const MAP_MIN = 0, MAP_MAX = 1200, MAP_SIZE = 1200
const SCAN_Y = 130, FLY_SPEED = 5, STRIP_GAP = 128

module.exports = {
  name: 'Lookup',
  description: 'Scan map for a specific player and optional TP',
  category: 'Movement',
  autoEnable: false,
  visible: true,

  onPlayer (player, relay) {
    player._lookupRid = null
    player._lookupPos = null
    player._lookupPhase = 'idle'
    player._lookupTargetName = ''
    player._lookupTpAfterFound = false
    player._lookupScanStrip = 0
    player._lookupScanDir = 1
    player._lookupScanAtCorner = false
    player._lookupAlertOnWay = true

    player._playerTpPhase = 'idle'
    player._playerTpTarget = null
    player._playerTpRid = null
    player._playerTpPos = null

    player._nofallToggle = false
    player._nofallLastY = 0
    
    if (player._timerSpeed === undefined) player._timerSpeed = 3.0

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._lookupRid = data.params.runtime_entity_id
        player._playerTpRid = data.params.runtime_entity_id
      }
      if (player._lookupPhase === 'scanning' || player._playerTpPhase === 'flying') {
        if (data.name === 'move_player' || data.name === 'correct_player_movement') {
          des.canceled = true
          return
        }
      }
      if (data.name === 'add_player' && data.params && player._lookupPhase === 'scanning') {
        const name = (data.params.username || data.params.name || '').toLowerCase()
        const pos = data.params.position
        if (name && pos) {
          if (name === player._lookupTargetName || name.includes(player._lookupTargetName)) {
            player._lookupPhase = 'idle'
            if (player._lookupRid) player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._lookupRid), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
            sendMsg(player, theme.line('Lookup', `§aFound §f${data.params.username || name} §a@ §f${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)}`))
            
            if (player._lookupTpAfterFound) {
              player._playerTpTarget = { x: pos.x, y: pos.y, z: pos.z }
              player._playerTpPhase = 'flying'
              sendMsg(player, theme.line('Lookup', `§7Teleporting to player...`))
            } else {
              sendMsg(player, theme.line('Lookup', '§cScanning stopped'))
            }
          } else if (player._lookupAlertOnWay) {
            sendMsg(player, `§6[!] §f${data.params.username || name} §7spotted @ §f${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)}`)
          }
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position) return
      if (!player._lookupRid) return

      if (player._playerTpPhase === 'flying') {
        player._nofallToggle = !player._nofallToggle
        if (player._nofallToggle) {
          player._nofallLastY = data.params.position?.y || 0
        } else {
          if (data.params.position) data.params.position.y = player._nofallLastY + 0.1
          if (data.params.delta) { data.params.delta.x = 0; data.params.delta.y = 0; data.params.delta.z = 0 }
        }
        stepFlight(player, data.params)
        return
      }

      player._lookupPos = data.params.position
      const pos = data.params.position

      if (player._lookupPhase === 'scanning') {
        if (player._amVirtualTicks == null) player._amVirtualTicks = data.params.ticks_alive || 0
        if (Math.abs(player._amVirtualTicks - (data.params.ticks_alive || 0)) > 5000 && player._amVirtualTicks < (data.params.ticks_alive || 0)) {
          player._amVirtualTicks = data.params.ticks_alive || 0
        }
        player._amVirtualTicks += player._timerSpeed
        data.params.ticks_alive = Math.floor(player._amVirtualTicks)

        if (pos.y < SCAN_Y - 5) { player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._lookupRid), velocity: { x: 0, y: 3, z: 0 }, tick: 0n }); return }
        if (!player._lookupScanAtCorner) {
          const ddx = MAP_MIN - pos.x, ddz = MAP_MIN - pos.z, d = Math.sqrt(ddx*ddx + ddz*ddz)
          if (d < 30) { player._lookupScanAtCorner = true; sendMsg(player, theme.line('Lookup', '§7scanning...')) }
          else { const scale = FLY_SPEED / d; player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._lookupRid), velocity: { x: ddx * scale, y: 0, z: ddz * scale }, tick: 0n }); return }
        }
        const currentTargetX = MAP_MIN + (player._lookupScanStrip * STRIP_GAP)
        const targetZ = player._lookupScanDir === 1 ? MAP_MAX : MAP_MIN
        const dz = targetZ - pos.z, dx2 = currentTargetX - pos.x
        if ((player._lookupScanDir === 1 && pos.z > MAP_MAX - 50) || (player._lookupScanDir === -1 && pos.z < MAP_MIN + 50)) {
          player._lookupScanDir *= -1; player._lookupScanStrip++
          if (player._lookupScanStrip * STRIP_GAP > MAP_SIZE) {
            player._lookupPhase = 'idle'; player._lookupScanAtCorner = false
            player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._lookupRid), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
            sendMsg(player, theme.line('Lookup', `§cPlayer not found on map.`)); return
          }
        }
        let vx = 0, vz = FLY_SPEED * player._lookupScanDir
        if (Math.abs(dx2) > 10) vx = Math.max(-FLY_SPEED, Math.min(FLY_SPEED, dx2 * 0.1))
        let vy = 0
        if (pos.y < SCAN_Y - 3) vy = 0.5
        else if (pos.y > SCAN_Y + 3) vy = -0.5
        player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._lookupRid), velocity: { x: vx, y: vy, z: vz }, tick: 0n })
      }
    })
  },

  onEnable (relay) {
    registerCommand('lookup', 'Manage scanning map for players.', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      
      if (cmd === 'stop') {
        player._lookupPhase = 'idle'
        player._playerTpPhase = 'idle'
        player._playerTpTarget = null
        if (player._lookupRid) player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._lookupRid), velocity: { x: 0, y: 0, z: 0 }, tick: 0n })
        sendMsg(player, theme.line('Lookup', '§cScanning stopped')); return
      }
      
      if (cmd === 'alert') {
        player._lookupAlertOnWay = !player._lookupAlertOnWay
        sendMsg(player, theme.line('Lookup', `§7Alert on way: §f${player._lookupAlertOnWay ? 'enabled' : 'disabled'}`))
        return
      }
      
      if (cmd === 'speed') {
        const val = parseFloat(args[1])
        if (!isNaN(val) && val >= 0.1 && val <= 10.0) {
          player._timerSpeed = val
          sendMsg(player, theme.line('Lookup', `Timer Speed §f${val}`))
        }
        return
      }
      
      if (cmd === 'scan') {
        const target = (args[1] || '').toLowerCase()
        if (!target) { sendMsg(player, theme.error('.lookup scan <name> [tp:true/false]')); return }
        
        player._lookupTargetName = target
        player._lookupTpAfterFound = (args[2] || '').toLowerCase() === 'true'
        player._lookupPhase = 'scanning'; player._lookupScanStrip = 0; player._lookupScanDir = 1; player._lookupScanAtCorner = false
        sendMsg(player, theme.line('Lookup', `§aScanning for ${target} §7(TP: ${player._lookupTpAfterFound})`))
        return
      }

      sendMsg(player, theme.line('Lookup', '.lookup scan/stop/alert/speed'))
    }, {
      action: {
        type: 'enum',
        enumName: 'LookupAction',
        values: ['scan', 'stop', 'alert', 'speed'],
        optional: true
      },
      value: {
        type: 'float',
        optional: true
      }
    })
  }
}

function stepFlight (player, authParams) {
  const pos = authParams.position
  const dest = player._playerTpTarget
  if (!dest) return

  let currentX = pos.x
  let currentY = pos.y
  let currentZ = pos.z
  let lastTickValue = authParams.tick || 0n

  while (player._playerTpPhase === 'flying') {
    const dx = dest.x - currentX
    const dy = dest.y - currentY
    const dz = dest.z - currentZ

    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

    if (dist < 0.1) {
      currentX = dest.x
      currentY = dest.y
      currentZ = dest.z

      player._playerTpPhase = 'idle'
      player._playerTpTarget = null
    } else {
      let stepLimit = 3.0
      if (dist > 1000.0) stepLimit = 3.5

      const step = Math.min(stepLimit, dist)
      const ratio = step / dist

      currentX += dx * ratio
      currentY += dy * ratio
      currentZ += dz * ratio
    }

    lastTickValue++

    if (player._playerTpPhase === 'flying') {
      player._nofallToggle = !player._nofallToggle
      let spoofedY = currentY
      if (player._nofallToggle) {
        player._nofallLastY = currentY
      } else {
        spoofedY = player._nofallLastY + 0.1
      }

      player.upstream.queue('player_auth_input', {
        ...authParams,
        position: { x: currentX, y: spoofedY, z: currentZ },
        tick: BigInt(lastTickValue),
        delta: authParams.delta ? { x: 0, y: 0, z: 0 } : undefined
      })
    }
  }

  authParams.position.x = currentX
  authParams.position.y = currentY
  authParams.position.z = currentZ
  authParams.tick = BigInt(lastTickValue)
  if (authParams.delta) { authParams.delta.x = 0; authParams.delta.y = 0; authParams.delta.z = 0 }

  player.queue('move_player', {
    runtime_id: Number(player._playerTpRid),
    position: { x: currentX, y: currentY, z: currentZ },
    pitch: authParams.pitch || 0,
    yaw: authParams.yaw || 0,
    head_yaw: authParams.yaw || 0,
    mode: 'teleport',
    on_ground: false,
    ridden_runtime_id: 0,
    teleport: { cause: 'unknown', source_entity_type: 0 },
    tick: 0n
  })

  sendMsg(player, theme.line('PlayerTP', '§aArrived!'))
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }