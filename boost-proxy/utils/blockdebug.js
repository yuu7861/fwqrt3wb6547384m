'use strict'

const fs = require('fs')
const path = require('path')

const LOG_FILE = path.join(__dirname, '..', 'utils', 'logs', 'blockdebug.txt')

function log(line) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true })
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`)
  } catch {}
}

module.exports = {
  name: 'BlockDebug',

  onPlayer(player) {
    player.on('serverbound', packet => {
      if (packet.name !== 'player_auth_input') return

      const params = packet.params
      if (!params) return

      const actions =
        params.block_actions ||
        params.block_action ||
        params.blockActions

      if (!actions) return

      const list = Array.isArray(actions)
        ? actions
        : Array.isArray(actions.actions)
          ? actions.actions
          : [actions]

      for (const action of list) {
        if (!action) continue

        const pos =
          action.position ||
          action.block_position ||
          action.pos

        const type =
          action.action ||
          action.action_type ||
          action.type ||
          'unknown'

        const face =
          action.face ??
          action.block_face ??
          0

        if (!pos) {
          log(JSON.stringify(action))
          continue
        }

        log(
          `${type} x=${pos.x} y=${pos.y} z=${pos.z} face=${face}`
        )
      }
    })
  }
}