'use strict';

const fs = require('fs');
const path = require('path');
const { registerCommand } = require('./chat-commands');
const theme = require('../core/theme');

const logFilePath = path.join(__dirname, 'errors.log');

function logError(error) {
    const logEntry = `[${new Date().toISOString()}] ERROR: ${error.stack || error}\n`;
    fs.appendFile(logFilePath, logEntry, (err) => {});
}

process.on('uncaughtException', logError);
process.on('unhandledRejection', logError);

module.exports = {
  name: 'LbReach',
  description: 'Hit enemies from far away using packet spoofing at 60Hz',

  onPlayer(player, relay) {
    player._lbreachEnabled = false;
    player._lbreachDebug = false;
    player._lbreachReach = 50.0;
    player._lbreachDelay = 250;
    player._lbreachLastAttack = 0;
    player._lbreachPos = { x: 0, y: 0, z: 0 };
    player._lbreachRot = { pitch: 0, yaw: 0 };

    player.on('serverbound', (data) => {
      if (data.name === 'player_auth_input' && data.params?.position) {
        player._lbreachPos = data.params.position;
        player._lbreachRot = { pitch: data.params.pitch || 0, yaw: data.params.yaw || 0 };
      }
    });

    player.on('clientbound', (data) => {
      if (data.name === 'start_game' && data.params) player._lbreachRid = Number(data.params.runtime_entity_id);
    });

    player._lbreachInterval = setInterval(() => {
      if (!player._lbreachEnabled) return;
      const now = Date.now();
      if (now - player._lbreachLastAttack < player._lbreachDelay) return;

      let closest = null;
      let minDist = player._lbreachReach;
      for (const [rid, ent] of player._kaEntities || []) {
        if (ent.type !== 'player') continue;
        const dx = ent.x - player._lbreachPos.x;
        const dy = ent.y - player._lbreachPos.y;
        const dz = ent.z - player._lbreachPos.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist < minDist) { minDist = dist; closest = { rid: Number(rid), x: ent.x, y: ent.y, z: ent.z }; }
      }

      if (!closest) return;
      player._lbreachLastAttack = now;
      if (player._lbreachDebug) sendMsg(player, theme.line('LbReach', `Hit player: ${closest.rid}`));

      const start = { ...player._lbreachPos };
      const end = { x: closest.x, y: closest.y, z: closest.z };
      const dist = Math.sqrt(Math.pow(end.x - start.x, 2) + Math.pow(end.y - start.y, 2) + Math.pow(end.z - start.z, 2));
      const steps = Math.max(1, Math.floor(dist / 3.0));

      for (let i = 0; i <= steps; i++) {
        const r = i / steps;
        sendPos(player, { x: start.x + (end.x - start.x) * r, y: start.y + (end.y - start.y) * r, z: start.z + (end.z - start.z) * r });
      }

      player.upstream.queue('inventory_transaction', {
        transaction: { legacy: { legacy_request_id: 0 }, transaction_type: 'item_use_on_entity', actions: [],
          transaction_data: { entity_runtime_id: closest.rid, action_type: 'attack', hotbar_slot: 0, held_item: { network_id: 0 }, player_pos: end, click_pos: { x: 0, y: 0, z: 0 } }
        }
      });

      player.queue('animate', { action_id: 1, runtime_entity_id: player._lbreachRid || 1, rowing_time: 0 });

      for (let i = steps; i >= 0; i--) {
        const r = i / steps;
        sendPos(player, { x: start.x + (end.x - start.x) * r, y: start.y + (end.y - start.y) * r, z: start.z + (end.z - start.z) * r });
      }
    }, 1000 / 60);

    player.on('close', () => clearInterval(player._lbreachInterval));
  },

  onEnable(relay) {
    registerCommand('lbreach', 'Reach configuration (.lbreach on/off/range/debug)', (player, args) => {
      const cmd = (args[0] || '').toLowerCase();
      if (cmd === 'on') { player._lbreachEnabled = true; sendMsg(player, theme.toggle('LbReach', true)); }
      else if (cmd === 'off') { player._lbreachEnabled = false; sendMsg(player, theme.toggle('LbReach', false)); }
      else if (cmd === 'range') { player._lbreachReach = parseFloat(args[1]) || 50.0; sendMsg(player, theme.line('LbReach', `Range: ${player._lbreachReach}`)); }
      else if (cmd === 'debug') { player._lbreachDebug = !player._lbreachDebug; sendMsg(player, theme.line('LbReach', `Debug: ${player._lbreachDebug}`)); }
    });
  }
};

function sendPos(player, p) {
  player.upstream.queue('move_player', { runtime_id: 0, position: { x: p.x, y: p.y + 0.1, z: p.z }, pitch: player._lbreachRot.pitch, yaw: player._lbreachRot.yaw, head_yaw: player._lbreachRot.yaw, mode: 1, on_ground: true, ridden_runtime_id: 0, teleport: { cause: 0, source_entity_type: 0 }, tick: 0 });
  
  player.upstream.queue('player_auth_input', {
    pitch: player._lbreachRot.pitch, yaw: player._lbreachRot.yaw, position: p, move_vector: { x: 0, y: 0 },
    head_yaw: player._lbreachRot.yaw, input_data: 0, input_mode: 0, play_mode: 0,
    interaction_model: 0, interact_rotation: { x: 0, y: 0 }, tick: 0,
    delta: { x: 0, y: 0, z: 0 }, analogue_move_vector: { x: 0, y: 0 }, camera_orientation: { x: 0, y: 0, z: 1 }, raw_move_vector: { x: 0, y: 0 },
    ticks_alive: 0
  });

  player.upstream.queue('player_auth_input', {
    pitch: player._lbreachRot.pitch, yaw: player._lbreachRot.yaw, position: { x: p.x, y: p.y + 0.1, z: p.z }, move_vector: { x: 0, y: 0 },
    head_yaw: player._lbreachRot.yaw, input_data: 0, input_mode: 0, play_mode: 0,
    interaction_model: 0, interact_rotation: { x: 0, y: 0 }, tick: 0,
    delta: { x: 0, y: 0, z: 0 }, analogue_move_vector: { x: 0, y: 0 }, camera_orientation: { x: 0, y: 0, z: 1 }, raw_move_vector: { x: 0, y: 0 },
    ticks_alive: 0
  });
}

function sendMsg(p, t) { p.queue('text', { type: 'system', needs_translation: false, category: 0, message: t, xuid: '', platform_chat_id: '', has_filtered_message: false }); }