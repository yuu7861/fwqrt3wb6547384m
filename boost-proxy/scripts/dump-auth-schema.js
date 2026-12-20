'use strict'
const mcData = require('minecraft-data')('bedrock_1.26.30')
const t = mcData.protocol.types.packet_player_auth_input
console.log(JSON.stringify(t, null, 2).slice(0, 8000))
