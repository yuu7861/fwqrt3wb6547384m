/**
 * Resource Pack Builder — Boost HUD (Meteor clone)
 * Watermark y=25, arraylist y=37, hidden hud_actionbar_text, hud_tip_text kill.
 */

'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { writeZip } = require('./zip-writer')

const ROOT = path.join(__dirname, '..')
const PACK_DIR = path.join(ROOT, 'resource_pack')
const UI_DIR = path.join(PACK_DIR, 'ui')
const OUTPUT_PATH = path.join(ROOT, 'boost_pack.zip')
const CONFIG_PATH = path.join(ROOT, 'config.json')

console.log('Building Boost HUD resource pack...')

if (process.env.BOOST_PACK_ESP === '1' || process.env.BOOST_PACK_ESP === 'true') {
  const glyphScript = path.join(__dirname, 'gen-esp-glyph.js')
  if (fs.existsSync(glyphScript)) {
    try {
      require('child_process').execSync(`node "${glyphScript}"`, { cwd: ROOT, stdio: 'inherit' })
    } catch (e) {
      console.warn('[build] gen-esp-glyph.js failed:', e.message)
    }
  }
}

let cfg = {}
try { cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) } catch (e) {
  console.warn('[build] config.json not readable, using defaults:', e.message)
}
const brand = (cfg.theme && cfg.theme.brand) || 'Boost'
const watermarkText = '§b§lBOOST PROXY'

fs.mkdirSync(UI_DIR, { recursive: true })

const PACK_SCHEMA = 'boost-hud-v7-meteor-full-clone'
const PACK_IDS_PATH = path.join(ROOT, '.pack-ids.json')
let headerUUID
let moduleUUID
let ids = {}
try { ids = JSON.parse(fs.readFileSync(PACK_IDS_PATH, 'utf8')) } catch (e) { /* first build */ }
if (ids.schema === PACK_SCHEMA && ids.headerUUID && ids.moduleUUID) {
  headerUUID = ids.headerUUID
  moduleUUID = ids.moduleUUID
} else {
  headerUUID = crypto.randomUUID()
  moduleUUID = crypto.randomUUID()
  fs.writeFileSync(PACK_IDS_PATH, JSON.stringify({
    schema: PACK_SCHEMA,
    headerUUID,
    moduleUUID
  }, null, 2))
  console.log(`  ✓ rotated pack UUIDs (${PACK_SCHEMA}) — clients must re-download`)
}

const versionStatePath = path.join(ROOT, '.pack-version')
let nextPatch = 1
try {
  if (fs.existsSync(versionStatePath)) {
    nextPatch = (parseInt(fs.readFileSync(versionStatePath, 'utf8'), 10) || 0) + 1
  }
} catch (e) { /* ignore */ }
fs.writeFileSync(versionStatePath, String(nextPatch))
const version = [3, 0, nextPatch]

const manifest = {
  format_version: 2,
  header: {
    name: `${brand} HUD`,
    description: `${brand} Proxy client HUD`,
    uuid: headerUUID,
    version,
    min_engine_version: [1, 19, 0]
  },
  modules: [
    {
      type: 'resources',
      uuid: moduleUUID,
      version
    }
  ]
}

fs.writeFileSync(
  path.join(PACK_DIR, 'manifest.json'),
  JSON.stringify(manifest, null, 2)
)

const hudScreen = {
  namespace: 'hud',

  boost_watermark: {
    type: 'label',
    text: watermarkText,
    anchor_from: 'top_right',
    anchor_to: 'top_right',
    offset: [-2, 25],
    shadow: true,
    layer: 102
  },

  boost_arraylist: {
    type: 'label',
    text: '#hud_actionbar_text_string',
    anchor_from: 'top_right',
    anchor_to: 'top_right',
    offset: [-4, 37],
    color: [1.0, 1.0, 1.0, 1.0],
    shadow: true,
    layer: 101
  },

  hud_actionbar_text: {
    type: 'label',
    anchor_from: 'top_right',
    anchor_to: 'top_right',
    offset: [-4, 37],
    color: [1.0, 1.0, 1.0, 1.0],
    shadow: true,
    alpha: 0.0,
    layer: 100
  },

  hud_actionbar_text_area: {
    type: 'panel',
    anchor_from: 'top_right',
    anchor_to: 'top_right',
    size: ['100%', '100%'],
    layer: 99
  },

  anim_item_name_text_alpha: {
    anim_type: 'alpha',
    easing: 'linear',
    duration: 0,
    from: 0,
    to: 0
  },

  hud_tip_text: {
    type: 'panel',
    size: [0, 0],
    offset: [9999, 9999],
    alpha: 0,
    ignored: true,
    controls: []
  },

  boost_status_panel: {
    type: 'panel',
    anchor_from: 'bottom_right',
    anchor_to: 'bottom_right',
    offset: [0, 0],
    size: [158, 38],
    layer: 110,
    bindings: [
      { binding_name: '#tip_text', binding_type: 'global' },
      {
        binding_type: 'view',
        source_property_name: "(not ((#tip_text - 'Boost ·') = #tip_text))",
        target_property_name: '#visible'
      }
    ],
    controls: [
      {
        boost_status_border_top: {
          type: 'image',
          texture: 'textures/ui/White',
          color: [0.0, 0.55, 0.95, 1.0],
          size: ['100%', '2px'],
          anchor_from: 'top_middle',
          anchor_to: 'top_middle',
          layer: 2
        }
      },
      {
        boost_status_border_bottom: {
          type: 'image',
          texture: 'textures/ui/White',
          color: [0.0, 0.55, 0.95, 1.0],
          size: ['100%', '2px'],
          anchor_from: 'bottom_middle',
          anchor_to: 'bottom_middle',
          layer: 2
        }
      },
      {
        boost_status_border_left: {
          type: 'image',
          texture: 'textures/ui/White',
          color: [0.0, 0.55, 0.95, 1.0],
          size: ['2px', '100%'],
          anchor_from: 'left_middle',
          anchor_to: 'left_middle',
          layer: 2
        }
      },
      {
        boost_status_border_right: {
          type: 'image',
          texture: 'textures/ui/White',
          color: [0.0, 0.55, 0.95, 1.0],
          size: ['2px', '100%'],
          anchor_from: 'right_middle',
          anchor_to: 'right_middle',
          layer: 2
        }
      },
      {
        boost_status_text: {
          type: 'label',
          text: '#tip_text',
          anchor_from: 'left_middle',
          anchor_to: 'left_middle',
          offset: [7, 0],
          color: [1.0, 1.0, 1.0, 1.0],
          shadow: true,
          layer: 3,
          bindings: [
            { binding_name: '#tip_text', binding_type: 'global' }
          ]
        }
      }
    ]
  },

  root_panel: {
    modifications: [
      {
        array_name: 'controls',
        operation: 'insert_front',
        value: [
          { 'boost_watermark@hud.boost_watermark': {} },
          { 'boost_arraylist@hud.boost_arraylist': {} },
          { 'boost_status_panel@hud.boost_status_panel': {} }
        ]
      }
    ]
  }
}

fs.writeFileSync(
  path.join(UI_DIR, 'hud_screen.json'),
  JSON.stringify(hudScreen, null, 2)
)

const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8')
const hudBuf = Buffer.from(JSON.stringify(hudScreen, null, 2), 'utf8')

const entries = [
  { name: 'manifest.json', data: manifestBuf },
  { name: 'ui/hud_screen.json', data: hudBuf }
]

const globalVarsPath = path.join(PACK_DIR, 'ui', '_global_variables.json')
if (fs.existsSync(globalVarsPath)) {
  entries.push({ name: 'ui/_global_variables.json', data: fs.readFileSync(globalVarsPath) })
  console.log('  ✓ bundled ui/_global_variables.json')
}

const bundleEsp = process.env.BOOST_PACK_ESP === '1' || process.env.BOOST_PACK_ESP === 'true'
const espGlyphPath = path.join(PACK_DIR, 'font', 'glyph_F8.png')
if (bundleEsp && fs.existsSync(espGlyphPath)) {
  entries.push({ name: 'font/glyph_F8.png', data: fs.readFileSync(espGlyphPath) })
  console.log('  ✓ bundled font/glyph_F8.png (BOOST_PACK_ESP=1)')
} else if (bundleEsp) {
  console.warn('  ! BOOST_PACK_ESP=1 but glyph_F8.png missing — run node scripts/gen-esp-glyph.js')
} else {
  console.log('  ✓ HUD-only pack (no font — set BOOST_PACK_ESP=1 for StorageESP glyphs)')
}

const PACK_CACHE_PATH = path.join(ROOT, 'pack-players.json')
try {
  fs.writeFileSync(PACK_CACHE_PATH, JSON.stringify({ signature: null, players: [] }, null, 2))
  console.log('  ✓ cleared pack-players.json')
} catch (e) {
  console.warn('  ! could not clear pack-players.json:', e.message)
}

const size = writeZip(OUTPUT_PATH, entries)

console.log(`✓ Pack built: ${OUTPUT_PATH} (${size} bytes)`)
console.log(`  header uuid: ${headerUUID}`)
console.log(`  module uuid: ${moduleUUID}`)
console.log(`  version:     ${version.join('.')}`)
console.log('  → HUD + tip status popup. Reconnect twice if prompted.')