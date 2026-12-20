'use strict'

/**
 * SMScan — velocity serpentine map scan (boost-style) + droopyFlight for targeted TP.
 * Scan sweeps at Y=120 via set_entity_motion so chunks load without freezing.
 * .smplayertp / .coordtp / .deathtp use instant flight only while flying.
 */

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')
const { droopyFlight, applyTimerBypass } = require('../core/droopy-tp')
const { prepareInstantTp, stripFlyForTp } = require('../core/tp-prep')

const LAND_GUARD_MS = 20000
const HIGH_ALTITUDE_Y = 64

const STRIP_GAP = 190
const SCAN_Y = 120
const FLY_SPEED = 5
const ARRIVE_DIST = 1.5

const DEFAULT_BOUNDS = { minX: 50, minZ: 50, maxX: 1150, maxZ: 1150 }

module.exports = {
  name: 'SMScan',
  description: 'Map-wide player scan + targeted teleport',

  onPlayer (player, relay) {
    player._smscanActive = false
    player._smscanPhase = 'idle'
    player._smscanTarget = null
    player._smscanRid = null
    player._smscanPos = null
    player._smscanStrip = 0
    player._smscanDir = 1
    player._smscanAtCorner = false
    player._smscanWanted = null
    player._smscanDeathPos = null
    player._smscanTimerState = {}
    player._smscanPlayers = new Map()
    player._smscanRidIndex = new Map()

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._smscanRid = data.params.runtime_entity_id
        player._smscanPlayers.clear()
        player._smscanRidIndex.clear()
        return
      }

      if (data.name === 'change_dimension' || data.name === 'transfer' || data.name === 'respawn') {
        if (player._smscanActive || player._smscanPhase === 'flying') {
          cancelScan(player, 'world reset')
        }
        return
      }

      if (data.name === 'entity_event' && data.params &&
          data.params.event_id === 'death_smoke_cloud' &&
          String(data.params.runtime_entity_id) === String(player._smscanRid)) {
        if (player._smscanPos) {
          player._smscanDeathPos = { ...player._smscanPos }
          sendMessage(player, theme.line('SMScan', `death saved at §f${Math.floor(player._smscanDeathPos.x)}, ${Math.floor(player._smscanDeathPos.y)}, ${Math.floor(player._smscanDeathPos.z)}`))
        }
        if (player._smscanActive || player._smscanPhase === 'flying') {
          cancelScan(player, 'death')
        }
      }

      if (data.name === 'add_player' && data.params?.username) {
        if (player._smscanActive) recordPlayer(player, data.params)
        if (player._smscanActive && player._smscanWanted) {
          const wanted = player._smscanWanted
          const name = (data.params.username || '').toLowerCase()
          if (name === wanted || name.includes(wanted) || data.params.username.toLowerCase().includes(wanted)) {
            sendMessage(player, theme.line('SMScan', `§a✓ found §f${data.params.username}§7 — flying`))
            startFlightTo(player, player._smscanPlayers.get(name) || player._smscanPlayers.get(data.params.username))
          }
        }
      }

      if (player._smscanActive && data.name === 'move_entity' && data.params?.position) {
        const e = byRid(player, data.params.runtime_entity_id)
        if (e) {
          e.x = data.params.position.x
          e.y = data.params.position.y
          e.z = data.params.position.z
          e.last_seen = Date.now()
        }
      }

      if (player._smscanActive && data.name === 'move_entity_delta' && data.params) {
        const e = byRid(player, data.params.runtime_entity_id)
        if (e) {
          if (data.params.x !== undefined) e.x = data.params.x
          if (data.params.y !== undefined) e.y = data.params.y
          if (data.params.z !== undefined) e.z = data.params.z
          e.last_seen = Date.now()
        }
      }

      if (player._smscanPhase === 'flying') {
        if (data.name === 'move_player' || data.name === 'correct_player_movement') {
          if (data.name === 'move_player' && data.params?.position && player._smscanPos) {
            const p = data.params.position
            if (Math.abs(p.x - player._smscanPos.x) > 200 ||
                Math.abs(p.y - player._smscanPos.y) > 200 ||
                Math.abs(p.z - player._smscanPos.z) > 200) {
              cancelScan(player, 'server teleport')
              return
            }
          }
          des.canceled = true
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position) return
      player._smscanPos = data.params.position

      if (player._smscanLandGuardUntil && data.params.on_ground) {
        player._smscanLandGuardUntil = 0
      }

      if (player._smscanPhase === 'flying' && player._smscanTarget && player._smscanRid) {
        applyTimerBypass(data.params, player._smscanTimerState)
        const arrived = droopyFlight(player, data.params, player._smscanTarget, player._smscanRid, {
          arriveDistance: ARRIVE_DIST,
          tickZero: true
        })
        if (arrived) {
          player._smscanPhase = 'idle'
          player._smscanTarget = null
          player._smscanTimerState = {}
          if (player._smscanActive) {
            player._smscanActive = false
            player._smscanWanted = null
          }
          sendMessage(player, theme.line('SMScan', 'arrived'))
        }
        return
      }

      if (!player._smscanActive || !player._smscanRid) {
        player._smscanTimerState = {}
        return
      }

      if (player._smscanPhase === 'scanning') {
        scanVelocityStep(player, data.params)
      }
    })
  },

  onEnable (relay) {
    registerCommand('smscan', 'Map scan & player info (.smscan / list / info <name> / stop)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()

      if (!arg || arg === 'on' || arg === 'scan') {
        if (player._smscanActive) cancelScan(player)
        else startScan(player, null, getBounds(player))
        return
      }

      if (arg === 'off' || arg === 'stop') {
        cancelScan(player)
        return
      }

      if (arg === 'list') {
        listPlayers(player)
        return
      }

      if (arg === 'info') {
        const name = (args[1] || '').toLowerCase()
        if (!name) { sendMessage(player, theme.error('.smscan info <name>')); return }
        const e = findPlayer(player, name)
        if (!e) { sendMessage(player, theme.error(`No tracked player matching "${name}"`)); return }
        const lines = [
          theme.heading(e.displayName || name),
          `  §7coords §f${Math.floor(e.x)}, ${Math.floor(e.y)}, ${Math.floor(e.z)}`,
          `  §7rid §f${e.rid ?? '—'}`,
          `  §7last seen §f${humanAge(e.last_seen)} ago`
        ]
        sendMessage(player, lines.join('\n'))
        return
      }

      sendMessage(player, theme.line('SMScan', '.smscan / .smscan list / .smscan info <name> / .smscan stop'))
    })

    registerCommand('smplayertp', 'Scan + TP to a player (.smplayertp <name> | random)', (player, args) => {
      let raw = args.join(' ').trim()
      if (raw.startsWith('"') && raw.endsWith('"')) raw = raw.slice(1, -1)
      const name = raw.toLowerCase()
      if (!name) { sendMessage(player, theme.error('.smplayertp <name> | random')); return }

      if (name === 'random' || name === 'rand') {
        const all = [...player._smscanPlayers.values()]
        if (all.length === 0) { sendMessage(player, theme.error('No tracked players. Run .smscan first.')); return }
        const pick = all[Math.floor(Math.random() * all.length)]
        sendMessage(player, theme.line('SMScan', `§a🎲 §f${pick.displayName}§7 (${all.length} tracked)`))
        startFlightTo(player, pick)
        return
      }

      const existing = findPlayer(player, name)
      if (existing) {
        sendMessage(player, theme.line('SMScan', `§7flying to §f${existing.displayName}`))
        startFlightTo(player, existing)
        return
      }

      startScan(player, name, getBounds(player))
      sendMessage(player, theme.line('SMScan', `§7scanning for §f${raw}§7...`))
    })

    registerCommand('deathtp', 'TP to your last death location (.deathtp)', (player) => {
      if (!player._smscanRid) { sendMessage(player, theme.error('Not ready')); return }
      if (!player._smscanDeathPos) { sendMessage(player, theme.error('No death location saved.')); return }
      const d = player._smscanDeathPos
      prepareInstantTp(player, 'smscan')
      player._smscanActive = false
      player._smscanPhase = 'flying'
      player._smscanTarget = { x: d.x, y: d.y, z: d.z }
      player._smscanWanted = null
      player._smscanTimerState = {}
      sendMessage(player, theme.line('SMScan', `flying to death at §f${Math.floor(d.x)}, ${Math.floor(d.y)}, ${Math.floor(d.z)}`))
    })

    registerCommand('coordtp', 'TP to coords (.coordtp <x> <y> <z>)', (player, args) => {
      if (!player._smscanRid) { sendMessage(player, theme.error('Not ready')); return }
      if (args.length < 3) { sendMessage(player, theme.error('.coordtp <x> <y> <z>')); return }
      const x = parseFloat(args[0]), y = parseFloat(args[1]), z = parseFloat(args[2])
      if (isNaN(x) || isNaN(y) || isNaN(z)) { sendMessage(player, theme.error('Invalid coordinates')); return }
      prepareInstantTp(player, 'smscan')
      player._smscanActive = false
      player._smscanPhase = 'flying'
      player._smscanTarget = { x, y, z }
      player._smscanWanted = null
      player._smscanTimerState = {}
      sendMessage(player, theme.line('SMScan', `flying to §f${Math.floor(x)}, ${Math.floor(y)}, ${Math.floor(z)}`))
    })
  }
}

function getBounds (player) {
  return player._smscanBounds || DEFAULT_BOUNDS
}

function startScan (player, wantedName, bounds) {
  if (!player._smscanPos || !player._smscanRid) {
    sendMessage(player, theme.error('Not ready (no position yet)'))
    return
  }

  stopMotion(player)
  player._smscanPlayers.clear()
  player._smscanRidIndex.clear()
  player._smscanActive = true
  player._smscanWanted = wantedName || null
  player._smscanPhase = 'scanning'
  player._smscanTarget = null
  player._smscanStrip = 0
  player._smscanDir = 1
  player._smscanAtCorner = false
  player._smscanTimerState = {}

  const w = bounds.maxX - bounds.minX
  const h = bounds.maxZ - bounds.minZ
  const label = wantedName
    ? `— hunting §f${wantedName}§7 (${w}×${h})`
    : `— sweeping ${w}×${h} @ Y${SCAN_Y}`
  sendMessage(player, theme.toggle('SMScan', true, label))
}

function cancelScan (player, reason) {
  player._smscanActive = false
  player._smscanWanted = null
  releaseScanFlight(player)
  const extra = reason ? ` (${reason})` : ''
  sendMessage(player, theme.toggle('SMScan', false, extra))
}

function finishScan (player) {
  player._smscanActive = false
  const wanted = player._smscanWanted
  player._smscanWanted = null
  releaseScanFlight(player)
  if (wanted) {
    sendMessage(player, theme.error(`§7scan complete — §f${wanted}§7 not found`))
  } else {
    sendMessage(player, theme.line('SMScan', `§adone — §f${player._smscanPlayers.size}§a players tracked`))
  }
}

function releaseScanFlight (player) {
  stopMotion(player)
  stripFlyForTp(player)
  player._disablerWasFlying = false
  player._smscanPhase = 'idle'
  player._smscanTarget = null
  player._smscanTimerState = {}
  const pos = player._smscanPos
  if (pos && pos.y > HIGH_ALTITUDE_Y) {
    player._smscanLandGuardUntil = Date.now() + LAND_GUARD_MS
  } else {
    player._smscanLandGuardUntil = 0
  }
}

function startFlightTo (player, entry) {
  if (!entry || !player._smscanRid) return
  prepareInstantTp(player, 'smscan')
  player._smscanActive = false
  player._smscanPhase = 'flying'
  player._smscanTarget = { x: entry.x, y: entry.y + 1, z: entry.z }
  player._smscanWanted = null
  player._smscanTimerState = {}
}

function stopMotion (player) {
  if (!player._smscanRid) return
  try {
    player.queue('set_entity_motion', {
      runtime_entity_id: BigInt(player._smscanRid),
      velocity: { x: 0, y: 0, z: 0 },
      tick: 0n
    })
  } catch (e) {}
}

function scanVelocityStep (player, authParams) {
  const pos = authParams.position
  const rid = player._smscanRid
  const bounds = getBounds(player)
  const { minX, minZ, maxX, maxZ } = bounds

  if (pos.y < SCAN_Y - 5) {
    player.queue('set_entity_motion', {
      runtime_entity_id: BigInt(rid),
      velocity: { x: 0, y: 3, z: 0 },
      tick: 0n
    })
    return
  }

  if (!player._smscanAtCorner) {
    const ddx = minX - pos.x
    const ddz = minZ - pos.z
    const d = Math.hypot(ddx, ddz)
    if (d < 30) {
      player._smscanAtCorner = true
      sendMessage(player, theme.line('SMScan', '§7sweeping map...'))
    } else {
      const scale = FLY_SPEED / d
      player.queue('set_entity_motion', {
        runtime_entity_id: BigInt(rid),
        velocity: { x: ddx * scale, y: 0, z: ddz * scale },
        tick: 0n
      })
      return
    }
  }

  const currentTargetX = minX + (player._smscanStrip * STRIP_GAP)
  const targetZ = player._smscanDir === 1 ? maxZ : minZ
  const dx2 = currentTargetX - pos.x

  if ((player._smscanDir === 1 && pos.z > maxZ - 50) ||
      (player._smscanDir === -1 && pos.z < minZ + 50)) {
    player._smscanDir *= -1
    player._smscanStrip++
    const mapWidth = maxX - minX
    if (player._smscanStrip * STRIP_GAP > mapWidth + STRIP_GAP) {
      finishScan(player)
      return
    }
  }

  let vx = 0
  let vz = FLY_SPEED * player._smscanDir
  if (Math.abs(dx2) > 10) vx = Math.max(-FLY_SPEED, Math.min(FLY_SPEED, dx2 * 0.1))
  let vy = 0
  if (pos.y < SCAN_Y - 3) vy = 0.5
  else if (pos.y > SCAN_Y + 3) vy = -0.5

  player.queue('set_entity_motion', {
    runtime_entity_id: BigInt(rid),
    velocity: { x: vx, y: vy, z: vz },
    tick: 0n
  })
}

function recordPlayer (player, params) {
  const name = params.username
  const pos = params.position
  if (!name || !pos) return
  const key = name.toLowerCase()
  const existing = player._smscanPlayers.get(key) || {}
  const entry = {
    displayName: params.username,
    x: pos.x, y: pos.y, z: pos.z,
    rid: params.runtime_id != null ? params.runtime_id : existing.rid,
    last_seen: Date.now()
  }
  player._smscanPlayers.set(key, entry)
  if (entry.rid != null) player._smscanRidIndex.set(String(entry.rid), key)
  sendMessage(player, theme.line('SMScan', `+ §f${name} §7@ §f${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)}`))
}

function byRid (player, rid) {
  if (rid == null) return null
  const key = player._smscanRidIndex.get(String(rid))
  return key ? player._smscanPlayers.get(key) : null
}

function listPlayers (player) {
  if (player._smscanPlayers.size === 0) {
    sendMessage(player, theme.line('SMScan', '§7no players tracked yet — run §f.smscan'))
    return
  }
  const here = player._smscanPos || { x: 0, y: 0, z: 0 }
  const rows = []
  for (const [, info] of player._smscanPlayers) {
    const dist = Math.hypot(info.x - here.x, info.z - here.z)
    rows.push({ name: info.displayName, x: info.x, y: info.y, z: info.z, dist })
  }
  rows.sort((a, b) => a.dist - b.dist)
  const lines = [theme.heading(`Tracked Players (${rows.length})`)]
  for (const r of rows.slice(0, 30)) {
    lines.push(`  §f${r.name} §7@ ${Math.floor(r.x)}, ${Math.floor(r.y)}, ${Math.floor(r.z)} §8(${Math.floor(r.dist)}m)`)
  }
  if (rows.length > 30) lines.push(`  §8...and ${rows.length - 30} more`)
  sendMessage(player, lines.join('\n'))
}

function findPlayer (player, name) {
  if (player._smscanPlayers.has(name)) return player._smscanPlayers.get(name)
  for (const [key, e] of player._smscanPlayers) {
    if (key.includes(name)) return e
  }
  for (const e of player._smscanPlayers.values()) {
    if (e.displayName && e.displayName.toLowerCase().includes(name)) return e
  }
  return null
}

function humanAge (ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm'
  return Math.floor(s / 3600) + 'h'
}

