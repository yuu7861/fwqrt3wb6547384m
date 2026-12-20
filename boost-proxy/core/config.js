/**
 * Configuration Manager
 * Handles loading, saving, and accessing configuration values
 */

'use strict'

const fs = require('fs')
const path = require('path')

class Config {
  constructor(configPath) {
    this.configPath = path.resolve(configPath)
    this.config = {}
    this.load()
  }

  load() {
    try {
      if (fs.existsSync(this.configPath)) {
        const data = fs.readFileSync(this.configPath, 'utf8')
        this.config = JSON.parse(data)
        console.log(`[Config] Loaded from ${this.configPath}`)
      } else {
        console.warn(`[Config] File not found: ${this.configPath}`)
        this.config = this.getDefaults()
        this.save()
      }
    } catch (err) {
      console.error(`[Config] Failed to load: ${err.message}`)
      this.config = this.getDefaults()
    }
  }

  save() {
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2))
      console.log(`[Config] Saved to ${this.configPath}`)
    } catch (err) {
      console.error(`[Config] Failed to save: ${err.message}`)
    }
  }

  get(key, defaultValue = null) {
    const keys = key.split('.')
    let value = this.config

    for (const k of keys) {
      if (value && typeof value === 'object' && k in value) {
        value = value[k]
      } else {
        return defaultValue
      }
    }

    return value
  }

  set(key, value) {
    const keys = key.split('.')
    let obj = this.config

    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i]
      if (!(k in obj) || typeof obj[k] !== 'object') {
        obj[k] = {}
      }
      obj = obj[k]
    }

    obj[keys[keys.length - 1]] = value
  }

  getDefaults() {
    return {
      proxy: {
        host: '0.0.0.0',
        port: 19132,
        motd: '§f§lBOOST §c§lV4',
        levelName: '§f§lBOOST §c§lV4'
      },
      destination: {
        host: 'play.lbsg.net',
        port: 19132,
        offline: false
      },
      security: {
        bannedIPs: [],
        connectionCooldown: 3000,
        maxConnectionsPerIP: 3
      },
      features: {
        enablePackInjection: true,
        enableModules: true,
        enableLogging: true,
        enableMetrics: true,
        autoSaveConfig: true
      },
      logging: {
        logConnections: true,
        logPackets: false,
        logCommands: true,
        logErrors: true,
        logDirectory: './logs'
      },
      modules: {
        defaultSpeed: 5,
        defaultCPS: 15,
        defaultRange: 6,
        maxSpeed: 10,
        maxCPS: 20,
        maxRange: 10
      }
    }
  }
}

module.exports = { Config }
