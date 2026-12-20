'use strict'

const fs = require('fs')
const path = require('path')

const p = path.join(__dirname, '..', 'pack-players.json')
let data = { signature: null, players: [] }

try {
  if (fs.existsSync(p)) data = JSON.parse(fs.readFileSync(p, 'utf8'))
} catch (_) {}

const before = (data.players || []).length
data.players = []
fs.writeFileSync(p, JSON.stringify(data, null, 2))
console.log(`Cleared ${before} cached player(s) from pack-players.json`)