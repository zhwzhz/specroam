const fs = require('node:fs');
const target = 'dist/sdks/typescript';
fs.copyFileSync('contracts/runner.proto', target + '/src/runner.proto');
fs.copyFileSync('LICENSE', target + '/LICENSE');
fs.copyFileSync('sdks/typescript/README.md', target + '/README.md');
const root = require('../package.json');
fs.writeFileSync(
  target + '/package.json',
  JSON.stringify(
    {
      name: '@specroam/sdk',
      description: 'TypeScript SDK for the SpecRoam Web and Android test runner',
      version: root.version,
      license: root.license,
      main: 'src/index.js',
      types: 'src/index.d.ts',
      engines: root.engines,
      dependencies: Object.fromEntries(
        Object.entries(root.dependencies).filter(([k]) => k.startsWith('@grpc/')),
      ),
    },
    null,
    2,
  ),
);
