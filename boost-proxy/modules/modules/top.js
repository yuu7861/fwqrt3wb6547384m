'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const RISE_SPEED = 9
const MAX_PACKET_STEP = 3.0
const DEFAULT_SURFACE_Y = 120

module.exports = {
  name: 'Top',
  description: 'Teleport up to the surface instantly',

  onPlayer (player, relay) {
    if (player._topEnabled === undefined) player._topEnabled = false
    player._topRid = null
    player._topPos = null
    player._topTargetOverride = null
    player._chunkBlocks = new Map()

    player.on('clientbound', (data, des) => {
      if (data.name === 'start_game' && data.params) {
        player._topRid = data.params.runtime_entity_id
        player._topEnabled = false
        player._chunkBlocks.clear()
      }
      if (data.name === 'change_dimension' || data.name === 'transfer') {
        player._topEnabled = false
        player._chunkBlocks.clear()
      }
      if (data.name === 'set_health' && data.params?.health <= 0) player._topEnabled = false
      if (data.name === 'respawn') player._topEnabled = false

      if (data.name === 'level_chunk' && data.params) {
        const cx = data.params.x
        const cz = data.params.z
        const cacheKey = `${cx},${cz}`
        
        if (data.params.payload) {
          const blocks = parseChunkSurface(data.params.payload, data.params.sub_chunk_count)
          if (blocks) player._chunkBlocks.set(cacheKey, blocks)
        }
      }

      if (player._topEnabled) {
        if (data.name === 'move_player' || data.name === 'correct_player_movement') {
          if (data.name === 'move_player' && data.params?.position && player._topPos) {
            const p = data.params.position
            if (Math.abs(p.x - player._topPos.x) > 200 || Math.abs(p.y - player._topPos.y) > 200 || Math.abs(p.z - player._topPos.z) > 200) {
              player._topEnabled = false
              sendMsg(player, theme.toggle('Top', false) + ' (server teleport)')
              return
            }
          }
          des.canceled = true
        }
      }
    })

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !data.params?.position || !player._topRid) return
      
      if (!player._topEnabled) {
        player._topPos = data.params.position
        return
      }

      executeInstantRise(player, data.params)
    })
  },

  onEnable (relay) {
    registerCommand('top', 'Teleport instantly to the surface (.top [y])', (player, args) => {
      if (!player._topRid || !player._topPos) { 
        sendMsg(player, theme.error('Not ready — join a world first'))
        return 
      }
      
      const arg = args[0]
      if (arg) {
        const customY = parseFloat(arg)
        if (!isNaN(customY) && customY >= -64 && customY <= 320) {
          player._topTargetOverride = customY
        } else {
          sendMsg(player, theme.error('Invalid Y coordinate (-64 to 320)'))
          return
        }
      } else {
        player._topTargetOverride = null
      }
      
      player._topEnabled = true
    }, {
      y: {
        type: 'float',
        optional: true
      }
    })
  }
}

function executeInstantRise (player, authParams) {
  const startPos = authParams.position
  const startX = startPos.x
  const startZ = startPos.z
  
  let targetY = DEFAULT_SURFACE_Y
  
  if (player._topTargetOverride !== null) {
    targetY = player._topTargetOverride
  } else {
    const blockX = Math.floor(startX)
    const blockZ = Math.floor(startZ)
    const chunkX = blockX >> 4
    const chunkZ = blockZ >> 4
    const cacheKey = `${chunkX},${chunkZ}`
    const chunkData = player._chunkBlocks.get(cacheKey)
    
    if (chunkData) {
      const localX = (blockX % 16 + 16) % 16
      const localZ = (blockZ % 16 + 16) % 16
      const blockKey = `${localX},${localZ}`
      if (chunkData.has(blockKey)) {
        const foundY = chunkData.get(blockKey)
        if (foundY > startPos.y) {
          targetY = foundY + 2
        }
      }
    } else {
      targetY = Math.max(DEFAULT_SURFACE_Y, startPos.y + 30)
    }
  }

  let currentY = startPos.y
  let lastTickValue = authParams.tick || 0n

  while (currentY < targetY) {
    const dy = targetY - currentY
    const step = Math.min(MAX_PACKET_STEP, dy)
    currentY += step
    lastTickValue++

    if (currentY < targetY) {
      const subPacket = {
        ...authParams,
        position: { x: startX, y: currentY, z: startZ },
        tick: BigInt(lastTickValue),
        delta: authParams.delta ? { x: 0, y: 0, z: 0 } : undefined
      }
      player.upstream.queue('player_auth_input', subPacket)
    }
  }

  authParams.position.x = startX
  authParams.position.y = targetY
  authParams.position.z = startZ
  authParams.tick = BigInt(lastTickValue)
  if (authParams.delta) { authParams.delta.x = 0; authParams.delta.y = 0; authParams.delta.z = 0 }

  player._topPos = { x: startX, y: targetY, z: startZ }
  player._topEnabled = false

  player.queue('move_player', { 
    runtime_id: Number(player._topRid), 
    position: { x: startX, y: targetY, z: startZ }, 
    pitch: authParams.pitch || 0, 
    yaw: authParams.yaw || 0, 
    head_yaw: authParams.yaw || 0, 
    mode: 'teleport', 
    on_ground: true, 
    ridden_runtime_id: 0, 
    teleport: { cause: 'unknown', source_entity_type: 0 }, 
    tick: 0n 
  })
  
  sendMsg(player, theme.line('Top', `§aArrived at surface §7(Y ${Math.floor(targetY)})`))
}

function parseChunkSurface (payload, subChunkCount) {
  try {
    const surfaceMap = new Map()
    let offset = 0
    
    for (let s = 0; s < subChunkCount; s++) {
      if (offset >= payload.length) break
      const version = payload[offset]
      offset++
      
      let storageCount = 1
      if (version === 8 || version === 9) {
        storageCount = payload[offset]
        offset++
      }
      
      for (let st = 0; st < storageCount; st++) {
        if (offset >= payload.length) break
        const paletteAndBits = payload[offset]
        offset++
        const bitsPerBlock = paletteAndBits >> 1
        
        const blocksPerWord = Math.floor(32 / bitsPerBlock)
        const wordCount = Math.ceil(4096 / blocksPerWord)
        
        offset += wordCount * 4
        
        let paletteSize = 0
        if (bitsPerBlock === 0) paletteSize = 1
        else if (bitsPerBlock <= 8) {
          paletteSize = payload.readInt32LE ? payload.readInt32LE(offset) : 0
          offset += 4
        } else {
          paletteSize = payload.readInt32LE ? payload.readInt32LE(offset) : 0
          offset += 4
        }
        
        for (let p = 0; p < paletteSize; p++) {
          if (offset >= payload.length) break
          if (payload.readInt32LE) {
            offset += 4
          } else {
            offset += 4
          }
        }
      }
      
      const currentSubChunkMinY = (s * 16) - 64
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
          const key = `${x},${z}`
          const highestY = surfaceMap.get(key) || -64
          if (currentSubChunkMinY + 15 > highestY) {
            surfaceMap.set(key, currentSubChunkMinY + 15)
          }
        }
      }
    }
    return surfaceMap
  } catch (e) {
    return null
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }