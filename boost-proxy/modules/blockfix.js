'use strict'

const InvUtil = require('../utils/invutil')

module.exports = {
  name: 'ForceTransaction',
  description: 'Fixes container/chest interactions using InvUtil detection',

  onPlayer(player) {
    player.on('serverbound', (data) => {
      if (data.name === 'inventory_transaction' && data.params?.transaction) {
        const trans = data.params.transaction
        const td = trans.transaction_data

        if (td?.action_type === 'click_block') {
          const selectedSlot = InvUtil.getSelectedSlot(player)
          const item = InvUtil.getItem(player, selectedSlot)

          if (!item || item.network_id === 0) {
            td.held_item = {
              network_id: 0,
              count: 0,
              metadata: 0,
              has_stack_id: true,
              stack_id: 1,
              block_runtime_id: 0,
              extra: {
                has_nbt: false,
                nbt: null,
                can_place_on: [],
                can_destroy: []
              }
            }
          }
        }
      }
    })
  }
}