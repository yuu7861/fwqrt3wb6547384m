'use strict'

const fs = require('fs')
const path = require('path')

const PROTO_PATH = path.join(
  __dirname, '..', 'node_modules', 'minecraft-data', 'minecraft-data',
  'data', 'bedrock', '1.26.30', 'protocol.json'
)
const SERIALIZER = path.join(
  __dirname, '..', 'node_modules', 'bedrock-protocol', 'src', 'transforms', 'serializer.js'
)

function verifyProtocol (opts = {}) {
  const fatal = opts.fatal !== false
  const errors = []

  if (!fs.existsSync(PROTO_PATH)) {
    errors.push(
      'minecraft-data is missing bedrock/1.26.30/protocol.json — run: rm -rf node_modules && npm install'
    )
  }

  if (fs.existsSync(SERIALIZER)) {
    const src = fs.readFileSync(SERIALIZER, 'utf8')
    const addTypesPos = src.indexOf('compiler.addTypes(require')
    const compilePos = src.indexOf('compiler.addTypesToCompile(protocol.types)')
    if (addTypesPos === -1 || compilePos === -1 || addTypesPos > compilePos) {
      errors.push(
        'bedrock-protocol serializer.js is not patched (addTypes must come before addTypesToCompile)'
      )
    }
  } else {
    errors.push('bedrock-protocol serializer.js not found — run npm install')
  }

  function itemV4BodyFields (itemV4Container) {
    const fields = itemV4Container?.[1]
    if (!Array.isArray(fields)) return []
    const anon = fields.find(f => f.anon)
    const sw = anon?.type?.[1]
    if (sw?.default?.[0] === 'container' && Array.isArray(sw.default[1])) {
      return sw.default[1]
    }
    return fields.filter(f => f.name && f.name !== 'network_id')
  }

  if (fs.existsSync(PROTO_PATH)) {
    try {
      const proto = JSON.parse(fs.readFileSync(PROTO_PATH, 'utf8'))
      const itemV4 = proto.types?.ItemV4
      const body = itemV4BodyFields(itemV4)
      const extra = body.find(f => f.name === 'extra_data')
      const extraType = extra ? JSON.stringify(extra.type) : ''
      if (!extraType.includes('buffer')) {
        errors.push('ItemV4.extra_data is not gopher ByteArray — run: node scripts/patch-protocol1.26.30.js')
      }
      if (!body.some(f => f.name === 'has_stack_id')) {
        errors.push('ItemV4 missing gopher has_stack_id — run: node scripts/patch-protocol1.26.30.js')
      }
      const itemV4Fields = itemV4?.[1] || []
      const itemV4Anon = itemV4Fields.find(f => f.anon)
      const iv4Sw = itemV4Anon?.type?.[1]
      if (!iv4Sw || iv4Sw.compareTo !== 'network_id' || iv4Sw.fields?.['0'] !== 'void') {
        errors.push('ItemV4 missing air (network_id=0) void shortcut — run: node scripts/patch-protocol1.26.30.js')
      }
      const itemNew = proto.types?.ItemNew?.[1] || []
      const inAnon = itemNew.find(f => f.anon)
      const inSw = inAnon?.type?.[1]
      if (!inSw || inSw.compareTo !== 'network_id' || inSw.fields?.['0'] !== 'void') {
        errors.push('ItemNew missing air void shortcut — run: node scripts/patch-protocol1.26.30.js')
      }
      const bp = proto.types?.BlockProperties?.[1]?.type?.[1]
      const bpState = bp?.find(f => f.name === 'state')
      if (bpState && bpState.type === 'lnbt') {
        errors.push('BlockProperties.state still lnbt — run: node scripts/patch-protocol1.26.30.js')
      }
    } catch (e) {
      errors.push(`Failed to read protocol.json: ${e.message}`)
    }
  }

  if (!errors.length) {
    try {
      const { createDeserializer, createSerializer } = require('bedrock-protocol/src/transforms/serializer')
      createDeserializer('1.26.30')
      createSerializer('1.26.30')
    } catch (e) {
      errors.push(`1.26.30 deserializer compile failed: ${e.message}`)
    }
  }

  if (errors.length) {
    for (const msg of errors) console.error('[Patches] FATAL:', msg)
    if (fatal) process.exit(1)
    return false
  }

  console.log('[Patches] 1.26.30 protocol verified OK')
  return true
}

module.exports = { verifyProtocol }