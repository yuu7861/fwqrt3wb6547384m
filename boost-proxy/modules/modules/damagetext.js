'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }

module.exports = {
  name: 'DamageText',
  description: 'Displays damage information',

  onPlayer(player) {
    player._damageTextEnabled = false
    player._lastDamagedRid = null

    player.on('clientbound', (data) => {
      if (!player._damageTextEnabled) return

      if (data.name === 'set_entity_data') {
        const rid = Number(data.params.runtime_entity_id)
        if (rid !== player._lastDamagedRid) return
        const healthMeta = data.params.metadata.find(m => m.key === 14)
        if (!healthMeta) return
        const target = player._kaEntities?.get(rid)
        sendMsg(player, theme.line('DamageText', `Enemy ${target?.name || 'Unknown'} Damaged -> §c${Number(healthMeta.value).toFixed(1)} HP`))
        player._lastDamagedRid = null
      }
    })

    player.on('serverbound', (data) => {
      if (!player._damageTextEnabled) return
      if (data.name !== 'inventory_transaction') return
      const trans = data.params.transaction
      if (trans?.transaction_type === 'item_use_on_entity' && trans?.transaction_data?.action_type === 'attack') {
        player._lastDamagedRid = Number(trans.transaction_data.entity_runtime_id)
      }
    })
  },

  onEnable() {
    registerCommand('damagetext', 'DamageText.', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') { player._damageTextEnabled = true; sendMsg(player, theme.toggle('DamageText', true)) }
      else if (arg === 'off') { player._damageTextEnabled = false; sendMsg(player, theme.toggle('DamageText', false)) }
      else { player._damageTextEnabled = !player._damageTextEnabled; sendMsg(player, theme.toggle('DamageText', player._damageTextEnabled)) }
    })
  }
}