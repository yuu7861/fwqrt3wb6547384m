'use strict'

const WEBHOOK_URL = 'cant leak this mate'

process.env.DEBUG = ''
process.removeAllListeners('warning')
const FREE_MODE = false
const fs = require('fs')
const path = require('path')
// Apply required bedrock-protocol source patches BEFORE it is loaded below.
require('./core/ensure-patches')
const { Relay } = require('bedrock-protocol')
const { loadModules, runOnPlayer, getLoadedModules } = require('./modules/loader')

const PACK_ZIP = path.join(__dirname, 'boost_pack.zip')
const PACK_MIN_BYTES = 1200 // HUD-only zip ~1293; ESP+HUD ~1960
function needsPackBuild () {
  if (process.env.BOOST_REBUILD_PACK === '1') return true
  if (!fs.existsSync(PACK_ZIP)) return true
  try {
    if (fs.statSync(PACK_ZIP).size < PACK_MIN_BYTES) return true
  } catch (e) {
    return true
  }
  return false
}
if (needsPackBuild()) {
  try {
    require('./scripts/build-pack')
  } catch (e) {
    console.warn('[Pack] auto-build failed — HUD pack unavailable:', e.message)
  }
} else {
  console.log('[Pack] Using existing boost_pack.zip (set BOOST_REBUILD_PACK=1 to force rebuild)')
}

const {
  playerNeedsPackForPlayer,
  markPlayerHasPackForPlayer,
  attachPackStack,
  getPlayerPackKey
} = require('./core/pack-injector')
const { createHandlePackDownload } = require('./core/pack-download')
const { installSafePacketHooks } = require('./core/safe-packet-hooks')
const { Logger } = require('./core/logger')
const { Config } = require('./core/config')
const { Metrics } = require('./core/metrics')
const theme = require('./core/theme')
const db = require('./core/database')
const config = new 
Config(path.join(__dirname, 'config.json'))
const logger = new Logger(config)
const metrics = new Metrics()
const USERS_FILE = path.join(__dirname, 'users.txt')
const packDone = new Set()

function addUserToFile(username) {
  let users = []

  if (fs.existsSync(USERS_FILE)) {
    users = fs.readFileSync(USERS_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
  }

  if (!users.includes(username)) {
    users.push(username)
    fs.writeFileSync(USERS_FILE, users.join('\n'))
  }
}

function isConsolePlayer(player) {
  const os = player?.clientData?.DeviceOS ?? player?.profile?.deviceOS ?? -1
  return os === 8 || os === 9
}

function logPackInject(player, phase) {
  const name = player?.profile?.name || 'Unknown'
  const os = player?.clientData?.DeviceOS ?? 'unknown'

  logger.info(
    `[PackInject] ${name} | phase=${phase} | deviceOS=${os} | console=${isConsolePlayer(player)}`
  )
}

function getPackKey(player) {
  return player.profile?.xuid || player.profile?.name?.toLowerCase()
}

function removeUserFromFile(username) {
  if (!fs.existsSync(USERS_FILE)) return

  const users = fs.readFileSync(USERS_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .filter(name => name !== username)

  fs.writeFileSync(USERS_FILE, users.join('\n'))
}

process.on('uncaughtException', (err) => {
  if (err.name === 'PartialReadError') {
    console.error('Ignored PartialReadError:', err.message)
    return
  }

  console.error(err)
})

// Clear file on startup
fs.writeFileSync(USERS_FILE, '')


theme.init(config)

global._boostPlayers = new Set()
global._boostMetrics = metrics
global._boostStartTime = Date.now()

const isMaintenance = config.get('maintenance.enabled', false)

const relay = new Relay({
  version: config.get('proxy.version', '1.26.30'),
  host: config.get('proxy.host'),
  port: config.get('proxy.port'),
  destination: {
    host: config.get('destination.host'),
    port: config.get('destination.port'),
    offline: config.get('destination.offline')
  },
  offline: true,
  maxPlayers: 100,
  motd: {
    motd: isMaintenance ? 'Boost is currently under maintenance' : config.get('proxy.motd'),
    levelName: config.get('proxy.levelName')
  },
  profilesFolder: './auth_tokens',
  onMsaCode(data, player) {
    logger.info(`Player needs authentication: ${data.user_code}`)
    if (player && player.disconnect) {
      player.disconnect(
        `Boost Authentication\n\n` +
        `Visit: ${data.verification_uri}\n` +
        `Enter code: ${data.user_code}\n\n` +
        `Then reconnect to continue.`
      )
    }
  }
})

const { resolveLiveDestination } = require('./core/resolve-destination')

async function refreshDestinationIp () {
  try {
    const host = config.get('destination.host')
    const port = config.get('destination.port')
    const liveIp = await resolveLiveDestination(host, port, logger)
    if (liveIp && relay.options && relay.options.destination) {
      relay.options.destination.host = liveIp
    }
  } catch (e) {
    logger.error(`[Resolve] failed: ${e.message}`)
  }
}

refreshDestinationIp()
setInterval(refreshDestinationIp, 300000)

if (config.get('features.enableModules')) {
  loadModules(relay, config, logger)
}

const packInjector = require('./core/pack-injector')
const handlePackDownload = createHandlePackDownload({
  packInjector,
  markPlayerHasPackForPlayer,
  config,
  logger,
  theme
})

function verifyAccountLinkAsync (player) {
  const xuid = player.profile?.xuid || ''
  const name = player.profile?.name || 'Unknown'
  if (!xuid) return

  db.isAccountLinked(xuid).then(async (isLinked) => {
    if (isLinked || player.closed) return

    const characters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let identityCode = 'BST-'
    for (let i = 0; i < 5; i++) {
      identityCode += characters.charAt(Math.floor(Math.random() * characters.length))
    }

    await db.createPendingLink(xuid, name, identityCode)
    if (player.closed) return
    player.disconnect(
      `Account Not Linked\n\n` +
      `Please link your profile on our website.\n` +
      `Code: ${identityCode}\n\n` +
      `URL: http://boostproxy.club`
    )
  }).catch((err) => {
    logger.error(`Link check error: ${err.message}`)
  })
}

const originalOpenUpstream = relay.openUpstreamConnection.bind(relay)

relay.openUpstreamConnection = async function (player, clientAddr) {
  const name = player.profile?.name || 'Unknown'

  if (config.get('maintenance.enabled', false)) {
    const allowed = (config.get('maintenance.allowedPlayers', [])).map(p => p.toLowerCase())
    if (!allowed.includes(name.toLowerCase())) {
      player.disconnect(
        `BOOST PROXY DOWNTIME\n\n` +
        `Boost is currently under maintenance.\n` +
        `Retry again later.`
      )
      return
    }
  }

  if (config.get('features.enablePackInjection') && playerNeedsPackForPlayer(player)) {
    const packKey = getPlayerPackKey(player)
    logger.info(`[Pack] Phase 1 download for ${name} (${packKey || 'no-key'})`)
    logPackInject(player, 'phase1-start')
    handlePackDownload(player)
    return
  }

  if (config.get('features.enablePackInjection')) {
    logger.info(`[Pack] Phase 2 play for ${name} — connecting upstream`)
  }

  // Meteor opens upstream immediately — never await DB here (causes locating-server hang).
  if (!FREE_MODE) {
  verifyAccountLinkAsync(player)
}



  return originalOpenUpstream(player, clientAddr)
}

const connectionQueue = []
let processingQueue = false
let lastConnectTime = 0

function processConnectionQueue() {
  if (processingQueue || connectionQueue.length === 0) return
  processingQueue = true

  const { player, handler } = connectionQueue.shift()
  lastConnectTime = Date.now()
  handler(player)

  const cooldown = config.get('security.connectionCooldown')
  setTimeout(() => {
    processingQueue = false
    processConnectionQueue()
  }, cooldown)
}

relay.on('connect', (player) => {
  metrics.incrementConnections()

  const now = Date.now()
  const cooldown = config.get('security.connectionCooldown')
  const timeSinceLast = now - lastConnectTime

  if (timeSinceLast < cooldown) {
    connectionQueue.push({ player, handler: handleConnect })
    const waitTime = Math.ceil((cooldown - timeSinceLast) / 1000)
    player.queue('text', {
      type: 'system',
      needs_translation: false,
      category: 0,
      message: `${theme.label} ${theme.accent}Queue: ${theme.highlight}${waitTime}s`,
      xuid: '',
      platform_chat_id: '',
      has_filtered_message: false
    })
    processConnectionQueue()
    return
  }

  lastConnectTime = now
  handleConnect(player)
})

function handleConnect(player) {
  const addr = player.connection?.address ?? 'unknown'
  const ip = addr.split('/')[0]

  const bannedIPs = config.get('security.bannedIPs')
  if (bannedIPs.includes(ip)) {
    logger.warn(`Banned IP attempted connection: ${ip}`)
    player.disconnect('You are banned from this proxy.')
    return
  }

  const playerName = () => player.profile?.name || 'Unknown'

  if (config.get('logging.logConnections')) {
    logger.connection(playerName(), ip)
  }

  player._boostState = {
    connected: false,
    joinTime: Date.now(),
    ip: ip,
    modules: {}
  }

  try {
    require('./utils/invutil').setup(player)
  } catch (e) {
    logger.warn(`InvUtil setup failed: ${e.message}`)
  }

  installSafePacketHooks(player, logger)

  // Pack stack injection before modules — Lifeboat join stack must include our HUD.
  if (config.get('features.enablePackInjection')) {
    attachPackStack(player)
  }

  if (config.get('features.enableModules')) {
    runOnPlayer(player, relay, config, logger)
  }

  const checkUpstream = setInterval(() => {
    if (player.upstream) {
      clearInterval(checkUpstream)
      player.upstream.on('error', () => {})
      player.upstream.on('kick', (reason) => {
        logger.warn(`${playerName()} kicked: ${JSON.stringify(reason)}`)
      })
    }
  }, 500)
  setTimeout(() => clearInterval(checkUpstream), 30000)

  const markInGame = async (reason) => {
    if (player._boostState.connected) return
    player._boostState.connected = true
    addUserToFile(playerName())
    logger.success(`${playerName()} connected successfully (${reason})`)
    global._boostPlayers.add(playerName())
    metrics.incrementActivePlayers()
    try {
      await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `✅ **${playerName()}** connected successfully` })
      })
    } catch (err) {
      logger.error(`Webhook failed: ${err.message}`)
    }
  }

  player.on('clientbound', async ({ name: pktName, params }) => {
    if (player._boostState.connected) return

    if (!player._boostJoinSeen) player._boostJoinSeen = new Set()
    const tag = pktName === 'play_status' ? `${pktName} (${params.status})` : pktName
    if (!player._boostJoinSeen.has(tag)) {
      player._boostJoinSeen.add(tag)
      logger.info(`${playerName()} join: ${tag}`)
    }

    if (pktName === 'play_status' && params.status === 'player_spawn') {
      await markInGame('spawn')
      return
    }

    if (pktName === 'text') {
      const msg = params.message ?? ''
      if (msg.includes('Welcome to') || msg.includes('Life') || msg.includes('Survival Mode')) {
        await markInGame('welcome')
      }
    }
  })

  player.on('close', (reason) => {
    const r = reason ? String(reason) : 'no reason'
    if (!player._boostState.connected) {
      logger.warn(`${playerName()} closed before in-game (${r})`)
    } else {
      logger.info(`${playerName()} disconnected (${r})`)
      removeUserFromFile(playerName())
      global._boostPlayers.delete(playerName())
      metrics.decrementActivePlayers()
    }
  })
}

relay.on('error', (err) => {
  logger.error(`Relay error: ${err.message ?? err}`)
})

process.on('uncaughtException', (err) => {
  if (err.message && (err.message.includes('Failed to send') || err.message.includes('sendto failed'))) {
    return
  }
  logger.error(`Uncaught exception: ${err.message}`)
  if (config.get('logging.logErrors')) {
    logger.error(err.stack)
  }
})

process.on('unhandledRejection', (reason) => {
  if (config.get('logging.logErrors')) {
    logger.error(`Unhandled rejection: ${reason}`)
  }
})

relay.listen()

console.log('')
console.log('\x1b[94m    ██████╗  ██████╗  ██████╗ ███████╗████████╗\x1b[0m')
console.log('\x1b[94m    ██╔══██╗██╔═══██╗██╔═══██╗██╔════╝╚══██╔══╝\x1b[0m')
console.log('\x1b[96m    ██████╔╝██║   ██║██║   ██║███████╗   ██║   \x1b[0m')
console.log('\x1b[96m    ██╔══██╗██║   ██║██║   ██║╚════██║   ██║   \x1b[0m')
console.log('\x1b[96m    ██████╔╝╚██████╔╝╚██████╔╝███████║   ██║   \x1b[0m')
console.log('\x1b[96m    ╚═════╝  ╚═════╝  ╚═════╝ ╚══════╝   ╚═╝   \x1b[0m')
console.log('\x1b[90m    ━━━━━━━━━━━━━━ PROXY ━━━━━━━━━━━━━━\x1b[0m')
console.log('')
console.log(`\x1b[90m    Version:     \x1b[96mv4.0.0\x1b[0m`)
console.log(`\x1b[90m    Protocol:    \x1b[96m${config.get('proxy.version', '1.26.30')}\x1b[0m`)
console.log(`\x1b[90m    Brand:       \x1b[94m${config.get('theme.brand', 'Boost')}\x1b[0m`)
console.log(`\x1b[90m    Listening:   \x1b[37m${config.get('proxy.host')}:${config.get('proxy.port')}\x1b[0m`)
console.log(`\x1b[90m    Target:      \x1b[37m${config.get('destination.host')}:${config.get('destination.port')}\x1b[0m`)
console.log(`\x1b[90m    Prefix:      \x1b[96m${config.get('theme.commands.prefix', '.')}help\x1b[0m`)
console.log(`\x1b[90m    Modules:     \x1b[37m${getLoadedModules().length} loaded\x1b[0m`)
console.log('')
if (isMaintenance) {
  console.log('\x1b[31m    DOWNTIME MODE ACTIVE — restricting connections\x1b[0m')
  console.log('')
} else {
  console.log('\x1b[94m    Ready to accept connections!\x1b[0m')
  console.log('')
}

if (config.get('features.enableMetrics')) {
  setInterval(() => {
    const stats = metrics.getStats()
    logger.info(`Metrics: ${stats.totalConnections} connections, ${stats.activePlayers} active, ${stats.uptime}s uptime`)
  }, 300000)
}