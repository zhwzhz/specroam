import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const entry = resolve(pkg.bin.specroam);
function invoke(cwd: string, ...args: string[]) {
  return execFileSync(process.execPath, [entry, ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 45000,
    env: { ...process.env, SPECROAM_ROOT: '', SPECROAM_REPORTS: 'evidence', SPECROAM_INJECT: 'none' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
test('SpecRoam CLI advertises its public name and version', () => {
  assert.equal(pkg.name, 'specroam');
  assert.equal(invoke('.', '--version'), 'SpecRoam ' + pkg.version);
  assert.match(invoke('.', '--help'), /Usage: specroam/);
});
test('CLI outside the checkout resolves input, output and the report directory relative to the caller', () => {
  mkdirSync('reports', { recursive: true });
  const dir = mkdtempSync(resolve('reports', 'cli-'));
  invoke(
    dir,
    'generate',
    'fill #query with "earbuds",click #search,assert #result contains "earbuds"',
    '--out',
    'case.yaml',
  );
  const checked = JSON.parse(invoke(dir, 'validate', 'case.yaml'));
  const result = JSON.parse(invoke(dir, 'run', 'case.yaml'));
  assert.equal(result.verdict, 'PASS');
  assert.equal(result.planDigest, checked.planDigest);
  const saved = JSON.parse(readFileSync(resolve(dir, 'evidence', result.runId, 'result.json'), 'utf8'));
  assert.equal(saved.run.runId, result.runId);
  assert.equal(JSON.parse(invoke(dir, 'get', result.runId)).verdict, 'PASS');
});
