'use strict'

/**
 * Live-IP resolver for the destination server.
 *
 * Problem this solves: `play.lbsg.net` uses round-robin DNS across many IPs,
 * and some of them are dead/stale from a given VPS's resolver — so the proxy
 * sometimes points at an IP that never answers RakNet ("Ping timed out") even
 * though the server is perfectly reachable on its OTHER IPs.
 *
 * This resolves ALL A-records for the host, RakNet-pings each, and returns the
 * first IP that actually responds. No hardcoded IP that can go stale.
 */

const dns = require('dns').promises

async function resolveLiveDestination (host, port, logger) {
  const log = (m) => { try { logger ? logger.info(m) : console.log(m) } catch (_) { console.log(m) } }

  // If host is already a literal IP, just use it.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host

  let ips = []
  try {
    ips = await dns.resolve4(host)
  } catch (e) {
    log(`[Resolve] DNS lookup failed for ${host}: ${e.message} — using hostname as-is`)
    return host
  }
  if (!ips.length) return host

  log(`[Resolve] ${host} → ${ips.length} IP(s): ${ips.join(', ')}`)

  // Lazy-require so a load failure here can't break startup.
  let ping
  try { ping = require('bedrock-protocol').ping } catch (_) { return ips[0] }

  // Ping all candidates in parallel, take the first that answers.
  const attempts = ips.map(ip =>
    ping({ host: ip, port })
      .then(ad => ({ ip, ok: true, version: ad?.version }))
      .catch(() => ({ ip, ok: false }))
  )

  const results = await Promise.all(attempts)
  const live = results.find(r => r.ok)
  if (live) {
    log(`[Resolve] ✓ live destination ${live.ip} (v${live.version})`)
    return live.ip
  }

  log(`[Resolve] ⚠ no IP answered RakNet — falling back to ${ips[0]}`)
  return ips[0]
}

module.exports = { resolveLiveDestination }
