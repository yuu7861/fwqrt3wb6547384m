/**
 * Join Message Module
 * ─────────────────────────────────────────────────────────────────────────
 * Shows a fully customizable welcome title + subtitle AND a chat banner when
 * a player joins. Everything (text, colors, timing, chat lines) is driven by
 * config.json -> theme.joinMessage, with {player} / {prefix} / {brand}
 * placeholder support.
 */

'use strict'

const theme = require('../core/theme')

function tcfg(config, key, fallback) {
  const v = config.get('theme.joinMessage.' + key)
  return v === null || v === undefined ? fallback : v
}

module.exports = {
  name: 'Join Message',
  description: 'Customizable welcome title and chat banner on join',

  onPlayer(player, relay, config, logger) {
    if (tcfg(config, 'enabled', true) === false) return

    let shown = false

    player.on('clientbound', ({ name }) => {
      if (shown) return
      if (name !== 'text') return
      shown = true

      const playerName = player.profile?.name || 'Player'
      const delay = tcfg(config, 'delay', 3000)
      const fadeIn = tcfg(config, 'fadeIn', 10)
      const stay = tcfg(config, 'stay', 70)
      const fadeOut = tcfg(config, 'fadeOut', 20)

      const title = theme.format(
        tcfg(config, 'title', `${theme.secondary}${theme.bold}✦ ${theme.brand.toUpperCase()} ✦`),
        { player: playerName }
      )
      const subtitle = theme.format(
        tcfg(config, 'subtitle', `${theme.accent}Type ${theme.secondary}${theme.bold}{prefix}help ${theme.accent}for commands`),
        { player: playerName }
      )

      const chatLines = tcfg(config, 'chatLines', null)

      setTimeout(() => {
        // Durations
        player.queue('set_title', {
          type: 5,
          text: '',
          fade_in_time: fadeIn,
          stay_time: stay,
          fade_out_time: fadeOut,
          xuid: '',
          platform_online_id: '',
          filtered_message: ''
        })

        // Title
        player.queue('set_title', {
          type: 2,
          text: title,
          fade_in_time: fadeIn,
          stay_time: stay,
          fade_out_time: fadeOut,
          xuid: '',
          platform_online_id: '',
          filtered_message: ''
        })

        // Subtitle
        player.queue('set_title', {
          type: 3,
          text: subtitle,
          fade_in_time: fadeIn,
          stay_time: stay,
          fade_out_time: fadeOut,
          xuid: '',
          platform_online_id: '',
          filtered_message: ''
        })

        // Chat banner
        if (Array.isArray(chatLines) && chatLines.length) {
          const message = chatLines
            .map(l => theme.format(l, { player: playerName }))
            .join('\n')
          player.queue('text', {
            type: 'system',
            needs_translation: false,
            category: 0,
            message,
            xuid: '',
            platform_chat_id: '',
            has_filtered_message: false
          })
        }
      }, delay)
    })
  }
}
