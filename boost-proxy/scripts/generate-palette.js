'use strict'

/**
 * Downloads PocketMine canonical_block_states.nbt and builds block-palette.json.
 * Runtime IDs in level_chunk palettes map to array indices.
 *
 * Run: node scripts/generate-palette.js
 */

const https = require('https')
const fs = require('fs')
const path = require('path')

const URL = 'https://raw.githubusercontent.com/pmmp/BedrockData/master/canonical_block_states.nbt'
const OUTPUT = path.join(__dirname, '..', 'block-palette.json')

function download (url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        return download(res.headers.location).then(resolve).catch(reject)
      }
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    }).on('error', reject)
  })
}

async function main () {
  console.log('[Palette] Downloading canonical_block_states.nbt...')
  const data = await download(URL)
  const palette = []
  const nameBytes = Buffer.from('name')
  let offset = 0

  while (true) {
    const idx = data.indexOf(nameBytes, offset)
    if (idx === -1) break
    let strLen = 0
    let shift = 0
    let pos = idx + 4
    let b
    do {
      if (pos >= data.length) break
      b = data[pos++]
      strLen |= (b & 0x7F) << shift
      shift += 7
    } while (b & 0x80)

    if (strLen < 10 || strLen > 100 || pos + strLen > data.length) {
      offset = idx + 1
      continue
    }

    const value = data.toString('utf8', pos, pos + strLen)
    if (value.startsWith('minecraft:')) palette.push(value)
    offset = pos + strLen
  }

  console.log(`[Palette] ${palette.length} block states`)
  console.log(`[Palette] air=${palette.indexOf('minecraft:air')} diamond_ore=${palette.indexOf('minecraft:diamond_ore')}`)
  fs.writeFileSync(OUTPUT, JSON.stringify(palette))
  console.log(`[Palette] Saved ${OUTPUT}`)
}

main().catch(e => {
  console.error('[Palette] Failed:', e.message)
  process.exit(1)
})