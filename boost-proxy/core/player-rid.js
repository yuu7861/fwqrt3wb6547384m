'use strict'

function syncPlayerRids (player, rid) {
  if (rid == null) return
  player._runtimeId = rid
  player._kaRid = rid
  player._kaRuntimeId = rid
  player._meteorauraRid = rid
  player._disablerRid = rid
  const st = player._invUtilState
  if (st) st.rid = rid
}

function isSelfRid (player, rid) {
  const my = player._runtimeId ?? player._kaRid ?? player._meteorauraRid
  if (my == null || rid == null) return false
  return String(my) === String(rid)
}

function saveCombatWantFlags (player) {
  player._meteorauraWantOn = !!player._meteorauraEnabled
  player._mobauraWantOn = !!player._mobauraEnabled
  player._triggerbotWantOn = !!player._triggerbotEnabled
}

function restoreCombatAfterRespawn (player) {
  player._meteorauraGuardUntil = 0
  player._meteorauraLastAttack = 0
  player._reachActive = false
  // Prevent burst from firing immediately after respawn with stale positions
  player._meteorauraRespawnUntil = Date.now() + 2500

  if (player._meteorauraWantOn && player._disablerEnabled !== false) {
    player._meteorauraEnabled = true
    if (typeof player._meteorauraStartLoop === 'function') player._meteorauraStartLoop()
  }
  if (player._mobauraWantOn) player._mobauraEnabled = true
  if (player._triggerbotWantOn) player._triggerbotEnabled = true
}

module.exports = {
  syncPlayerRids,
  isSelfRid,
  saveCombatWantFlags,
  restoreCombatAfterRespawn
}