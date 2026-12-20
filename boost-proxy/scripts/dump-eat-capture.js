'use strict'
const fs = require('fs')
const path = require('path')
const p = process.argv[2] || path.join(__dirname, '..', 'captures', 'eat-capture-2026-07-10T00-29-04-134Z.json')
const j = JSON.parse(fs.readFileSync(p, 'utf8'))
for (const e of j.sequence) {
  if (e.dir !== 'C→S' && e.dir !== 'C->S') continue
  console.log(`+${e.t}ms ${e.packet} ${e.summary || ''}`)
  if (e.packet === 'inventory_transaction') {
    const t = (e.full_params || {}).transaction || {}
    const td = t.transaction_data || {}
    console.log('  type', t.transaction_type, 'action', td.action_type)
    console.log('  held', JSON.stringify(td.held_item))
    console.log('  face', td.face, 'hb', td.hotbar_slot, 'brid', td.block_runtime_id)
    console.log('  block', td.block_position, 'player_pos', td.player_pos)
    console.log('  legacy', JSON.stringify(t.legacy))
    console.log('  actions', t.actions)
  }
  if (e.packet === 'player_auth_input') {
    const p2 = e.full_params || {}
    const flags = {}
    for (const [k, v] of Object.entries(p2.input_data || {})) {
      if (v && k !== '_value') flags[k] = v
    }
    console.log('  flags', flags)
    console.log('  tick', p2.tick, 'pos', p2.position)
  }
  if (e.packet === 'mob_equipment') {
    console.log('  item', JSON.stringify(e.item || e.full_params?.item))
  }
}
