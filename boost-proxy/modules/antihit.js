'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const DEFAULT_HEIGHT = 10
const DEFAULT_RANGE  = 100
const FLY_SPEED      = 3.0    // velocity magnitude cap toward the goal
const HOVER_VY       = 0.05   // tiny upward push when hovering at goal
const REGRANT_TICKS  = 2      // re-send update_abilities every Nth tick

module.exports = {
  name: 'AntiHit',
  description: 'No-clip fly above closest enemy (cfly-style abilities + velocity)',

  onPlayer (player, relay) {
    if (player._antihitEnabled === undefined) player._antihitEnabled = false
    if (player._antihitHeight  === undefined) player._antihitHeight  = DEFAULT_HEIGHT
    if (player._antihitRange   === undefined) player._antihitRange   = DEFAULT_RANGE
    player._antihitTick = 0

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._runtimeId = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position) return
      if (!player._antihitEnabled || !player._runtimeId) return
      const params = data.params
      const pos = params.position
      const entities = player._kaEntities
      if (!entities || entities.size === 0) return

      // Closest valid enemy in range.
      let target = null, bestDist = player._antihitRange
      for (const [rid, ent] of entities) {
        if (rid === player._runtimeId) continue
        if (ent.type && ent.type !== 'player') continue
        if (ent.isNpc) continue
        if (player._friends && player._friends.has((ent.name || '').toLowerCase())) continue
        const dx = ent.x - pos.x, dy = ent.y - pos.y, dz = ent.z - pos.z
        const d = Math.sqrt(dx*dx + dy*dy + dz*dz)
        if (d < bestDist) { bestDist = d; target = ent }
      }
      if (!target) return

      // Keep noclip+flying sticky — Bedrock occasionally resets abilities,
      // so we re-grant every couple of ticks (same pattern disabler uses).
      player._antihitTick++
      if (player._antihitTick % REGRANT_TICKS === 0) grantNoclipFly(player)

      // Velocity push toward goal — 10 blocks above the target by default.
      const goalX = target.x
      const goalY = target.y + player._antihitHeight
      const goalZ = target.z

      const dx = goalX - pos.x
      const dy = goalY - pos.y
      const dz = goalZ - pos.z
      const dist = Math.sqrt(dx*dx + dy*dy + dz*dz)

      let vx, vy, vz
      if (dist < 0.5) {
        vx = 0; vy = HOVER_VY; vz = 0
      } else {
        const s = Math.min(FLY_SPEED / dist, 1)
        vx = dx * s
        vy = dy * s
        vz = dz * s
      }

      player.queue('set_entity_motion', {
        runtime_entity_id: BigInt(player._runtimeId),
        velocity: { x: vx, y: vy, z: vz },
        tick: typeof params.tick === 'bigint' ? params.tick : BigInt(params.tick || 0)
      })
    })
  },

  onEnable (relay) {
    registerCommand('antihit', 'No-clip fly above enemy (.antihit on/off/height/range)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') {
        player._antihitEnabled = true
        grantNoclipFly(player)
        sendMsg(player, theme.toggle('AntiHit', true, `— ${player._antihitHeight} above target · ${player._antihitRange}m`))
      } else if (arg === 'off') {
        player._antihitEnabled = false
        revokeNoclipFly(player)
        sendMsg(player, theme.toggle('AntiHit', false))
      } else if (arg === 'height') {
        const v = parseFloat(args[1])
        if (isNaN(v) || v < 1 || v > 30) { sendMsg(player, theme.error('1-30')); return }
        player._antihitHeight = v; sendMsg(player, theme.line('AntiHit', `height §f${v}`))
      } else if (arg === 'range') {
        const v = parseFloat(args[1])
        if (isNaN(v) || v < 5 || v > 200) { sendMsg(player, theme.error('5-200')); return }
        player._antihitRange = v; sendMsg(player, theme.line('AntiHit', `range §f${v}m`))
      } else {
        sendMsg(player, theme.line('AntiHit', `is ${theme.status(player._antihitEnabled)} §7· height §f${player._antihitHeight} §7· range §f${player._antihitRange}m`))
      }
    })
  }
}

// Grant client-side creative abilities so the player can fly + no-clip
// without server validation kicking in. Same packet shape as disabler.js.
function grantNoclipFly (player) {
  const rid = player._runtimeId
  if (!rid) return
  player.queue('update_abilities', {
    entity_unique_id: BigInt(rid),
    permission_level: 'member',
    command_permission: 'normal',
    abilities: [{
      type: 'base',
      allowed: { build: true, mine: true, doors_and_switches: true, open_containers: true, attack_players: true, attack_mobs: true, operator_commands: true, teleport: true, invulnerable: true, flying: true, may_fly: true, instant_build: true, lightning: true, fly_speed: true, walk_speed: true, muted: true, world_builder: true, no_clip: true, privileged_builder: true },
      enabled: { build: true, mine: true, doors_and_switches: true, open_containers: true, attack_players: true, attack_mobs: true, operator_commands: false, teleport: false, invulnerable: false, flying: true, may_fly: true, instant_build: false, lightning: false, fly_speed: true, walk_speed: true, muted: false, world_builder: false, no_clip: true, privileged_builder: false },
      fly_speed: 0.05000000074505806,
      vertical_fly_speed: 0.05000000074505806,
      walk_speed: 0.10000000149011612
    }]
  })
}

function revokeNoclipFly (player) {
  if (player._runtimeId) {
    player.queue('set_player_game_type', { gamemode: 'survival' })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }

