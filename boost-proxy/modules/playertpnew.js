'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const enumPlayers = []
const pendingForms = new WeakMap()

function sendMsg (p, t) { 
  if (p && p.queue) p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) 
}

function refreshClientEnum(player) {
  const names = Array.from(new Set(enumPlayers))
  if (names.length === 0) names.push('Searching...')
  
  const targets = ['playerscan_user', 'user', 'enumPlayers']
  for (const t of targets) {
    player.queue('soft_enum_update', { enum_name: t, options: names, action: 'set' })
    player.queue('soft_enum_update', { enum_name: t, options: names, action: 2 })
    player.queue('soft_enum_update', { enum_name: t, options: names, action: 0 })
  }
}

function instantFlight(player, authParams, dest, rid) {
  if (!dest) return
  let currentX = authParams.position.x
  let currentY = authParams.position.y
  let currentZ = authParams.position.z
  let lastTickValue = typeof authParams.tick === 'bigint' ? Number(authParams.tick) : (Number(authParams.tick) || 0)
  let isFlying = true

  while (isFlying) {
    const dx = dest.x - currentX
    const dy = dest.y - currentY
    const dz = dest.z - currentZ
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

    if (dist < 1.5) {
      currentX = dest.x
      currentY = dest.y
      currentZ = dest.z
      isFlying = false
    } else {
      const step = Math.min(3.0, dist)
      const ratio = step / dist
      currentX += dx * ratio
      currentY += dy * ratio
      currentZ += dz * ratio
    }

    lastTickValue += 3

    if (isFlying) {
      player.upstream.queue('player_auth_input', {
        ...authParams,
        position: { x: currentX, y: currentY, z: currentZ },
        tick: BigInt(lastTickValue),
        delta: authParams.delta ? { x: 0, y: 0, z: 0 } : undefined
      })
    }
  }

  authParams.position.x = currentX
  authParams.position.y = currentY
  authParams.position.z = currentZ
  authParams.tick = BigInt(lastTickValue)
  if (authParams.delta) {
    authParams.delta.x = 0
    authParams.delta.y = 0
    authParams.delta.z = 0
  }

  player.queue('move_player', {
    runtime_id: Number(rid),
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
}

function sendModalForm(player, title, content) {
  return new Promise((resolve) => {
    const formId = Math.floor(Math.random() * 100000) + 5000
    const formData = {
      type: 'modal',
      title: title,
      content: content,
      button1: 'Yes',
      button2: 'No'
    }
    if (!pendingForms.has(player)) {
      pendingForms.set(player, new Map())
    }
    pendingForms.get(player).set(formId, resolve)
    player.queue('modal_form_request', {
      form_id: formId,
      id: formId,
      data: JSON.stringify(formData)
    })
  })
}

module.exports = {
  name: 'PlayerScan',
  description: 'Scan players and handle teleportation options via enum and forms',

  onPlayer (player, relay) {
    player._scanOwnRid = 0
    player._scanPlayerList = new Map()
    player._scanPendingDest = null

    if (!pendingForms.has(player)) {
      pendingForms.set(player, new Map())
    }

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._scanOwnRid = data.params.runtime_entity_id
        player._scanPlayerList.clear()
        enumPlayers.length = 0
        refreshClientEnum(player)
      }

      if (data.name === 'change_dimension' || data.name === 'transfer') {
        player._scanPlayerList.clear()
        enumPlayers.length = 0
        refreshClientEnum(player)
      }

      if (data.name === 'player_list' && data.params?.records) {
        const type = data.params.type !== undefined ? data.params.type : data.params.records.type
        const records = data.params.records.records || (Array.isArray(data.params.records) ? data.params.records : [])

        if (type === 'add' || type === 0) {
          for (const record of records) {
            if (!record.username) continue
            const id = record.uuid || record.username
            const name = record.username
            if (!player._scanPlayerList.has(id)) {
              player._scanPlayerList.set(id, { name: name, lowerName: name.toLowerCase(), rid: null, x: null, y: null, z: null })
            }
            if (!enumPlayers.includes(name)) {
              enumPlayers.push(name)
            }
          }
          refreshClientEnum(player)
        } else if (type === 'remove' || type === 1) {
          for (const record of records) {
            const id = record.uuid || record.username
            if (id && player._scanPlayerList.has(id)) {
              const cached = player._scanPlayerList.get(id)
              const idx = enumPlayers.indexOf(cached.name)
              if (idx !== -1) {
                enumPlayers.splice(idx, 1)
              }
              player._scanPlayerList.delete(id)
            }
          }
          refreshClientEnum(player)
        }
      }

      if (data.name === 'add_player' && data.params) {
        const name = data.params.username || data.params.name || ''
        const pos = data.params.position
        const rid = data.params.runtime_id
        if (name && pos) {
          const lowerName = name.toLowerCase()
          if (!enumPlayers.includes(name)) {
            enumPlayers.push(name)
          }
          const id = data.params.uuid || name
          if (!player._scanPlayerList.has(id)) {
            player._scanPlayerList.set(id, { name: name, lowerName: lowerName, rid: rid, x: pos.x, y: pos.y, z: pos.z })
          } else {
            const p = player._scanPlayerList.get(id)
            p.rid = rid
            p.x = pos.x
            p.y = pos.y
            p.z = pos.z
          }
          refreshClientEnum(player)
        }
      }

      if (data.name === 'remove_player' && data.params) {
        for (const [id, p] of player._scanPlayerList.entries()) {
          if (String(p.rid) === String(data.params.runtime_entity_id)) {
            const idx = enumPlayers.indexOf(p.name)
            if (idx !== -1) {
              enumPlayers.splice(idx, 1)
            }
            player._scanPlayerList.delete(id)
            break
          }
        }
        refreshClientEnum(player)
      }

      if (data.name === 'move_player' && data.params) {
        for (const p of player._scanPlayerList.values()) {
          if (String(p.rid) === String(data.params.runtime_id) && data.params.position) {
            p.x = data.params.position.x
            p.y = data.params.position.y
            p.z = data.params.position.z
            break
          }
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name === 'modal_form_response') {
        const p = data.params
        const callbacks = pendingForms.get(player)
        if (callbacks && callbacks.has(p.form_id)) {
          const cb = callbacks.get(p.form_id)
          callbacks.delete(p.form_id)
          let parsed = null
          if (p.has_response_data && p.data) {
            try {
              parsed = JSON.parse(p.data)
            } catch (e) {}
          }
          cb(parsed)
        }
      }

      if (data.name === 'player_auth_input' && player._scanPendingDest) {
        const dest = player._scanPendingDest
        player._scanPendingDest = null
        instantFlight(player, data.params, dest, player._scanOwnRid || 0)
      }
    })
  },

  onEnable (relay) {
    registerCommand('playerscan', 'Scan and teleport to players', async (player, args) => {
      if (!args[0]) return
      const targetName = args[0].toLowerCase()
      const tpParam = args[1] === 'true'
      const showFormParam = args[2] === 'true'

      let targetData = null
      for (const p of player._scanPlayerList.values()) {
        if (p.lowerName === targetName) {
          targetData = p
          break
        }
      }

      if (!targetData || targetData.x === null) {
        sendMsg(player, '§cPlayer details or coordinates not tracked yet.')
        return
      }

      if (tpParam) {
        if (showFormParam) {
          const res = await sendModalForm(player, '§6§lPlayer Scanner', 'Found! Do you want to tp to this player?')
          if (res === true) {
            player._scanPendingDest = { x: targetData.x, y: targetData.y + 1.5, z: targetData.z }
            sendMsg(player, `§aTeleporting to ${targetData.name}...`)
          }
        } else {
          player._scanPendingDest = { x: targetData.x, y: targetData.y + 1.5, z: targetData.z }
          sendMsg(player, `§aTeleporting to ${targetData.name}...`)
        }
      } else {
        sendMsg(player, `§e[PlayerScan] ${targetData.name} Coords -> X: ${targetData.x.toFixed(1)} Y: ${targetData.y.toFixed(1)} Z: ${targetData.z.toFixed(1)}`)
      }
    }, {
      user: {
        type: 'soft_enum',
        enumName: 'playerscan_user',
        values: enumPlayers,
        optional: false
      },
      tp: {
        type: 'enum',
        values: ['true', 'false'],
        optional: true
      },
      showform: {
        type: 'enum',
        values: ['true', 'false'],
        optional: true
      }
    })
  }
}