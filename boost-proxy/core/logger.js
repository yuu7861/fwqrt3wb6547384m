/**
 * Advanced Logging System
 * Provides colored console output and file logging
 */

'use strict'

const fs = require('fs')
const path = require('path')

class Logger {
  constructor(config) {
    this.config = config
    this.logDir = config.get('logging.logDirectory', './logs')
    this.ensureLogDirectory()
  }

  ensureLogDirectory() {
    if (!fs.existsSync(this.logDir)) {
      fs.mkdirSync(this.logDir, { recursive: true })
    }
  }

  getTimestamp() {
    const now = new Date()
    return now.toISOString().replace('T', ' ').substring(0, 19)
  }

  formatMessage(level, message) {
    return `[${this.getTimestamp()}] [${level}] ${message}`
  }

  writeToFile(filename, message) {
    if (!this.config.get('features.enableLogging')) return

    try {
      const filepath = path.join(this.logDir, filename)
      fs.appendFileSync(filepath, message + '\n')
    } catch (err) {
      console.error(`[Logger] Failed to write to ${filename}: ${err.message}`)
    }
  }

  info(message) {
    const formatted = this.formatMessage('INFO', message)
    console.log(`\x1b[36m[i]\x1b[0m ${message}`)
    this.writeToFile('info.log', formatted)
  }

  success(message) {
    const formatted = this.formatMessage('SUCCESS', message)
    console.log(`\x1b[32m[+]\x1b[0m ${message}`)
    this.writeToFile('info.log', formatted)
  }

  warn(message) {
    const formatted = this.formatMessage('WARN', message)
    console.log(`\x1b[33m[!]\x1b[0m ${message}`)
    this.writeToFile('warnings.log', formatted)
  }

  error(message) {
    const formatted = this.formatMessage('ERROR', message)
    console.log(`\x1b[31m[x]\x1b[0m ${message}`)
    this.writeToFile('errors.log', formatted)
  }

  debug(message) {
    const formatted = this.formatMessage('DEBUG', message)
    console.log(`\x1b[90m[DEBUG]\x1b[0m ${message}`)
    this.writeToFile('debug.log', formatted)
  }

  connection(playerName, ip) {
    if (!this.config.get('logging.logConnections')) return

    const formatted = this.formatMessage('CONNECTION', `${playerName} | ${ip}`)
    console.log(`\x1b[35m[>]\x1b[0m ${playerName} connecting from ${ip}`)
    this.writeToFile('connections.log', formatted)
  }

  command(playerName, command) {
    if (!this.config.get('logging.logCommands')) return

    const formatted = this.formatMessage('COMMAND', `${playerName}: ${command}`)
    console.log(`\x1b[35m[CMD]\x1b[0m ${playerName}: ${command}`)
    this.writeToFile('commands.log', formatted)
  }

  packet(direction, packetName, playerName) {
    if (!this.config.get('logging.logPackets')) return

    const formatted = this.formatMessage('PACKET', `${direction} ${packetName} | ${playerName}`)
    this.writeToFile('packets.log', formatted)
  }
}

module.exports = { Logger }
