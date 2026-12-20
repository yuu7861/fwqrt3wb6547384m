'use strict'

const fs = require('fs')
const path = require('path')

const mcdPath = path.join(__dirname, '..', 'node_modules', 'minecraft-data', 'minecraft-data', 'data', 'bedrock', '1.26.30', 'protocol.json')

if (!fs.existsSync(mcdPath)) {
  console.error('[Patch] FATAL: 1.26.30 protocol.json not found in minecraft-data.')
  console.error('[Patch] Fix: rm -rf node_modules && npm install  (needs minecraft-data >= 3.111.0)')
  process.exit(1)
}

let proto
try {
  proto = JSON.parse(fs.readFileSync(mcdPath, 'utf8'))
} catch (e) {
  console.error('[Patch] Failed to read protocol.json:', e.message)
  process.exit(1)
}

const types = proto.types
let changed = 0

function mark () { changed++ }

const BLOCK_POS_FACE = [
  'container',
  [
    { name: 'position', type: 'vec3i' },
    { name: 'face', type: 'zigzag32' }
  ]
]

const EXTRA_ACTIONS = [
  'stop_break', 'get_updated_block', 'creative_player_destroy_block',
  'interact_block', 'start_item_use_on', 'stop_item_use_on', 'start_using_item'
]

function patchBlockActionSwitch () {
  const pai = types.packet_player_auth_input && types.packet_player_auth_input[1]
  if (!pai) return
  const ba = pai.find(f => f.name === 'block_action')
  if (!ba || !Array.isArray(ba.type) || ba.type[0] !== 'switch') return
  const outer = ba.type[1]
  const arr = outer.fields && outer.fields.true
  if (!arr || arr[0] !== 'array') return
  const arrDef = arr[1]
  const container = arrDef && arrDef.type && arrDef.type[1]
  if (!Array.isArray(container)) return
  const anon = container.find(f => f.anon)
  if (!anon || !Array.isArray(anon.type) || anon.type[0] !== 'switch') return
  const inner = anon.type[1]
  if (!inner.fields) inner.fields = {}
  for (const act of EXTRA_ACTIONS) {
    if (!inner.fields[act]) {
      inner.fields[act] = BLOCK_POS_FACE
      mark()
    }
  }
  if (inner.default !== 'void') {
    inner.default = 'void'
    mark()
  }
  console.log('[Patch] block_action switch: default void + interact/break actions.')
}

function patchItemStackRequestSwitch () {
  const isr = types.ItemStackRequest && types.ItemStackRequest[1]
  if (!isr) return
  const actions = isr.find(f => f.name === 'actions')
  if (!actions || !Array.isArray(actions.type) || actions.type[0] !== 'array') return
  const arrDef = actions.type[1]
  const container = arrDef && arrDef.type && arrDef.type[1]
  if (!Array.isArray(container)) return
  const anon = container.find(f => f.anon)
  if (!anon || !Array.isArray(anon.type) || anon.type[0] !== 'switch') return
  const inner = anon.type[1]
  if (!inner.fields) inner.fields = {}
  if (inner.default !== 'void') {
    inner.default = 'void'
    mark()
    console.log('[Patch] ItemStackRequest type_id switch: default void.')
  }
}

// gophertunnel ItemInstanceNew wire shape (reader.go ItemInstanceNew):
//   bool hasNetID → varuint32 padding + varint32 stackNetworkID
//   varuint32 blockRuntimeID
//   ByteSlice extraData (always length-prefixed, may be empty)
const GOPHER_ITEM_STACK_ID = [
  'switch',
  {
    compareTo: 'has_stack_id',
    fields: {
      true: [
        'container',
        [
          { name: 'empty', type: 'varint' },
          { name: 'id', type: 'zigzag32' }
        ]
      ]
    },
    default: 'void'
  }
]

const GOPHER_ITEM_EXTRA = ['buffer', { countType: 'varint' }]

/** Legacy Item pattern: air (network_id 0) has no trailing fields on the wire. */
function wrapItemAirSafe (typeName, bodyFields) {
  const cur = types[typeName]
  if (!cur || cur[0] !== 'container' || !Array.isArray(cur[1])) return false
  const anon = cur[1].find(f => f.anon)
  if (anon && Array.isArray(anon.type) && anon.type[0] === 'switch') {
    const sw = anon.type[1]
    if (sw.compareTo === 'network_id' && sw.fields && sw.fields['0'] === 'void') return false
  }
  types[typeName] = [
    'container',
    [
      { name: 'network_id', type: 'li16' },
      {
        anon: true,
        type: [
          'switch',
          {
            compareTo: 'network_id',
            fields: { '0': 'void' },
            default: ['container', bodyFields]
          }
        ]
      }
    ]
  ]
  return true
}

const ITEM_V4_BODY = [
  { name: 'count', type: 'lu16' },
  { name: 'metadata', type: 'varint' },
  { name: 'has_stack_id', type: 'bool' },
  { name: 'stack_id', type: GOPHER_ITEM_STACK_ID },
  { name: 'block_runtime_id', type: 'varint' },
  { name: 'extra_data', type: GOPHER_ITEM_EXTRA }
]

function itemV4BodyFields () {
  const fields = types.ItemV4 && types.ItemV4[1]
  if (!Array.isArray(fields)) return []
  const anon = fields.find(f => f.anon)
  const sw = anon?.type?.[1]
  if (sw?.default?.[0] === 'container' && Array.isArray(sw.default[1])) {
    return sw.default[1]
  }
  return fields.filter(f => f.name && f.name !== 'network_id')
}

function itemV4NeedsGopherPatch () {
  const body = itemV4BodyFields()
  if (!body.length) return true
  const extra = body.find(f => f.name === 'extra_data')
  return !body.some(f => f.name === 'has_stack_id') ||
    !extra || extra.type?.[0] !== 'buffer' ||
    body.some(f => f.name === 'net_id_variant')
}

function patchItemV4Gopher () {
  const itemV4Fields = types.ItemV4 && types.ItemV4[1]
  if (!itemV4Fields) return

  types.ItemExtraDataWithoutBlockingTick = [
    'container',
    [
      { name: 'has_nbt', type: ['mapper', { type: 'lu16', mappings: { '0': 'false', '65535': 'true' } }] },
      { name: 'nbt', type: ['switch', { compareTo: 'has_nbt', fields: { true: ['container', [{ name: 'version', type: 'u8' }, { name: 'nbt', type: 'lnbt' }]] }, default: 'void' }] },
      { name: 'can_place_on', type: ['array', { countType: 'li32', type: 'ShortString' }] },
      { name: 'can_destroy', type: ['array', { countType: 'li32', type: 'ShortString' }] }
    ]
  ]

  types.ItemExtraDataWithBlockingTick = [
    'container',
    [
      { name: 'has_nbt', type: ['mapper', { type: 'lu16', mappings: { '0': 'false', '65535': 'true' } }] },
      { name: 'nbt', type: ['switch', { compareTo: 'has_nbt', fields: { true: ['container', [{ name: 'version', type: 'u8' }, { name: 'nbt', type: 'lnbt' }]] }, default: 'void' }] },
      { name: 'can_place_on', type: ['array', { countType: 'li32', type: 'ShortString' }] },
      { name: 'can_destroy', type: ['array', { countType: 'li32', type: 'ShortString' }] },
      { name: 'blocking_tick', type: 'li64' }
    ]
  ]

  const hadVariant = itemV4Fields.some(f => f.name === 'net_id_variant')
  const needsGopher = itemV4NeedsGopherPatch()
  const anon = itemV4Fields.find(f => f.anon)
  const needsAir = !anon || anon.type?.[1]?.fields?.['0'] !== 'void'

  if (needsGopher || needsAir) {
    if (wrapItemAirSafe('ItemV4', ITEM_V4_BODY)) {
      mark()
      if (hadVariant) {
        console.log('[Patch] ItemV4: net_id_variant -> gopher ItemInstanceNew + air void.')
      } else if (needsGopher) {
        console.log('[Patch] ItemV4: gopher ItemInstanceNew shape + air (network_id=0) void.')
      } else {
        console.log('[Patch] ItemV4: air (network_id=0) -> void — empty inventory slots parse correctly.')
      }
    }
  }
}

function patchItemNewAir () {
  if (!types.ItemNew || !Array.isArray(types.ItemNew[1])) return
  const body = types.ItemNew[1].filter(f => f.name !== 'network_id')
  const extra = body.find(f => f.name === 'extra')
  if (extra && Array.isArray(extra.type) && extra.type[0] === 'switch') {
    const sw = extra.type[1]
    if (sw.fields && !sw.fields['0']) sw.fields['0'] = 'void'
  }
  if (wrapItemAirSafe('ItemNew', body)) {
    mark()
    console.log('[Patch] ItemNew: air (network_id=0) -> void — mob_equipment/hotbar air slots safe.')
  }
}

function patchBlockPropertiesNbt () {
  if (!types.BlockProperties) return
  const entry = types.BlockProperties[1] && types.BlockProperties[1].type && types.BlockProperties[1].type[1]
  if (!entry) return
  const stateField = entry.find(f => f.name === 'state')
  if (!stateField) return
  // gophertunnel BlockEntry uses NetworkLittleEndian NBT; protodef native `nbt` matches that.
  // minecraft-data 3.111.0 sometimes ships lnbt here which breaks on live Lifeboat start_game.
  if (stateField.type === 'lnbt') {
    stateField.type = 'nbt'
    mark()
    console.log('[Patch] BlockProperties.state: lnbt -> nbt (1.26.30 start_game BlockProperties).')
  }
}

if (types.nbt_file && JSON.stringify(types.nbt_file) === '["nbt",{}]') {
  types.nbt_file = 'nbt'
  mark()
  console.log('[Patch] Fixed nbt_file parametrizable type.')
}

patchBlockPropertiesNbt()
patchItemV4Gopher()
patchItemNewAir()
patchBlockActionSwitch()
patchItemStackRequestSwitch()

if (changed > 0) {
  fs.writeFileSync(mcdPath, JSON.stringify(proto, null, 2))
  console.log('[Patch] 1.26.30 protocol.json saved (' + changed + ' change(s)).')
} else {
  console.log('[Patch] 1.26.30 protocol already correctly patched.')
}