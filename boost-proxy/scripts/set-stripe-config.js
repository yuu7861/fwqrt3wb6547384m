'use strict'

const fs = require('fs')
const path = require('path')

const configPath = process.argv[2] || path.join(__dirname, '..', 'config.json')
const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'))

cfg.stripe = {
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || process.argv[3] || cfg.stripe?.webhookSecret || '',
  defaultMonthlyServer: 'lifeboat',
  links: {
    monthly: {
      lifeboat: process.env.STRIPE_MONTHLY_LINK || process.argv[4] || cfg.stripe?.links?.monthly?.lifeboat || ''
    },
    lifetime: process.env.STRIPE_LIFETIME_LINK || process.argv[5] || cfg.stripe?.links?.lifetime || ''
  }
}

fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2))
console.log('stripe configured:', {
  monthly: cfg.stripe.links.monthly.lifeboat ? 'set' : 'missing',
  lifetime: cfg.stripe.links.lifetime ? 'set' : 'missing',
  webhook: cfg.stripe.webhookSecret ? 'set' : 'missing'
})