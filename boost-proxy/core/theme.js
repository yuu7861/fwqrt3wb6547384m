/**
 * Theme System
 * ─────────────────────────────────────────────────────────────────────────
 * Central styling for the ENTIRE proxy. Every module pulls its colors,
 * brand name, command prefix and message format from here, which is itself
 * driven by the "theme" block in config.json.
 */

'use strict'

let cfg = null

const DEFAULTS = {
  brand: 'Boost',
  primary: '§9',
  secondary: '§b',
  accent: '§7',
  highlight: '§f',
  enabledColor: '§a',
  disabledColor: '§c',
  bold: '',
  commands: { prefix: '?' },
  messages: { enabledSuffix: '&aenabled', disabledSuffix: '§cdisabled' }
}

function init(config) {
  cfg = config
}

function t(key, fallback) {
  if (!cfg) return fallback
  const v = cfg.get('theme.' + key)
  return v === null || v === undefined ? fallback : v
}

const theme = {
  init,

  get brand() { return t('brand', DEFAULTS.brand) },
  get primary() { return t('primary', DEFAULTS.primary) },
  get secondary() { return t('secondary', DEFAULTS.secondary) },
  get accent() { return t('accent', DEFAULTS.accent) },
  get highlight() { return t('highlight', DEFAULTS.highlight) },
  get enabledColor() { return t('enabledColor', DEFAULTS.enabledColor) },
  get disabledColor() { return t('disabledColor', DEFAULTS.disabledColor) },
  get bold() { return t('bold', DEFAULTS.bold) },
  get prefix() { return t('commands.prefix', DEFAULTS.commands.prefix) },

  get label() { return this.primary + this.bold + this.brand },

  heading(text) {
    return `${this.primary}${this.bold}═══ ${this.brand} ${text} ═══`
  },

  toggle(moduleName, enabled, extra) {
    const suffix = enabled
      ? t('messages.enabledSuffix', DEFAULTS.messages.enabledSuffix)
      : t('messages.disabledSuffix', DEFAULTS.messages.disabledSuffix)
    let line = `${this.primary}${this.bold}${moduleName}${this.accent} -> ${suffix}`
    if (extra) line += ` ${this.accent}${extra}`
    return line
  },

  line(moduleName, body) {
    return `${this.primary}${this.bold}${moduleName} ${this.accent}${body}`
  },

  status(enabled) {
    return enabled
      ? `${this.enabledColor}${this.bold}ON`
      : `${this.disabledColor}${this.bold}OFF`
  },

  error(text) {
    return `${this.disabledColor}${text}`
  },

  format(str, vars = {}) {
    if (typeof str !== 'string') return str
    return str
      .replace(/\{player\}/g, vars.player ?? 'Player')
      .replace(/\{prefix\}/g, this.prefix)
      .replace(/\{brand\}/g, this.brand)
      .replace(/\{count\}/g, vars.count ?? 0)
  }
}

module.exports = theme
