'use strict'

const { kaEq } = require('../core/ka-entities')

/**
 * Tracers — Bead-line tracers via fake armor_stand entities.
 * ─────────────────────────────────────────────────────────────────────────
 * For every enemy player in range we spawn N invisible armor_stands evenly
 * spaced along the line from the local player's torso to the target's
 * chest. Each stand wears a colored glyph as a nametag, which renders
 * through walls.
 *
 *   .tracers on / off
 *   .tracers range <10-200>
 *   .tracers color purple|pink|red|white|green|blue|yellow|cyan
 *   .tracers density <4-16>     (beads per line)
 *   .tracers glyph <•|·|■|▎|▍|*|+|◆>
 *
 * Auto-cleans on death/respawn/dimension/transfer. Skips friends and NPCs.
 * Position updates use despawn+respawn each cycle so beads never get
 * stuck floating where they were first spawned.
 */

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

// ─── Config defaults ─────────────────────────────────────────────────────
const BASE_FAKE_RID    = 1100000   // far above storageesp (900000) to avoid collision
const DEFAULT_BEADS    = 18
const UPDATE_TICKS     = 1         // every tick = 20x/sec at 20tps
const DEFAULT_RANGE    = 80
const MAX_TARGETS      = 5
const DEFAULT_COLOR    = '§5'      // purple
const DEFAULT_GLYPH    = '▪'       // small black square — denser line look
// Bedrock floats nametags above an entity's hitbox. Even with bbox_height=0
// there's a fixed render-side offset, so subtract it from spawn Y so the
// visible nametag lands *on* the line instead of above it.
const NAMETAG_OFFSET_Y = 1.3

const COLOR_MAP = {
  purple: '§5', pink: '§d', red: '§c', white: '§f',
  green: '§a', blue: '§9', yellow: '§e', cyan: '§b'
}
const GLYPH_OK = ['•', '·', '■', '█', '▪', '▫', '▎', '▍', '*', '+', '◆']

module.exports = {
  name: 'Tracers',
  description: 'Bead-line tracers via fake entities (.tracers)',

  onPlayer (player, relay) {
    if (player._tracersEnabled === undefined) player._tracersEnabled = false
    if (player._tracersRange   === undefined) player._tracersRange   = DEFAULT_RANGE
    if (player._tracersColor   === undefined) player._tracersColor   = DEFAULT_COLOR
    if (player._tracersBeads   === undefined) player._tracersBeads   = DEFAULT_BEADS
    if (player._tracersGlyph   === undefined) player._tracersGlyph   = DEFAULT_GLYPH
    player._tracersLines   = new Map()    // targetRid -> [beadRid, beadRid, ...]
    player._tracersNextRid = BASE_FAKE_RID
    player._tracersPos     = null
    player._tracersTick    = 0

    player.on('clientbound', (data) => {
      if (!data || !data.name) return
      // Reset on world transitions — the client throws all entities away,
      // so any stale runtime IDs we'd spawn against would dangle.
      if (data.name === 'change_dimension' ||
          data.name === 'transfer' ||
          data.name === 'start_game' ||
          data.name === 'respawn') {
        clearAll(player)
        player._tracersNextRid = BASE_FAKE_RID
        return
      }
      // If the killaura entity tracker reports a player removed, prune their line.
      if (data.name === 'remove_entity' && data.params) {
        const rid = data.params.entity_id_self
        if (player._tracersLines.has(rid)) clearLine(player, rid)
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params || !data.params.position) return
      player._tracersPos = data.params.position
      if (!player._tracersEnabled) return
      player._tracersTick++
      if (player._tracersTick % UPDATE_TICKS !== 0) return
      updateLines(player)
    })
  },

  onEnable (relay) {
    registerCommand('tracers',
      'Bead-line tracers (.tracers on/off/range/color/density/glyph)',
      (player, args) => {
        const a = (args[0] || '').toLowerCase()

        if (a === 'on') {
          player._tracersEnabled = true
          sendMsg(player, theme.toggle('Tracers', true,
            `— ${player._tracersRange}m · ${player._tracersBeads} beads`))

        } else if (a === 'off') {
          player._tracersEnabled = false
          clearAll(player)
          sendMsg(player, theme.toggle('Tracers', false))

        } else if (a === 'range') {
          const n = parseInt(args[1])
          if (n >= 10 && n <= 200) {
            player._tracersRange = n
            sendMsg(player, theme.line('Tracers', `§7range §f${n}m`))
          } else sendMsg(player, theme.error('range 10-200'))

        } else if (a === 'color') {
          const v = (args[1] || '').toLowerCase()
          if (!COLOR_MAP[v]) {
            sendMsg(player, theme.error(`color: ${Object.keys(COLOR_MAP).join(', ')}`))
            return
          }
          player._tracersColor = COLOR_MAP[v]
          sendMsg(player, theme.line('Tracers', `§7color ${COLOR_MAP[v]}■`))

        } else if (a === 'density') {
          const n = parseInt(args[1])
          if (n >= 4 && n <= 32) {
            player._tracersBeads = n
            clearAll(player)
            sendMsg(player, theme.line('Tracers', `§7density §f${n}`))
          } else sendMsg(player, theme.error('density 4-32'))

        } else if (a === 'glyph') {
          const g = args[1] || ''
          if (!GLYPH_OK.includes(g)) {
            sendMsg(player, theme.error(`glyph: ${GLYPH_OK.join(' ')}`))
            return
          }
          player._tracersGlyph = g
          clearAll(player)
          sendMsg(player, theme.line('Tracers', `§7glyph ${player._tracersColor}${g}`))

        } else {
          sendMsg(player, theme.line('Tracers',
            `is ${theme.status(player._tracersEnabled)} §7· ${player._tracersRange}m · ${player._tracersBeads} beads · ${player._tracersColor}${player._tracersGlyph}`))
        }
      })
  }
}

// ─── Update / spawn / clear ──────────────────────────────────────────────

function updateLines (player) {
  const entities = player._kaEntities
  if (!entities || !player._tracersPos) return
  const myRid = player._kaRuntimeId

  const targets = []
  for (const [rid, ent] of entities) {
    if (kaEq(rid, myRid)) continue
    if (ent.type !== 'player') continue
    if (ent.isNpc) continue
    if (player._friends && player._friends.has(ent.name)) continue
    if (ent.stillTicks > 200) continue
    const dx = ent.x - player._tracersPos.x
    const dy = ent.y - player._tracersPos.y
    const dz = ent.z - player._tracersPos.z
    const dist = Math.sqrt(dx*dx + dy*dy + dz*dz)
    if (dist > player._tracersRange || dist < 1.5) continue
    targets.push({ rid, ent, dist })
  }
  targets.sort((a, b) => a.dist - b.dist)
  if (targets.length > MAX_TARGETS) targets.length = MAX_TARGETS

  // Always tear the entire previous frame down before drawing the new one.
  // Despawn-respawn is the only way to reliably reposition fake entities
  // on protocols that don't honor outbound move_entity for synthetic RIDs.
  clearAll(player)

  // Draw fresh beads at this frame's positions.
  for (const t of targets) spawnLine(player, t)
}

function spawnLine (player, t) {
  const beads = []
  for (let i = 0; i < player._tracersBeads; i++) {
    const rid = player._tracersNextRid++
    spawnBead(player, rid, beadPos(player, t, i))
    beads.push(rid)
  }
  player._tracersLines.set(t.rid, beads)
}

function beadPos (player, t, i) {
  // Evenly distribute beads strictly between the two endpoints.
  const r = (i + 1) / (player._tracersBeads + 1)
  // Subtract NAMETAG_OFFSET_Y so the visible nametag (which floats above
  // the spawn point) lands on the line instead of hovering above it.
  const sx = player._tracersPos.x
  const sy = player._tracersPos.y - 0.62 - NAMETAG_OFFSET_Y    // local torso, offset-corrected
  const sz = player._tracersPos.z
  const ex = t.ent.x
  const ey = t.ent.y + 0.9 - NAMETAG_OFFSET_Y                  // target chest, offset-corrected
  const ez = t.ent.z
  return {
    x: sx + (ex - sx) * r,
    y: sy + (ey - sy) * r,
    z: sz + (ez - sz) * r
  }
}

function spawnBead (player, rid, pos) {
  const tag = `${player._tracersColor}§l${player._tracersGlyph}`
  try {
    player.queue('add_entity', {
      unique_id: BigInt(-rid),
      runtime_id: BigInt(rid),
      entity_type: 'minecraft:armor_stand',
      position: { x: pos.x, y: pos.y, z: pos.z },
      velocity: { x: 0, y: 0, z: 0 },
      pitch: 0, yaw: 0, head_yaw: 0, body_yaw: 0,
      attributes: [],
      metadata: [
        { key: 'flags', type: 'long', value: {
          no_ai: true,
          can_show_nametag: true,
          always_show_nametag: true,
          affected_by_gravity: false,
          has_collision: false
        } },
        { key: 'nametag',              type: 'string', value: tag },
        { key: 'scale',                type: 'float',  value: 0.01 },
        { key: 'boundingbox_width',    type: 'float',  value: 0 },
        { key: 'boundingbox_height',   type: 'float',  value: 0 },
        { key: 'always_show_nametag',  type: 'byte',   value: 1 }
      ],
      properties: { ints: [], floats: [] },
      links: []
    })
  } catch (e) {
    console.log('[tracers] spawn error:', e.message)
  }
}

function clearLine (player, targetRid) {
  const beads = player._tracersLines.get(targetRid)
  if (!beads) return
  for (const rid of beads) {
    // Bedrock's remove_entity uses the entity's unique_id (which we spawned
    // as BigInt(-rid)), NOT the runtime_id. Send both forms to cover any
    // protocol-version quirks.
    try { player.queue('remove_entity', { entity_id_self: BigInt(-rid) }) } catch (e) {}
    try { player.queue('remove_entity', { entity_id_self: BigInt(rid) }) } catch (e) {}
  }
  player._tracersLines.delete(targetRid)
}

function clearAll (player) {
  for (const targetRid of [...player._tracersLines.keys()]) clearLine(player, targetRid)
  player._tracersLines.clear()
}

function sendMsg (p, t) {
  p.queue('text', {
    type: 'system', needs_translation: false, category: 0,
    message: t, xuid: '', platform_chat_id: '', has_filtered_message: false
  })
}
