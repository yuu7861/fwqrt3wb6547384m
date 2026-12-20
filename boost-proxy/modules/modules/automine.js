'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')
const theme = require('../core/theme')
const { ensureTracker, registerOreConsumer } = require('./ore-tracker')
const { lavaThreatActive } = require('../core/automine/lava-hazards')
const {
  ORE_ALIASES,
  initLegacyState,
  startAutomine,
  stopAutomine,
  resolveOreNames,
  getState,
  clusterCentroid,
  finishClusterPhase,
  doNextVein
} = require('../core/automine/orchestrator')
const { STAGE } = require('../core/automine/stages')
const { resetOreMinerState } = require('../core/automine/ore-miner')

function shouldBlockMovement (player, data) {
  if (!player._automineEnabled) return false
  const phase = player._amPhase
  if (!phase || phase === STAGE.IDLE) return false
  if (data.name === 'move_player' && data.params?.mode === 'teleport') return false
  return data.name === 'move_player' || data.name === 'correct_player_movement'
}

module.exports = {
  name: 'AutoMine',
  description: 'TP to cluster centroid, zip-style mine, pickup',

  onPlayer (player) {
    initLegacyState(player)
    const tr = ensureTracker(player)
    player._oreMap = tr.map
    player._amLavaMap = tr.lava
    player._amGravelMap = tr.gravel

    registerOreConsumer(player, {
      onLava () {
        if (!player._automineEnabled) return
        const phase = player._amPhase
        if (phase !== STAGE.FLYING && phase !== STAGE.VERIFY && phase !== STAGE.CLUSTER) return
        if (!lavaThreatActive(player)) return
        console.log('[AutoMine] lava update near player — aborting')
        if (phase === STAGE.CLUSTER) {
          finishClusterPhase(player)
        } else {
          player._amTarget = null
          player._amPhase = STAGE.IDLE
          doNextVein(player)
        }
      }
    })

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._amRid = data.params.runtime_entity_id
        tr.map.clear()
        tr.lava.clear()
        tr.gravel.clear()
        stopAutomine(player)
        try {
          const states = data.params.itemstates || []
          player._amPickaxeIds = new Set()
          for (const it of states) {
            const nm = (it && (it.name || it.name_string || '')) + ''
            if (nm.includes('_pickaxe')) {
              const id = (it.runtime_id !== undefined) ? it.runtime_id : it.id
              if (typeof id === 'number') player._amPickaxeIds.add(id)
            }
          }
        } catch (e) {
          player._amPickaxeIds = new Set()
        }
        player._amHeldItem = { network_id: 0 }
        player._amHotbarSlot = 0
        player._amHotbarItems = []
        return
      }

      if (data.name === 'change_dimension' || data.name === 'transfer') {
        tr.map.clear()
        tr.lava.clear()
        tr.gravel.clear()
        stopAutomine(player)
        return
      }

      if (data.name === 'mob_equipment' && data.params && player._amRid &&
          String(data.params.runtime_entity_id) === String(player._amRid)) {
        if (data.params.item) player._amHeldItem = data.params.item
        if (typeof data.params.hotbar_slot === 'number') player._amHotbarSlot = data.params.hotbar_slot
      }
      if (data.name === 'player_hotbar' && typeof data.params?.selected_hotbar_slot === 'number') {
        player._amHotbarSlot = data.params.selected_hotbar_slot
      }
      if (data.name === 'inventory_content' && data.params && Array.isArray(data.params.input)) {
        const wid = data.params.window_id
        if (wid === 0 || wid === 'inventory') {
          player._amHotbarItems = data.params.input.slice(0, 9)
        }
      }
      if (data.name === 'inventory_slot' && data.params &&
          (data.params.window_id === 0 || data.params.window_id === 'inventory')) {
        const slot = data.params.slot
        if (typeof slot === 'number' && slot < 9) {
          if (!player._amHotbarItems) player._amHotbarItems = []
          player._amHotbarItems[slot] = data.params.item
        }
      }

      if (!player._automineEnabled && player._amPhase === STAGE.IDLE) return

      if (shouldBlockMovement(player, data)) {
        if (data.name === 'move_player' && data.params?.position && player._amPos) {
          const p = data.params.position
          if (Math.abs(p.x - player._amPos.x) > 200 ||
              Math.abs(p.y - player._amPos.y) > 200 ||
              Math.abs(p.z - player._amPos.z) > 200) {
            stopAutomine(player, ' (server teleport)')
            return
          }
        }
        des.canceled = true
      }

      if (data.name === 'entity_event' && data.params && player._amRid) {
        if (data.params.event_id === 'death_smoke_cloud' &&
            String(data.params.runtime_entity_id) === String(player._amRid)) {
          stopAutomine(player, ' (death)')
        }
      }
      if (data.name === 'set_health' && data.params?.health <= 0 && player._automineEnabled) {
        stopAutomine(player, ' (death)')
      }
      if (data.name === 'respawn' && player._automineEnabled) {
        stopAutomine(player, ' (respawn)')
      }
    })
  },

  onEnable () {
    registerCommand('automine', 'Auto-mine ores — TPMine TP + break (.automine on/off/<ore>)', (player, args) => {
      const cmd = (args[0] || '').toLowerCase()
      const st = getState(player)

      if (cmd === 'on') {
        if (st.blockNames.length === 0 && player._amFilter) {
          const f = player._amFilter.split('|').map(s => `minecraft:${s}`)
          startAutomine(player, f, player._amFilter)
        } else if (st.blockNames.length) {
          startAutomine(player, st.blockNames, st.alias)
        } else {
          startAutomine(player, [], null)
        }
        sendMessage(player, theme.toggle('AutoMine', true, '— TPMine flight veins'))
        return
      }

      if (cmd === 'off') {
        stopAutomine(player)
        sendMessage(player, theme.toggle('AutoMine', false))
        return
      }

      if (cmd === 'stop') {
        resetOreMinerState(player)
        player._amPhase = STAGE.IDLE
        sendMessage(player, theme.line('AutoMine', '§7stopped'))
        return
      }

      if (cmd === 'filter') {
        const f = (args[1] || '').toLowerCase()
        if (!f || f === 'clear' || f === 'none') {
          player._amFilter = null
          st.blockNames = []
          st.alias = null
          sendMessage(player, theme.line('AutoMine', '§7filter cleared'))
        } else {
          const { names, alias } = resolveOreNames([f])
          st.blockNames = names
          st.alias = alias
          player._amFilter = f
          sendMessage(player, theme.line('AutoMine', `§7filter: §f${f}`))
        }
        return
      }

      if (cmd === 'radius') {
        const n = parseInt(args[1], 10)
        if (Number.isNaN(n) || n < 8 || n > 256) {
          sendMessage(player, theme.line('AutoMine', '§7radius: §e8-256'))
          return
        }
        st.radius = n
        sendMessage(player, theme.line('AutoMine', `§7radius: §f${n}`))
        return
      }

      if (cmd === 'pickup') {
        const sub = (args[1] || '').toLowerCase()
        player._amPickupEnabled = sub === 'on' ? true : sub === 'off' ? false : !player._amPickupEnabled
        sendMessage(player, theme.line('AutoMine', `§7pickup ${player._amPickupEnabled ? '§aON' : '§cOFF'}`))
        return
      }

      if (cmd === 'list') {
        showNearest(player, (args[1] || '').toLowerCase())
        return
      }

      if (cmd === 'status') {
        const counts = {}
        for (const ore of (player._oreMap?.values() || [])) {
          counts[ore.name] = (counts[ore.name] || 0) + 1
        }
        const lines = [
          theme.line('AutoMine', player._automineEnabled ? '§aON' : '§cOFF'),
          `§7Phase: §f${player._amPhase}`,
          `§7Ores: §f${player._oreMap?.size || 0}`,
          `§7Filter: §f${st.alias || player._amFilter || '(all)'}`,
          `§7Radius: §f${st.radius}`,
          `§7Queue: §f${player._amQueue?.length || 0}`,
          `§7Pickup: §f${player._amPickupEnabled !== false ? 'on' : 'off'}`
        ]
        for (const [n, c] of Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8)) {
          lines.push(`  §d${n.replace('minecraft:', '')}: §f${c}`)
        }
        sendMessage(player, lines.join('\n'))
        return
      }

      if (cmd === 'clear') {
        player._oreMap?.clear()
        sendMessage(player, theme.line('AutoMine', '§7ore map cleared'))
        return
      }

      if (!cmd) {
        sendMessage(player, theme.line('AutoMine', '.automine on/off/<ore> filter/list/status/radius'))
        return
      }

      const tokens = args.filter(Boolean)
      const unknown = tokens.find(t => {
        const k = t.toLowerCase()
        if (ORE_ALIASES.has(k)) return false
        if (k.includes('ore') || k === 'ancient_debris' || k.startsWith('deepslate_')) return false
        return true
      })
      if (unknown) {
        const names = [...ORE_ALIASES.keys()].join(', ')
        sendMessage(player, theme.error(`Unknown ore "${unknown}" — try: ${names}`))
        return
      }

      const { names, alias } = resolveOreNames(tokens)
      if (!names.length) {
        sendMessage(player, theme.line('AutoMine', '.automine on/off/<ore> — e.g. .automine iron'))
        return
      }

      st.blockNames = names
      st.alias = alias
      startAutomine(player, names, alias)
      sendMessage(player, theme.toggle('AutoMine', true, `— §f${alias}`))
    }, {
      action: {
        type: 'enum',
        enumName: 'AutoMineAction',
        values: ['on', 'off', 'stop', 'filter', 'radius', 'pickup', 'list', 'status', 'clear'],
        optional: true
      },
      value: {
        type: 'string',
        optional: true
      }
    })
  }
}

function showNearest (player, filter) {
  const map = player._oreMap
  if (!map || map.size === 0) {
    sendMessage(player, theme.error('No ores tracked yet — walk around to load chunks.'))
    return
  }
  const pos = player._amPos || { x: 0, y: 0, z: 0 }
  let entries = [...map.values()]
  if (filter) entries = entries.filter(o => o.name.includes(filter))
  entries = entries
    .map(o => ({ ...o, dist: Math.hypot(o.x - pos.x, o.y - pos.y, o.z - pos.z) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 15)
  const lines = [theme.heading(`Ores${filter ? ` (${filter})` : ''}`)]
  for (const o of entries) {
    lines.push(`  §d${o.name.replace('minecraft:', '')} §7@ §f${o.x}, ${o.y}, ${o.z} §8(${Math.floor(o.dist)}m)`)
  }
  sendMessage(player, lines.join('\n'))
}

module.exports.clusterCentroid = clusterCentroid