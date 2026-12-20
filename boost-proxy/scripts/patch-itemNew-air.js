'use strict'

// ItemNew air short-circuit is applied in patch-protocol1.26.30.js (patchItemNewAir).
// Keep this script so postinstall call order stays stable.
require('./patch-protocol1.26.30')