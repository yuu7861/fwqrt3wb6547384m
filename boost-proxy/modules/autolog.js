'use strict'

const { registerCommand, sendMessage } = require('./chat-commands')

module.exports = {
  name: 'AutoLog',
  description: 'Automatically disconnects at a set health threshold',

  onEnable() {
    registerCommand('autolog', 'Set health threshold to auto disconnect', (player, args) => {
      if (!args[0]) return
      if (args[0].toLowerCase() === 'off') {
        player._autoLogThreshold = null
        sendMessage(player, '§cAutoLog disabled.')
      } else {
        const hp = parseInt(args[0])
        if (!isNaN(hp)) {
          player._autoLogThreshold = hp
          sendMessage(player, `§aAutoLog set to §e${hp} §aHP.`)
        }
      }
    }, {
      threshold: {
        type: 'enum',
        values: ['off', '2', '4', '6', '8', '10', '12', '14', '16', '18'],
        optional: false
      }
    })
  },

  onPlayer(player) {
    player._autoLogThreshold = null
    player._myRuntimeId = null

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) {
        player._myRuntimeId = data.params.runtime_entity_id
      }

      if (data.name === 'update_attributes' && data.params && player._autoLogThreshold !== null) {
        if (player._myRuntimeId && String(data.params.runtime_entity_id) === String(player._myRuntimeId)) {
          const attrs = data.params.attributes || []
          for (const attr of attrs) {
            if (attr.name === 'minecraft:health') {
              if (attr.value <= player._autoLogThreshold) {
                player._autoLogThreshold = null
                if (player.disconnect) {
                  player.disconnect('§cAutoLog triggered')
                } else if (player.end) {
                  player.end()
                }
              }
              break
            }
          }
        }
      }
    })
  }
}