'use strict'

function nearPos (a, b, tol = 3) {
  if (!a || !b) return false
  return Math.abs(a.x - b.x) < tol &&
    Math.abs(a.y - b.y) < tol &&
    Math.abs(a.z - b.z) < tol
}

function isAllowedPositionSync (player, pos) {
  if (!player._automineEnabled || !player._amPhase || player._amPhase === 'idle') {
    return false
  }
  const expected = player._amMineAnchor || player._amTarget || player._amPickupTarget || player._amPos
  return nearPos(pos, expected, 3)
}

module.exports = { nearPos, isAllowedPositionSync }