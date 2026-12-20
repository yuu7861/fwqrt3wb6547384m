'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')
const { sendAttack } = require('../core/attack')

module.exports = {
  name: 'TPAura',
  description: 'Teleports to entities and attacks',

  onPlayer(player) {
    player._tpauraEnabled = false
    player._tpRange = 5
    player._tpDistance = 1
    player._tpDelay = 0
    player._tpMoveSpeed = 1
    player._tpMode = 0
    player._tpYOffset = 0
    player._tpRandomness = 0
    player._attackDelay = 0
    player._upAndDown = false
    player._upDownSpeed = 0.1
    player._upDownRange = 1
    player._upDownOffset = 0
    player._upDownGoingUp = true
    player._lastTeleport = 0
    player._lastAttack = 0
    player._cornerIndex = 0
    player._circleIndex = 0

    player.on('serverbound', (data) => {
      if (data.name !== 'player_auth_input' || !player._tpauraEnabled || !player._kaEntities) return

      const now = Date.now()
      let targets = []

      for (const [rid, ent] of player._kaEntities) {
        if (rid === player._kaRuntimeId || ent.type !== 'player') continue
        const dx = ent.x - data.params.position.x
        const dy = ent.y - data.params.position.y
        const dz = ent.z - data.params.position.z
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (dist <= player._tpRange) targets.push({ ...ent, rid, dist })
      }

      if (targets.length === 0) return
      targets.sort((a, b) => a.dist - b.dist)
      const target = targets[0]

      if (now - player._lastTeleport >= (player._tpDelay * 50)) {
        let newX = target.x, newY = target.y + player._tpYOffset, newZ = target.z
        const randX = (Math.random() * 2 - 1) * player._tpRandomness
        const randZ = (Math.random() * 2 - 1) * player._tpRandomness

        if (player._tpMode === 0) {
          player._cornerIndex = (player._cornerIndex + 1) % 4
          const off = player._tpDistance
          newX += ((player._cornerIndex === 0 || player._cornerIndex === 2) ? off : -off) + randX
          newZ += ((player._cornerIndex === 0 || player._cornerIndex === 1) ? off : -off) + randZ
        } else if (player._tpMode === 1) {
          const rad = (player._circleIndex++ * 45) * (Math.PI / 180)
          if (player._circleIndex >= 8) player._circleIndex = 0
          newX += Math.cos(rad) * player._tpDistance + randX
          newZ += Math.sin(rad) * player._tpDistance + randZ
        } else if (player._tpMode === 2) {
          newX += (Math.random() * 2 - 1) * player._tpDistance
          newZ += (Math.random() * 2 - 1) * player._tpDistance
        } else if (player._tpMode === 3) {
          const yawRad = (target.yaw || 0) * (Math.PI / 180)
          newX -= Math.sin(yawRad) * player._tpDistance
          newZ += Math.cos(yawRad) * player._tpDistance
        }

        if (player._upAndDown) {
          player._upDownOffset += (player._upDownGoingUp ? player._upDownSpeed : -player._upDownSpeed)
          if (Math.abs(player._upDownOffset) >= player._upDownRange) player._upDownGoingUp = !player._upDownGoingUp
          newY += player._upDownOffset
        }

        const dx = newX - data.params.position.x
        const dy = newY - data.params.position.y
        const dz = newZ - data.params.position.z
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
        const scale = Math.min(player._tpMoveSpeed, dist) / (dist || 1)
        const finalPos = { x: data.params.position.x + dx * scale, y: data.params.position.y + dy * scale, z: data.params.position.z + dz * scale }

        player.queue('move_player', { runtime_id: Number(player._kaRuntimeId), position: finalPos, pitch: 0, yaw: 0, head_yaw: 0, mode: 'teleport', on_ground: true, ridden_runtime_id: 0, teleport: { cause: 'unknown', source_entity_type: 0 }, tick: 0n })
        player._lastTeleport = now
      }

      if (now - player._lastAttack >= (player._attackDelay * 50)) {
        sendAttack(player, target.rid, data.params.position, { x: target.x, y: target.y, z: target.z })
        const swingPkt = { action_id: 'swing_arm', runtime_entity_id: BigInt(player._kaRuntimeId || 1), data: 0, has_swing_source: true, swing_source: 'interact' }
        try { player.upstream.queue('animate', swingPkt) } catch (e) {}
        try { player.queue('animate', swingPkt) } catch (e) {}
        player._lastAttack = now
      }
    })
  },

  onEnable() {
    registerCommand('tpaura', 'TPAura settings', (player, args) => {
      const setting = (args[0] || '').toLowerCase()
      const val = parseFloat(args[1])
      if (setting === 'range') player._tpRange = val
      else if (setting === 'distance') player._tpDistance = val
      else if (setting === 'delay') player._tpDelay = val
      else if (setting === 'speed') player._tpMoveSpeed = val
      else if (setting === 'mode') player._tpMode = Math.floor(val)
      else if (setting === 'yoffset') player._tpYOffset = val
      else if (setting === 'randomness') player._tpRandomness = val
      else if (setting === 'attackdelay') player._attackDelay = val
      else if (setting === 'updown') player._upAndDown = !!val
      else {
        player._tpauraEnabled = !player._tpauraEnabled
        sendMsg(player, theme.toggle('TPAura', player._tpauraEnabled))
        return
      }
      sendMsg(player, theme.line('TPAura', `${setting} set to ${val}`))
    }, {
      action: { type: 'enum', enumName: 'TPAuraAction', values: ['toggle', 'range', 'distance', 'delay', 'speed', 'mode', 'yoffset', 'randomness', 'attackdelay', 'updown'], optional: true },
      value: { type: 'float', optional: true }
    })
  }
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }