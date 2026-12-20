'use strict'
// i dont fucking know but this ai code fixes my issues
const { 
  bindKaEntityTracking, 
  tickKaStill, 
  isValidTarget, 
  queueEntityAttack 
} = require('../core/ka-entities')

module.exports = {
  name: 'Aura',
  description: 'Simple 6 block aura',

  onPlayer(player) {
    player._auraEnabled = false
    player._auraRange = 6.0
    player._auraDelay = 200
    player._auraLastAttack = 0

    bindKaEntityTracking(player)

    player._auraInterval = setInterval(() => {
      tickKaStill(player)
      if (!player._auraEnabled || !player._kaEntities) return
      
      const myRid = player._kaRid || player._kaRuntimeId
      const now = Date.now()
      if (now - player._auraLastAttack < player._auraDelay) return

      let closest = null
      let minDist = player._auraRange

      for (const [rid, ent] of player._kaEntities) {
        const hit = isValidTarget(player, rid, ent, myRid, player._auraRange)
        if (hit && hit.dist < minDist) {
          minDist = hit.dist
          closest = { rid, x: ent.x, y: ent.y, z: ent.z }
        }
      }

      if (closest) {
        player._auraLastAttack = now
        queueEntityAttack(player, closest.rid, { x: player._kaPos.x, y: player._kaPos.y, z: player._kaPos.z }, closest)
        
        const swingPkt = {
          action_id: 'swing_arm',
          runtime_entity_id: BigInt(myRid),
          data: 0,
          has_swing_source: true,
          swing_source: 'interact'
        }
        try { player.upstream.queue('animate', swingPkt) } catch (e) {}
        try { player.queue('animate', swingPkt) } catch (e) {}
      }
    }, 1000 / 60)

    player.on('close', () => clearInterval(player._auraInterval))
  },

  onEnable(relay) {
    relay.on('command', (player, command, args) => {
      if (command === 'aura') {
        if (args[0] === 'on') player._auraEnabled = true
        if (args[0] === 'off') player._auraEnabled = false
      }
    })
  }
}