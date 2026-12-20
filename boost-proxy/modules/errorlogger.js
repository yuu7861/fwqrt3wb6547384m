'use strict'

module.exports = {
  name: 'PacketErrorLogger',
  description: 'Logs only packet/protocol errors',

  onPlayer(player, relay) {
    player.on('error', (err) => {
      console.error('\n========== PLAYER ERROR ==========')
      console.error(err?.stack || err)
      console.error('=================================\n')
    })

    if (relay?.on) {
      relay.on('error', (err) => {
        console.error('\n=========== RELAY ERROR ===========')
        console.error(err?.stack || err)
        console.error('==================================\n')
      })
    }
  },

  onEnable() {
    process.on('uncaughtException', (err) => {
      console.error('\n====== UNCAUGHT EXCEPTION ======')
      console.error(err?.stack || err)

      if (err?.partialReadError) {
        console.error('*** PROTOBUF PARTIAL READ ERROR ***')
      }

      console.error('=================================\n')
    })

    process.on('unhandledRejection', (reason) => {
      console.error('\n===== UNHANDLED REJECTION =====')
      console.error(reason?.stack || reason)
      console.error('===============================\n')
    })

    console.log('[PacketErrorLogger] enabled')
  }
}