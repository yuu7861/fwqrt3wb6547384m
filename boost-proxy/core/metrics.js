/**
 * Performance Metrics Tracker
 * Tracks connections, active players, uptime, and other statistics
 */

'use strict'

class Metrics {
  constructor() {
    this.startTime = Date.now()
    this.totalConnections = 0
    this.activePlayers = 0
    this.peakPlayers = 0
    this.totalPackets = 0
    this.totalCommands = 0
  }

  incrementConnections() {
    this.totalConnections++
  }

  incrementActivePlayers() {
    this.activePlayers++
    if (this.activePlayers > this.peakPlayers) {
      this.peakPlayers = this.activePlayers
    }
  }

  decrementActivePlayers() {
    if (this.activePlayers > 0) {
      this.activePlayers--
    }
  }

  incrementPackets() {
    this.totalPackets++
  }

  incrementCommands() {
    this.totalCommands++
  }

  getUptime() {
    return Math.floor((Date.now() - this.startTime) / 1000)
  }

  getStats() {
    return {
      uptime: this.getUptime(),
      totalConnections: this.totalConnections,
      activePlayers: this.activePlayers,
      peakPlayers: this.peakPlayers,
      totalPackets: this.totalPackets,
      totalCommands: this.totalCommands
    }
  }

  reset() {
    this.totalConnections = 0
    this.totalPackets = 0
    this.totalCommands = 0
  }
}

module.exports = { Metrics }
