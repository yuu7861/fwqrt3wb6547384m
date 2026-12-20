'use strict'

/** Food identifiers from AUTOEAT/EatItems.kt (RoseClient). */

const IDENTIFIERS = new Set([
  'minecraft:apple',
  'minecraft:baked_potato',
  'minecraft:beef',
  'minecraft:beetroot',
  'minecraft:beetroot_soup',
  'minecraft:bread',
  'minecraft:carrot',
  'minecraft:chicken',
  'minecraft:chorus_fruit',
  'minecraft:cod',
  'minecraft:cooked_beef',
  'minecraft:cooked_chicken',
  'minecraft:cooked_cod',
  'minecraft:cooked_mutton',
  'minecraft:cooked_porkchop',
  'minecraft:cooked_rabbit',
  'minecraft:cooked_salmon',
  'minecraft:cookie',
  'minecraft:dried_kelp',
  'minecraft:enchanted_golden_apple',
  'minecraft:glow_berries',
  'minecraft:golden_apple',
  'minecraft:golden_carrot',
  'minecraft:honey_bottle',
  'minecraft:melon',
  'minecraft:melon_slice',
  'minecraft:mushroom_stew',
  'minecraft:mutton',
  'minecraft:poisonous_potato',
  'minecraft:porkchop',
  'minecraft:potato',
  'minecraft:pufferfish',
  'minecraft:pumpkin_pie',
  'minecraft:rabbit',
  'minecraft:rabbit_stew',
  'minecraft:rotten_flesh',
  'minecraft:salmon',
  'minecraft:spider_eye',
  'minecraft:steak',
  'minecraft:suspicious_stew',
  'minecraft:sweet_berry',
  'minecraft:sweet_berries',
  'minecraft:tropical_fish',
  'minecraft:apple_enchanted',
  'minecraft:appleenchanted',
  'minecraft:clownfish',
  'minecraft:cooked_fish',
  'minecraft:cookedfish',
  'minecraft:fish',
  'minecraft:golden_apple_enchanted',
  'minecraft:goldenapple',
  'minecraft:golden_apple:0',
  'minecraft:golden_apple:1',
  'minecraft:grilled_pork',
  'minecraft:cooked_pork',
  'minecraft:mushroom_soup',
  'minecraft:raw_beef',
  'minecraft:raw_chicken',
  'minecraft:raw_cod',
  'minecraft:raw_fish',
  'minecraft:raw_mutton',
  'minecraft:raw_porkchop',
  'minecraft:raw_rabbit',
  'minecraft:raw_salmon'
])

const ENCHANTED_APPLE = new Set([
  'minecraft:apple_enchanted',
  'minecraft:appleenchanted',
  'minecraft:enchanted_golden_apple',
  'minecraft:golden_apple:1',
  'minecraft:golden_apple_enchanted'
])

const FAST_FOOD = new Set([
  'minecraft:dried_kelp'
])

const ALWAYS_EDIBLE = new Set([
  'minecraft:apple_enchanted',
  'minecraft:appleenchanted',
  'minecraft:chorus_fruit',
  'minecraft:enchanted_golden_apple',
  'minecraft:golden_apple',
  'minecraft:golden_apple:0',
  'minecraft:golden_apple:1',
  'minecraft:golden_apple_enchanted',
  'minecraft:goldenapple'
])

function norm (id) {
  if (!id) return ''
  let s = String(id).toLowerCase()
  if (!s.includes(':')) s = `minecraft:${s}`
  return s
}

function canEat (identifier) {
  return IDENTIFIERS.has(norm(identifier))
}

function canEatWhenFull (identifier) {
  return ALWAYS_EDIBLE.has(norm(identifier))
}

function isEnchantedApple (identifier) {
  return ENCHANTED_APPLE.has(norm(identifier))
}

function isFastFood (identifier) {
  return FAST_FOOD.has(norm(identifier))
}

module.exports = {
  canEat,
  canEatWhenFull,
  isEnchantedApple,
  isFastFood,
  norm
}