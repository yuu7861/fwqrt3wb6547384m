module.exports = {
  name: 'CrashLogger',

  onPlayer(player) {
    const last = []

    player.on('serverbound', (data, meta) => {
      last.push({ meta, data })
      if (last.length > 100) last.shift()

      if (meta?.name === 'player_auth_input') {
        console.log('=== player_auth_input META ===')
        console.log(meta)

        console.log('=== DATA ===')
        console.log(JSON.stringify(data, null, 2))
      }
    })

    process.on('uncaughtException', (err) => {
      console.log('=== CRASH ===')
      console.log(err)

      console.log('=== LAST PACKETS ===')
      for (const p of last.slice(-10)) {
        console.log(p.meta?.name)
      }

      const a = last.filter(p => p.meta?.name === 'player_auth_input').pop()
      if (a) console.log(JSON.stringify(a.data, null, 2))
    })
  }
}