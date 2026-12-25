const fs = require('node:fs');
const target = 'dist/sdks/typescript';
fs.copyFileSync('contracts/runner.proto', target + '/src/runner.proto');
