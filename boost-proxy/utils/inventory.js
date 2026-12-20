'use strict'

const STATE_KEY = '_inventoryUtilState'

function setup(player) {
  if (player[STATE_KEY]) return player[STATE_KEY]

  const state = {
    inventory: []
  }

  player[STATE_KEY] = state

  player.on('clientbound', (data) => {
    if (!data || !data.params) return

    if (
      data.name === 'inventory_content' &&
      (data.params.window_id === 0 || data.params.window_id === 'inventory') &&
      Array.isArray(data.params.input)
    ) {
      state.inventory = data.params.input
      return
    }

    if (
      data.name === 'inventory_slot' &&
      (data.params.window_id === 0 || data.params.window_id === 'inventory')
    ) {
      const s = data.params.slot
      if (typeof s === 'number') {
        state.inventory[s] = data.params.item || null
      }
    }
  })

  return state
}

function getState(player) {
  return player[STATE_KEY] || setup(player)
}

function showItems(player) {
  const state = getState(player)
  const items = []

  state.inventory.forEach((item, index) => {
    if (item && item.network_id !== 0 && item.count > 0) {
      items.push({
        slot: index,
        network_id: item.network_id,
        count: item.count,
        raw: item
      })
    }
  })

  return items
}

module.exports = {
  setup,
  showItems
}