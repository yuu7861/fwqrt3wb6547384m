'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

// Stagger coord-leak chat messages so the server doesn't drop them as spam.
// 600ms between sends covers most chat rate-limits and lets you dump 100+
// players in a couple minutes.
const SEND_GAP_MS = 600

module.exports = {
  name: 'CoordLeak',
  description: 'Leak tracked player coords in chat',

  onPlayer (player, relay) {},

  onEnable (relay) {
    registerCommand('coordleak', 'Leak tracked player coords (.coordleak [count])', (player, args) => {
      // The smscan module is the source of truth now (used to be playertp's
      // _trackedPlayers; we migrated when smscan replaced playertp).
      const map = player._smscanPlayers
      if (!map || map.size === 0) {
        sendMsg(player, theme.error('No players tracked. Run §f.smscan §ffirst.'))
        return
      }
      if (!player.upstream) return

      // Optional limit — `.coordleak 50` dumps the 50 closest, otherwise
      // every tracked player goes through.
      const limit = parseInt(args[0]) || map.size
      const myPos = player._smscanPos || { x: 0, y: 0, z: 0 }
      const all = [...map.values()].sort((a, b) => dist2D(myPos, a) - dist2D(myPos, b))
      const list = all.slice(0, Math.min(limit, all.length))

      let count = 0
      for (const info of list) {
        const i = count
        setTimeout(() => {
          if (!player.upstream) return
          try {
            player.upstream.queue('text', {
              type: 'chat',
              needs_translation: false,
              source_name: `${info.displayName} @ ${Math.floor(info.x)}, ${Math.floor(info.y)}, ${Math.floor(info.z)}`,
              message: `${info.displayName} coords`,
              xuid: player.profile?.xuid || '',
              platform_chat_id: '',
              filtered_message: ''
            })
          } catch (e) { /* drop */ }
        }, i * SEND_GAP_MS)
        count++
      }

      const eta = Math.ceil((count * SEND_GAP_MS) / 1000)
      sendMsg(player, theme.line('CoordLeak', `§7Sending §f${count}§7 coords (§f~${eta}s§7)`))
    })
  }
}

function dist2D (a, b) {
  const dx = (a.x || 0) - (b.x || 0), dz = (a.z || 0) - (b.z || 0)
  return Math.sqrt(dx * dx + dz * dz)
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
