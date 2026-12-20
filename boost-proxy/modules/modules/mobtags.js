'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'MobTags',

  onPlayer(player) {
    if (player._mtagsEnabled === undefined) player._mtagsEnabled = false
    if (player._mtagsRange === undefined) player._mtagsRange = 80

    player._mtags = new Map()
    player._mtagsNextRid = 1400000

    player.on('clientbound', (data) => {
      if (!data || !data.name) return

      if (
        data.name === 'change_dimension' ||
        data.name === 'transfer' ||
        data.name === 'start_game' ||
        data.name === 'respawn'
      ) {
        clearAll(player)
        return
      }

      if (data.name === 'remove_entity' && data.params) {
        clearTag(player, String(data.params.entity_id_self))
      }

      if (data.name === 'add_entity' || data.name === 'add_actor') {
        const p = data.params
        if (!p || !p.position) return
        const id = String(p.runtime_id || p.runtime_entity_id)
        player._mtags.set(id, {
          type: p.entity_type || 'mob',
          x: p.position.x,
          y: p.position.y,
          z: p.position.z
        })
      }

      if (data.name === 'move_entity' || data.name === 'move_actor') {
        const p = data.params
        if (!p || !p.position) return
        const id = String(p.runtime_id || p.runtime_entity_id)
        const ent = player._mtags.get(id)
        if (!ent) return
        ent.x = p.position.x
        ent.y = p.position.y
        ent.z = p.position.z
        if (player._mtagsEnabled) updateTag(player, id, ent)
      }
    })
  },

  onEnable() {
    registerCommand('mobtags', 'MobTags toggle', (player, args) => {
      const a = (args[0] || '').toLowerCase()
      if (a === 'on') {
        player._mtagsEnabled = true
        send(player, theme.toggle('MobTags', true))
      } else if (a === 'off') {
        player._mtagsEnabled = false
        clearAll(player)
        send(player, theme.toggle('MobTags', false))
      }
    })
  }
}

function updateTag(player, id, ent) {
  if (!player._pespPos) return
  if (!ent) return

  const pos = player._pespPos
  if (typeof ent.x !== 'number' || typeof pos.x !== 'number') return

  const dx = ent.x - pos.x
  const dy = ent.y - pos.y
  const dz = ent.z - pos.z
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
  if (!isFinite(dist)) return
  if (dist > player._mtagsRange) return

  const name = String(ent.type || 'mob').replace('minecraft:', '')
  const label = `§e§l${name}\n§7${Math.round(dist)}m`

  const rid = player._mtagsNextRid++

  player.queue('add_entity', {
    unique_id: BigInt(rid),
    runtime_id: BigInt(rid),
    entity_type: 'minecraft:armor_stand',
    position: { x: ent.x, y: ent.y + 1.2, z: ent.z },
    velocity: { x: 0, y: 0, z: 0 },
    pitch: 0,
    yaw: 0,
    attributes: [],
    metadata: [
      { key: 'nametag', type: 'string', value: label },
      { key: 'scale', type: 'float', value: 0.01 },
      { key: 'always_show_nametag', type: 'byte', value: 1 }
    ]
  })

  player._mtags.set(id, { ...ent, tagRid: rid })
}

function clearTag(player, id) {
  const t = player._mtags.get(id)
  if (!t) return
  try {
    player.queue('remove_entity', { entity_id_self: BigInt(t.tagRid) })
  } catch {}
  player._mtags.delete(id)
}

function clearAll(player) {
  for (const id of player._mtags.keys()) clearTag(player, id)
  player._mtags.clear()
}

function send(p, m) {
  if (typeof m !== 'string') return
  p.queue('text', {
    type: 'system',
    message: String(m),
    needs_translation: false
  })
}
