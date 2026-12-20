'use strict'

/** One-shot: capture raw Lifeboat resource_packs_info + resource_pack_stack bytes. */
const { Client } = require('bedrock-protocol')
const fs = require('fs')
const path = require('path')

const OUT = path.join(__dirname, 'lbsg-pack-capture.json')

function peekId (buf) {
  let num = 0
  let shift = 0
  let off = 0
  while (off < buf.length && shift < 35) {
    const b = buf[off++]
    num |= (b & 0x7f) << shift
    if ((b & 0x80) === 0) return { id: num, headerLen: off }
    shift += 7
  }
  return null
}

const captured = { info: null, stack: null, other: [] }

const client = new Client({
  host: 'play.lbsg.net',
  port: 19132,
  version: '1.26.30',
  offline: true,
  username: 'PackCapProbe',
  skipPing: false
})

client.on('connect', () => console.log('[cap] connected'))
client.on('join', () => console.log('[cap] joined upstream'))

const orig = client.readPacket?.bind(client)
client.readPacket = function (packet) {
  const peek = peekId(packet)
  if (peek) {
    if (peek.id === 6 && !captured.info) {
      captured.info = packet.toString('hex')
      console.log(`[cap] resource_packs_info ${packet.length} bytes`)
    } else if (peek.id === 7 && !captured.stack) {
      captured.stack = packet.toString('hex')
      console.log(`[cap] resource_pack_stack ${packet.length} bytes`)
    }
  }
  if (orig) return orig(packet)
}

client.on('disconnect', (p) => {
  console.log('[cap] disconnect', p?.message || p)
  finish()
})

function finish () {
  fs.writeFileSync(OUT, JSON.stringify(captured, null, 2))
  console.log('[cap] wrote', OUT)
  process.exit(0)
}

setTimeout(() => {
  console.log('[cap] timeout')
  finish()
}, 25000)

client.ping().then(() => client.connect()).catch((e) => {
  console.error('[cap] connect error', e.message)
  finish()
})