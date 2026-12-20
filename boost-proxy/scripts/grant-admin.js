'use strict'

const fs = require('fs')
const path = require('path')

const args = process.argv.slice(2)
const revoke = args.includes('--revoke')
const email = (args.find(a => a !== '--revoke') || '').trim().toLowerCase()

if (!email) {
  console.error('Usage: node scripts/grant-admin.js <email> [--revoke]')
  process.exit(1)
}

const p = path.join(__dirname, '..', 'data', 'accounts.json')
const data = JSON.parse(fs.readFileSync(p, 'utf8'))
let found = false

for (const acc of Object.values(data.accounts || {})) {
  if (String(acc.email || '').trim().toLowerCase() !== email) continue
  found = true
  if (revoke) {
    delete acc.role
    console.log(`Revoked admin from ${acc.username} <${acc.email}> (${acc.id})`)
  } else {
    acc.role = 'admin'
    if (!acc.subscription) {
      acc.subscription = {
        type: 'lifetime',
        serverId: null,
        status: 'active',
        expiresAt: null,
        source: 'admin',
        grantedAt: Date.now()
      }
    }
    console.log(`Granted admin to ${acc.username} <${acc.email}> (${acc.id})`)
  }
}

if (!found) {
  console.error(`No account found for ${email}`)
  process.exit(1)
}

fs.writeFileSync(p, JSON.stringify(data, null, 2))
console.log('accounts.json updated')