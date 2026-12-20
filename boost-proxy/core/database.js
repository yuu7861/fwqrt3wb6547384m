'use strict'

const sqlite3 = require('sqlite3').verbose()
const path = require('path')
const dbPath = path.resolve(__dirname, '../auth_system.db')
const db = new sqlite3.Database(dbPath)

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS pending_links (
      xuid TEXT PRIMARY KEY,
      username TEXT,
      identity_code TEXT UNIQUE,
      expires_at INTEGER
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS linked_accounts (
      xuid TEXT PRIMARY KEY,
      web_user_id TEXT,
      linked_at INTEGER
    )
  `)
})

module.exports = {
  isAccountLinked (xuid) {
    return new Promise((resolve, reject) => {
      db.get('SELECT 1 FROM linked_accounts WHERE xuid = ?', [xuid], (err, row) => {
        if (err) return reject(err)
        resolve(!!row)
      })
    })
  },

  createPendingLink (xuid, username, code) {
    return new Promise((resolve, reject) => {
      const expiresAt = Date.now() + 15 * 60 * 1000
      db.run(
        `INSERT INTO pending_links (xuid, username, identity_code, expires_at) 
         VALUES (?, ?, ?, ?) 
         ON CONFLICT(xuid) DO UPDATE SET identity_code = excluded.identity_code, expires_at = excluded.expires_at`,
        [xuid, username, code, expiresAt],
        (err) => {
          if (err) return reject(err)
          resolve()
        }
      )
    })
  },

  validateAndLink (code, webUserId) {
    return new Promise((resolve, reject) => {
      db.get('SELECT xuid, expires_at FROM pending_links WHERE identity_code = ?', [code], (err, row) => {
        if (err) return reject(err)
        if (!row) return resolve({ success: false, reason: 'Invalid code' })
        if (Date.now() > row.expires_at) {
          db.run('DELETE FROM pending_links WHERE identity_code = ?', [code])
          return resolve({ success: false, reason: 'Code expired' })
        }

        const xuid = row.xuid
        db.serialize(() => {
          db.run('INSERT INTO linked_accounts (xuid, web_user_id, linked_at) VALUES (?, ?, ?)', [xuid, webUserId, Date.now()], (err2) => {
            if (err2) return reject(err2)
            db.run('DELETE FROM pending_links WHERE xuid = ?', [xuid], (err3) => {
              if (err3) return reject(err3)
              resolve({ success: true, xuid })
            })
          })
        })
      })
    })
  },

  unlinkAccount (xuid) {
    return new Promise((resolve, reject) => {
      db.run('DELETE FROM linked_accounts WHERE xuid = ?', [xuid], (err) => {
        if (err) return reject(err)
        resolve(true)
      })
    })
  }
}