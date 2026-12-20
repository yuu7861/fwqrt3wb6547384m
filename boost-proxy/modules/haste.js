'use strict'

/**
 * Haste — Instant mining + game-tick speedup (formerly two modules).
 *
 *   Insta-mine: bundles a stop_break alongside every start_break / crack_break
 *   the client emits in player_auth_input.block_action, so the server completes
 *   the break the same tick.
 *
 *   Tick speedup: drifts the outbound `ticks_alive` faster than real time.
 *   Server treats more elapsed ticks as more time passed, so eating, mining,
 *   attacking, and digging all run faster. (was modules/timerbypass.js)
 *
 *   .haste on / off
 *   .haste speed <0.5-3>     game-tick multiplier (default 1.2)
 */

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

const DEFAULT_SPEED = 1.2

module.exports = {
  name: 'Haste',
  description: 'Instant mining + game-tick speedup',

  onPlayer (player, relay) {
    if (player._hasteEnabled === undefined) player._hasteEnabled = false
    if (player._hasteSpeed === undefined) player._hasteSpeed = DEFAULT_SPEED
    player._hasteVirtualTicks = null

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._runtimeId = data.params.runtime_entity_id
    })

    player.on('serverbound', (data) => {
      if (!player._hasteEnabled || data.name !== 'player_auth_input' || !data.params) return

      // Insta-mine: when you start breaking a block, append a stop_break for
      // the same position in the same packet so the server completes it
      // instantly.
      const ba = data.params.block_action
      if (Array.isArray(ba) && ba.length) {
        const targets = ba.filter(a => a.action === 'start_break' || a.action === 'crack_break')
        for (const t of targets) {
          if (!t.position) continue
          const dup = ba.some(a => a.action === 'stop_break' && a.position &&
            a.position.x === t.position.x && a.position.y === t.position.y && a.position.z === t.position.z)
          if (!dup) ba.push({ action: 'stop_break', position: t.position, face: t.face != null ? t.face : 1 })
        }
      }

      // Tick speedup: drift virtual ticks faster than real time. If real
      // ticks ever go backwards (rejoin / dimension change) reset the
      // virtual counter so we don't lock into stale time.
      const realTicks = data.params.ticks_alive || 0
      if (player._hasteVirtualTicks === null) player._hasteVirtualTicks = realTicks
      if (Math.abs(player._hasteVirtualTicks - realTicks) > 1000 && player._hasteVirtualTicks < realTicks) {
        player._hasteVirtualTicks = realTicks
      }
      player._hasteVirtualTicks += player._hasteSpeed
      data.params.ticks_alive = Math.floor(player._hasteVirtualTicks)
    })
  },

  onEnable (relay) {
    registerCommand('haste', 'Instant mining + tick-speedup (.haste on/off/speed <0.5-3>)', (player, args) => {
      const arg = (args[0] || '').toLowerCase()
      if (arg === 'on') {
        player._hasteEnabled = true
        player._hasteVirtualTicks = null
        sendMsg(player, theme.toggle('Haste', true, `— blocks instant + ${player._hasteSpeed}x ticks`))
      } else if (arg === 'off') {
        player._hasteEnabled = false
        sendMsg(player, theme.toggle('Haste', false))
      } else if (arg === 'speed') {
        const v = parseFloat(args[1])
        if (isNaN(v) || v < 0.5 || v > 3) { sendMsg(player, theme.error('.haste speed <0.5-3>')); return }
        player._hasteSpeed = v
        sendMsg(player, theme.line('Haste', `tick speed §f${v}x`))
      } else {
        player._hasteEnabled = !player._hasteEnabled
        sendMsg(player, theme.toggle('Haste', player._hasteEnabled))
      }
    })
  }
}

function sendMsg (p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }
