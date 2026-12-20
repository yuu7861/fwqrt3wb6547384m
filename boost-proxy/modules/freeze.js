'use strict'

const fs = require('fs')
const path = require('path')
const { registerCommand } = require('./chat-commands')
const theme = require('../core/theme')

module.exports = {
    name: 'Freeze',
    description: 'Freezes players',

    onEnable() {
        registerCommand('freeze', 'Freeze players', (player) => {
            let message = ''
            try {
                message = fs.readFileSync(path.join(__dirname, 'spam.txt'), 'utf8')
            } catch (e) {
                return
            }

            sendMsg(player, '§bPlayers frozen.')

            let count = 0
            const interval = setInterval(() => {
                if (count >= 2) {
                    clearInterval(interval)
                    return
                }

                if (player.downstream) {
                    player.downstream.queue('text', {
                        type: 1,
                        needs_translation: false,
                        source_name: '',
                        xuid: '',
                        platform_chat_id: '',
                        message: message.trim()
                    })
                }
                count++
            }, 1000)
        })
    }
}

function sendMsg(p, t) {
    p.queue('text', { 
        type: 'system', 
        needs_translation: false, 
        category: 0, 
        message: t, 
        xuid: '', 
        platform_chat_id: '', 
        has_filtered_message: false 
    })
}