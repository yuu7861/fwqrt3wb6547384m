'use strict'

const fs = require('fs')
const path = require('path')

const SERIALIZER = path.join(__dirname, '..', 'node_modules', 'bedrock-protocol', 'src', 'transforms', 'serializer.js')

if (!fs.existsSync(SERIALIZER)) {
  console.warn('[Patch] serializer.js not found, skipping')
  process.exit(0)
}

let src = fs.readFileSync(SERIALIZER, 'utf8')

const addTypesPos = src.indexOf('compiler.addTypes(require')
const compilePos = src.indexOf('compiler.addTypesToCompile(protocol.types)')
if (addTypesPos !== -1 && compilePos !== -1 && addTypesPos < compilePos) {
  console.log('[Patch] serializer addTypes-first already present.')
  process.exit(0)
}

const OLD = `  const compiler = new ProtoDefCompiler()
  compiler.addTypesToCompile(protocol.types)
  compiler.addTypes(require('../datatypes/compiler-minecraft'))`

const NEW = `  const compiler = new ProtoDefCompiler() // meteor_addtypes_first
  compiler.addTypes(require('../datatypes/compiler-minecraft'))
  compiler.addTypesToCompile(protocol.types)`

if (!src.includes(OLD)) {
  console.warn('[Patch] serializer createProtocol block not found (layout changed), skipping')
  process.exit(0)
}

src = src.replace(OLD, NEW)
fs.writeFileSync(SERIALIZER, src)
console.log('[Patch] serializer.js patched: addTypes before addTypesToCompile (fixes nbt compile error).')