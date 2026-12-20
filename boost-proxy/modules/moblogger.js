'use strict'

const fs = require('fs')
const path = require('path')

module.exports = {
  name: 'EntityLogger',

  onPlayer(player) {
    const dir = path.join(process.cwd(), 'captures')
    fs.mkdirSync(dir, { recursive: true })

    const file = path.join(dir, `entities-${Date.now()}.jsonl`)

    const ENTITY_PACKETS = new Set([
      'spawn_entity',
      'add_player',
      'remove_entity',
      'move_entity',
      'move_player',
      'set_entity_data',
      'update_attributes',
      'set_actor_motion',
      'animate',
      'animate_entity',
      'mob_effect',
      'take_item_entity',
      'entity_event',
      'add_entity',
      'add_item_entity',
      'add_painting',
      'boss_event',
      'player_list',
      'set_entity_link',
      'update_block_synced',
      'hurt_armor',
      'death_info'
    ])

    player.on('clientbound', (data) => {
      if (!ENTITY_PACKETS.has(data.name)) return

      fs.appendFileSync(file, JSON.stringify({
        time: Date.now(),
        packet: data.name,
        params: JSON.parse(JSON.stringify(
          data.params,
          (_, v) => typeof v === 'bigint' ? v.toString() : v
        ))
      }) + '\n')
    })
  }
}