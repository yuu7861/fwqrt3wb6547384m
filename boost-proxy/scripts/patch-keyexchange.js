'use strict'

/**
 * Post-install patch for bedrock-protocol keyExchange.js
 * ─────────────────────────────────────────────────────────────────────────
 * Some clients reach the handshake with a NULL public key. The stock code does
 * Buffer.from(publicKey.key, 'base64') which throws inside a native raknet
 * callback, corrupting the heap ("double free") and taking the WHOLE proxy
 * down for everyone. This injects a guard so a bad key disconnects only that
 * client.
 *
 * The guard is delimited by start/end markers so this script can UPGRADE an
 * older guard in place (re-running always installs the latest version).
 */

const fs = require('fs')
const path = require('path')

const filePath = path.join(__dirname, '..', 'node_modules', 'bedrock-protocol', 'src', 'handshake', 'keyExchange.js')

console.log('[Patch] Checking bedrock-protocol keyExchange.js...')

if (!fs.existsSync(filePath)) {
  console.error('[Patch] ✗ keyExchange.js not found:', filePath)
  process.exit(1)
}

let src = fs.readFileSync(filePath, 'utf8')

const START = '/* meteor-null-key-guard:start */'
const END = '/* meteor-null-key-guard:end */'

// 1) Strip any previously-injected guard (new delimited form OR the old form).
if (src.includes(START) && src.includes(END)) {
  const re = new RegExp(escapeRe(START) + '[\\s\\S]*?' + escapeRe(END) + '\\n?', 'g')
  src = src.replace(re, '')
  console.log('[Patch] Removed previous delimited guard (will reinstall latest).')
}
// Old undelimited form: a line with the bare marker plus the try/catch that follows.
if (src.includes('/* meteor-null-key-guard */')) {
  // Remove from the bare marker up to and including the first `}` that closes
  // the catch block (the guard ends with "      return\n    }").
  const oldRe = /\/\* meteor-null-key-guard \*\/[\s\S]*?\n    \}\n/
  src = src.replace(oldRe, '')
  console.log('[Patch] Removed legacy guard (will reinstall latest).')
}

// 2) Find the function signature (any arg name / spacing).
const sigRe = /function\s+startClientboundEncryption\s*\(\s*([A-Za-z0-9_$]+)\s*\)\s*\{/
const m = src.match(sigRe)
if (!m) {
  console.error('[Patch] ✗ Could not find startClientboundEncryption signature. Skipping (no crash).')
  process.exit(0)
}
const arg = m[1]

// 3) Inject the guard right after the opening brace. Uses console.warn so it's
//    visible in pm2 logs WITHOUT needing DEBUG enabled.
const guard =
  m[0] + '\n' +
  '    ' + START + '\n' +
  '    try {\n' +
  '      var __pk = (' + arg + ' && typeof ' + arg + ' === \'object\' && ' + arg + '.key !== undefined) ? ' + arg + '.key : ' + arg + '\n' +
  '      if (typeof __pk !== \'string\' || __pk.length === 0) {\n' +
  '        console.warn(\'[encrypt] NULL client public key — closing this connection (guard active, proxy stays up)\')\n' +
  '        var __c = client\n' +
  '        // Close the half-open connection so it does NOT linger in raknet\'s\n' +
  '        // connection table (a lingering ghost blocks the same client from\n' +
  '        // reconnecting until a full restart). Deferred via setImmediate so we\n' +
  '        // never re-enter raknet-native from inside its own read callback\n' +
  '        // (synchronous re-entry corrupts its heap → double free).\n' +
  '        setImmediate(function () {\n' +
  '          try { if (__c && typeof __c.close === \'function\') __c.close(\'kick\') } catch (e) {}\n' +
  '        })\n' +
  '        return\n' +
  '      }\n' +
  '    } catch (e) {\n' +
  '      var __c2 = client\n' +
  '      setImmediate(function () { try { if (__c2 && typeof __c2.close === \'function\') __c2.close(\'kick\') } catch (_) {} })\n' +
  '      return\n' +
  '    }\n' +
  '    ' + END

src = src.replace(sigRe, guard)
fs.writeFileSync(filePath, src)
console.log('[Patch] ✓ Installed keyExchange null-key guard (arg="' + arg + '"). One bad login can no longer crash the proxy.')

function escapeRe (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
