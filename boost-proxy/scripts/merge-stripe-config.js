'use strict'

const fs = require('fs')
const path = require('path')

const configPath = path.join(__dirname, '..', 'config.json')
const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'))
if (!cfg.stripe) {
  cfg.stripe = {
    webhookSecret: '',
    defaultMonthlyServer: 'lifeboat',
    links: {
      monthly: { lifeboat: '' },
      lifetime: ''
    }
  }
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2))
  console.log('Added stripe block to config.json')
} else {
  console.log('stripe block already present')
}