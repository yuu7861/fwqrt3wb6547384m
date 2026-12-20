'use strict';

const { registerCommand } = require('./chat-commands');
const theme = require('../core/theme');

const DEFAULT_SPEED = 2;

module.exports = {
  name: 'Fly',
  description: 'Ability to fly.',

  onPlayer(player) {
    if (player._flyEnabled === undefined) player._flyEnabled = false;

    player._flyHSpeed = DEFAULT_SPEED;
    player._flyVSpeed = DEFAULT_SPEED;
    player._flyFlying = false;

    player.on('serverbound', (data) => {
      if (!player._flyEnabled || !player._flyFlying || data.name !== 'player_auth_input' || !data.params || !player._runtimeId) return;

      const params = data.params;
      const flags = params.input_data;
      if (!flags) return;

      let vy = 0;
      if (flags.ascend || flags.jumping || flags.want_up || flags.jump_current_raw) vy = player._flyVSpeed * 0.4;
      else if (flags.descend || flags.sneaking || flags.want_down || flags.sneak_current_raw) vy = -player._flyVSpeed * 0.4;

      const yawRad = -(params.yaw || 0) * Math.PI / 180;
      const mv = params.move_vector || { x: 0, z: 0 };
      const fwd = mv.z || 0, strafe = mv.x || 0;
      let vx = 0, vz = 0;
      if (Math.abs(fwd) > 0.1 || Math.abs(strafe) > 0.1) {
        vx = (Math.sin(yawRad) * fwd + Math.cos(yawRad) * strafe) * (player._flyHSpeed * 0.4);
        vz = (Math.cos(yawRad) * fwd - Math.sin(yawRad) * strafe) * (player._flyHSpeed * 0.4);
      }

      player.queue('set_entity_motion', { runtime_entity_id: BigInt(player._runtimeId), velocity: { x: vx, y: vy, z: vz }, tick: 0n });
      data.canceled = true;
    });
  },

  onEnable() {
    registerCommand('fly', 'Fly.', (player, args) => {
      const action = (args[0] || '').toLowerCase();
      const val = parseFloat(args[1]);

      if (action === 'hspeed' || action === 'vspeed') {
        if (isNaN(val) || val <= 0 || val > 10) { sendMsg(player, theme.error('Value must be 1-10')); return; }
        if (action === 'hspeed') player._flyHSpeed = val;
        else player._flyVSpeed = val;
        sendMsg(player, theme.line('Fly', `${action} set to §f${val}`));
      } else {
        player._flyEnabled = !player._flyEnabled;
        player._flyFlying = player._flyEnabled;
        sendMsg(player, theme.toggle('Fly', player._flyEnabled));
      }
    }, {
      action: {
        type: 'enum',
        enumName: 'FlyAction',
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