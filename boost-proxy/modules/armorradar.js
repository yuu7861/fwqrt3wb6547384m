'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
  name: 'ArmorRadar',
  description: 'Track player armor equipment',

  onPlayer (player, relay) {
    player._armorRadarEnabled = false
    player._armorRadarNames = new Map()

    player.on('clientbound', (data, des) => {
      if (data.name === 'add_player') {
        player._armorRadarNames.set(String(data.params.runtime_id), data.params.username)
      }

      if (!player._armorRadarEnabled || data.name !== 'mob_armor_equipment') return

      const p = data.params
      const ent = player._kaEntities?.get(String(p.runtime_entity_id))
      const trackedName = player._armorRadarNames.get(String(p.runtime_entity_id))

      if (!trackedName && (!ent || ent.type !== 'player')) return

      const name = trackedName || ent.name || 'Player'

      const getArmorName = (id) => {
        const mapping = {
          367: 'Leather Helmet', 368: 'Leather Chestplate', 369: 'Leather Leggings', 370: 'Leather Boots',
          371: 'Chainmail Helmet', 372: 'Chainmail Chestplate', 373: 'Chainmail Leggings', 374: 'Chainmail Boots',
          375: 'Iron Helmet', 376: 'Iron Chestplate', 377: 'Iron Leggings', 378: 'Iron Boots',
          379: 'Diamond Helmet', 380: 'Diamond Chestplate', 381: 'Diamond Leggings', 382: 'Diamond Boots',
          383: 'Gold Helmet', 384: 'Gold Chestplate', 385: 'Gold Leggings', 386: 'Gold Boots',
          543: 'Netherite Helmet', 544: 'Netherite Chestplate', 545: 'Netherite Leggings', 546: 'Netherite Boots',
          613: 'Netherite Helmet', 614: 'Netherite Chestplate', 615: 'Netherite Leggings', 616: 'Netherite Boots',
          817: 'Netherite Helmet', 818: 'Netherite Chestplate', 819: 'Netherite Leggings', 820: 'Netherite Boots'
        }
        return mapping[id] || `ID:${id}`
      }

      const gear = [
        p.helmet?.network_id || p.helmet?.id || 0,
        p.chestplate?.network_id || p.chestplate?.id || 0,
        p.leggings?.network_id || p.leggings?.id || 0,
        p.boots?.network_id || p.boots?.id || 0
      ].filter(id => id !== 0)

      if (gear.length > 0) {
        const readableGear = gear.map(id => getArmorName(id)).join(', ')
        sendMsg(player, `§c[ARMOR] §7${name} §7wearing: §f${readableGear}`)
      }
    })
  },

  onEnable (relay) {
    registerCommand('armorradar', 'Track armor.', (player, args) => {
      player._armorRadarEnabled = !player._armorRadarEnabled
      sendMsg(player, theme.toggle('ArmorRadar', player._armorRadarEnabled))
    })
  }
}

function sendMsg (p, t) {
  p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false })
}