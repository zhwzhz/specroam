#!/usr/bin/env node
'use strict';
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const entry = resolve(__dirname, '../dist/packages/cli/index.js');
if (!existsSync(entry)) {
  console.error('SpecRoam needs a local build. Run npm ci and npm run build in the SpecRoam checkout.');
  process.exitCode = 2;
} else {
  require(entry);
}
