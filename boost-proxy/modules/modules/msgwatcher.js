'use strict'

const fs = require('fs')
const path = require('path')

const FILE_PATH = path.join(__dirname, '..', 'messages.txt');

module.exports = {
  name: 'MessageWatcher',

  onPlayer(player, relay) {
    let lastMessage = null
    let watcher = null

    function readFirstLine() {
      try {
        if (!fs.existsSync(FILE_PATH)) return null

        const data = fs.readFileSync(FILE_PATH, 'utf8')
        const firstLine = data.split('\n')[0].trim()

        if (!firstLine) return null
        return firstLine
      } catch (e) {
        return null
      }
    }

    function sendMessage(msg) {
      player.queue('text', {
        type: 'system',
        needs_translation: false,
        category: 0,
        message: `§a[Live] §f${msg}`,
        xuid: '',
        platform_chat_id: '',
        has_filtered_message: false
      })
    }

    function checkUpdate() {
      const msg = readFirstLine()
      if (!msg) return

      if (msg !== lastMessage) {
        lastMessage = msg
        sendMessage(msg)
      }
    }

    // initial check
    checkUpdate()

    // real-time file watcher
    watcher = fs.watch(FILE_PATH, { persistent: true }, () => {
      checkUpdate()
    })

    // fallback polling (prevents missed events on some OS/file systems)
    const interval = setInterval(checkUpdate, 1000)

    player.on('disconnect', () => {
      try { watcher && watcher.close() } catch {}
      clearInterval(interval)
    })
  }
}