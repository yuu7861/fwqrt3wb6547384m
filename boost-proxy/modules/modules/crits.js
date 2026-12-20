'use strict'

const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

function clonePacket(obj) {
    if (obj === null || typeof obj !== 'object') return obj
    if (typeof obj === 'bigint') return obj
    if (Array.isArray(obj)) return obj.map(clonePacket)

    const cloned = {}
    for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
            cloned[key] = clonePacket(obj[key])
        }
    }
    return cloned
}

module.exports = {
    name: 'CriticalsLB',
    description: 'Each hit is a critical hit',

    onPlayer(player, relay) {
        if (player._criticalsEnabled === undefined) player._criticalsEnabled = false

        let lastInputPacket = null
        let playerRuntimeId = null

        player.on('clientbound', (data) => {
            if (data.name === 'start_game' && data.params) {
                playerRuntimeId = data.params.runtime_entity_id
            }
        })

        player.on('serverbound', (data) => {
            if (!player._criticalsEnabled || !player.upstream) return

            if (data.name === 'move_player') {
                if (data.params) {
                    data.params.on_ground = false
                }
            }

            if (data.name === 'player_auth_input' && data.params) {
                lastInputPacket = clonePacket(data.params)
            }

            if (data.name === 'inventory_transaction') {
                const tx = data.params?.transaction
                if (tx && tx.transaction_type === 'item_use_on_entity' && tx.transaction_data?.action_type === 'attack') {
                    if (!lastInputPacket || lastInputPacket.tick === undefined) return

                    let mockPacketUp = clonePacket(lastInputPacket)

                    if (mockPacketUp.input_data) {
                        mockPacketUp.input_data.up = false
                        mockPacketUp.input_data.down = false
                        mockPacketUp.input_data.left = false
                        mockPacketUp.input_data.right = false
                        mockPacketUp.input_data.up_left = false
                        mockPacketUp.input_data.up_right = false
                        mockPacketUp.input_data.down_left = false
                        mockPacketUp.input_data.down_right = false
                        mockPacketUp.input_data.jumping = false
                        mockPacketUp.input_data.jump_down = false
                    }

                    if (mockPacketUp.position) {
                        mockPacketUp.position.y += 1.0
                    }

                    mockPacketUp.tick = BigInt(mockPacketUp.tick) + 1n

                    player.upstream.queue('player_auth_input', mockPacketUp)

                    let mockPacketDown = clonePacket(mockPacketUp)
                    if (mockPacketDown.position) {
                        mockPacketDown.position.y -= 0.5
                    }

                    for (let i = 0; i < 6; i++) {
                        mockPacketDown.tick = BigInt(mockPacketDown.tick) + 1n
                        player.upstream.queue('player_auth_input', mockPacketDown)
                    }
                }
            }
        })
    },

    onEnable(relay) {
        registerCommand('criticals', 'Performs a critical hit for each normal hit.', (player) => {
            player._criticalsEnabled = !player._criticalsEnabled
            sendMsg(player, theme.toggle('CriticalsLB', player._criticalsEnabled))
        })
    }
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }) }