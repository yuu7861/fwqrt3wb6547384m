'use strict';

const { registerCommand } = require('./chat-commands');
const theme = require('../core/theme');

const DEFAULT_SPEED = 2;
const DOUBLE_TAP_MS = 300;

module.exports = {
    name: 'CreativeFly',
    description: 'Double-tap jump to fly',

    onPlayer(player) {
        if (player._cflyEnabled === undefined) player._cflyEnabled = false;
        player._cflyHSpeed = DEFAULT_SPEED;
        player._cflyVSpeed = DEFAULT_SPEED;
        player._cflyFlying = false;
        player._cflyLastJump = 0;
        player._cflyWasJumping = false;

        player.on('clientbound', (data) => {
            if (data.name === 'start_game' && data.params) player._runtimeId = data.params.runtime_entity_id;
            if (data.name === 'entity_event' && data.params && player._cflyFlying) {
                if (data.params.event_id === 'death_smoke_cloud' && String(data.params.runtime_entity_id) === String(player._runtimeId)) {
                    player._cflyFlying = false;
                }
            }
            if (data.name === 'set_health' && data.params && data.params.health <= 0) player._cflyFlying = false;
            if (data.name === 'respawn' || data.name === 'change_dimension') player._cflyFlying = false;
        });

        player.on('serverbound', (data) => {
            if (!player._cflyEnabled || data.name !== 'player_auth_input' || !data.params || !player._runtimeId) return;

            const params = data.params;
            const flags = params.input_data;
            if (!flags || typeof flags !== 'object') return;

            const jumping = flags.jumping || flags.want_up || flags.jump_current_raw;
            if (jumping && !player._cflyWasJumping) {
                const now = Date.now();
                if (now - player._cflyLastJump < DOUBLE_TAP_MS) {
                    player._cflyFlying = !player._cflyFlying;
                    sendMsg(player, theme.toggle('CreativeFly', player._cflyFlying, player._cflyFlying ? '§aFlying' : '§cLanded'));
                    player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._runtimeId), velocity: { x: 0, y: 0, z: 0 }, tick: 0n });
                    player._cflyLastJump = 0;
                } else { player._cflyLastJump = Date.now(); }
            }
            player._cflyWasJumping = jumping;

            if (!player._cflyFlying) return;

            let vy = 0;
            if (flags.ascend || flags.jumping || flags.want_up || flags.jump_current_raw) vy = player._cflyVSpeed * 0.4;
            else if (flags.descend || flags.sneaking || flags.want_down || flags.sneak_current_raw) vy = -player._cflyVSpeed * 0.4;

            const yawRad = -(params.yaw || 0) * Math.PI / 180;
            const mv = params.move_vector || { x: 0, z: 0 };
            const fwd = mv.z !== undefined ? mv.z : (mv.y || 0), strafe = mv.x || 0;
            let vx = 0, vz = 0;
            if (Math.abs(fwd) > 0.1 || Math.abs(strafe) > 0.1) {
                vx = (Math.sin(yawRad) * fwd + Math.cos(yawRad) * strafe) * (player._cflyHSpeed * 0.4);
                vz = (Math.cos(yawRad) * fwd - Math.sin(yawRad) * strafe) * (player._cflyHSpeed * 0.4);
            }

            // Inviamo solo il movimento al client, senza modificare la posizione upstream (così il server applica le collisioni)
            player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._runtimeId), velocity: { x: vx, y: vy, z: vz }, tick: 0n });
        });
    },

    onEnable() {
        registerCommand('cfly', 'Fly like in creative mode.', (player, args) => {
            const action = (args[0] || '').toLowerCase();
            const val = parseFloat(args[1]);

            if (action === 'hspeed' || action === 'vspeed') {
                if (isNaN(val) || val <= 0 || val > 10) { sendMsg(player, theme.error('Value must be 1-10')); return; }
                if (action === 'hspeed') player._cflyHSpeed = val;
                else player._cflyVSpeed = val;
                sendMsg(player, theme.line('CreativeFly', `${action} set to ${val}`));
            } else {
                player._cflyEnabled = !player._cflyEnabled;
                player._cflyFlying = false;
                sendMsg(player, theme.toggle('CreativeFly', player._cflyEnabled));
            }
        }, {
            action: {
                type: 'enum',
                enumName: 'CflyAction',
                values: ['hspeed', 'vspeed'],
                optional: true
            },
            value: {
                type: 'float',
                optional: true
            }
        });
    }
};

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }); }
