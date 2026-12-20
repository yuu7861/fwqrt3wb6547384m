'use strict'

const fs = require('fs')
const path = require('path')

const modulesDir = __dirname
const loadedModules = []

const DISABLED_MODULES = [
  'crashlogger.js',
  'errorlogger.js',
  'cameratp.js',
  'moblogger.js',
  'eatandbreaklog.js',
  'itemlogger.js',
  'animatepacket.js',
  'itemuser.js',
  'antidesync.js',
  'desync.js',
  'eatcommand.js',
  'boostaura.js',
  'lbreach.js',
  'formblocker.js',
  'lbreach2.js',
  'headbreaker.js',
  //'oreminer.js',
  //'infitereach.js',
  //'lbreach2.js',
  'blocktp.js',
  'godmode.js',
  'cheststealer.js',
  'crafter.js',
  'smscan.js',
  //'oreminer.js',
 // 'automine.js',
  'infinitereach',
  'triggerbot.js',
  'antihit.js',
  'attacklogger.js',
  'hotbarslotguard.js',
  'disabler.js',
  'timer.js',
  'testform.js',
 // 'autoeat.js',
  'AutoEat.js'
  //'ore-tracker.js',
 // 'oretracker.js'
  //'automine.js'
]

function loadModules (relay, config, logger) {
  const filesToLoad = []

  const baseFiles = fs.readdirSync(modulesDir)
  for (const f of baseFiles) {
    if (f.endsWith('.js') && f !== 'loader.js' && !DISABLED_MODULES.includes(f)) {
      filesToLoad.push(path.join(modulesDir, f))
    }
  }

  const automineDir = path.join(modulesDir, 'automine')
  if (fs.existsSync(automineDir)) {
    const automineFiles = fs.readdirSync(automineDir)
    for (const f of automineFiles) {
      if (f.endsWith('.js') && !DISABLED_MODULES.includes(f)) {
        filesToLoad.push(path.join(automineDir, f))
      }
    }
  }

  for (const filePath of filesToLoad) {
    const fileName = path.basename(filePath)
    try {
      const module = require(filePath)

      if (!module.name) {
        logger.warn(`Skipping ${fileName} — no 'name' export`)
        continue
      }

      loadedModules.push(module)
      logger.info(`Module loaded: ${module.name}`)

      if (typeof module.onEnable === 'function') {
        module.onEnable(relay, config, logger)
      }
    } catch (err) {
      logger.error(`Failed to load module ${fileName}: ${err.message}`)
    }
  }

  logger.success(`${loadedModules.length} module(s) loaded`)
}

function loadModules2620(relay, config, logger) {
  const filesToLoad = []

  // folder: ./1.26.20
  const modulesRoot = path.join(__dirname, '1.26.20')

  const baseFiles = fs.readdirSync(modulesRoot)
  for (const f of baseFiles) {
    const fullPath = path.join(modulesRoot, f)

    // if it's a folder, scan it (like automine or others)
    if (fs.lstatSync(fullPath).isDirectory()) {
      const subFiles = fs.readdirSync(fullPath)
      for (const sf of subFiles) {
        if (sf.endsWith('.js') && !DISABLED_MODULES.includes(sf)) {
          filesToLoad.push(path.join(fullPath, sf))
        }
      }
    }

    // if it's a js file in root
    if (f.endsWith('.js') && !DISABLED_MODULES.includes(f)) {
      filesToLoad.push(fullPath)
    }
  }

  for (const filePath of filesToLoad) {
    const fileName = path.basename(filePath)

    try {
      const module = require(filePath)

      if (!module.name) {
        logger.warn(`Skipping ${fileName} — no 'name' export`)
        continue
      }

      loadedModules.push(module)
      logger.info(`Module loaded: ${module.name}`)

      if (typeof module.onEnable === 'function') {
        module.onEnable(relay, config, logger)
      }
    } catch (err) {
      logger.error(`Failed to load module ${fileName}: ${err.message}`)
    }
  }

  logger.success(`${loadedModules.length} module(s) loaded (1.26.20)`)
}

function runOnPlayer (player, relay, config, logger) {
  const modules = [...loadedModules]
  const disablerIdx = modules.findIndex(m => m.name === 'Disabler')
  const ordered = disablerIdx >= 0
    ? [...modules.slice(0, disablerIdx), ...modules.slice(disablerIdx + 1), modules[disablerIdx]]
    : modules

  for (const module of ordered) {
    if (typeof module.onPlayer === 'function') {
      try {
        module.onPlayer(player, relay, config, logger)
      } catch (err) {
        logger.error(`Error in ${module.name}.onPlayer: ${err.message}`)
      }
    }
  }
}

function getLoadedModules () {
  return loadedModules
}

module.exports = { loadModules, loadModules2620, runOnPlayer, getLoadedModules }