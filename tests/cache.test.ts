import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { compile } from '../packages/compiler';
import { LocationCache, MockVisionProvider, Lookup } from '../packages/perception';
import { runCase } from '../packages/runtime/engine';

const source = readFileSync('examples/checkout.live.yaml', 'utf8')
  .replace('provider: openai-compatible', 'provider: mock')
  .replace('platform: android', 'platform: web');
const q: Lookup = { key: 'scope', width: 720, height: 1280, fingerprint: 'pixels' };
const point = { x: 0.25, y: 0.4, confidence: 0.93 };
function cacheFile() {
  return join(mkdtempSync(join(tmpdir(), 'specroam-vision-')), 'vision-cache.sqlite');
}
test('cache is persistent across connections and isolated by key', () => {
  const file = cacheFile();
  new LocationCache(file, 1000).put(q, point, 100);
  const cache = new LocationCache(file, 1000);
  assert.deepEqual(cache.read({ ...q, key: 'another' }, 0.9, 101), { hit: false });
  assert.deepEqual(cache.read(q, 0.9, 101), { hit: true, position: point });
  cache.evict(q);
  assert.deepEqual(cache.read(q, 0.9, 101), { hit: false });
});
test('TTL, clock reversal, viewport, pixels, stricter threshold and invalid data evict the old point', () => {
  const cache = new LocationCache(cacheFile(), 1000);
  for (const [lookup, threshold, now, reason] of [
    [q, 0.9, 1100, 'expired'],
    [q, 0.9, 99, 'expired'],
    [{ ...q, width: 721 }, 0.9, 101, 'viewport'],
    [{ ...q, fingerprint: 'new' }, 0.9, 101, 'pixels'],
    [q, 0.97, 101, 'confidence'],
  ] as const) {
    cache.put(q, point, 100);
    assert.deepEqual(cache.read(lookup, threshold, now), { hit: false, reason });
    assert.deepEqual(cache.read(q, 0.9, 101), { hit: false });
  }
  cache.put(q, { ...point, x: 2 }, 100);
  assert.deepEqual(cache.read(q, 0.9, 101), { hit: false, reason: 'invalid-entry' });
});
test('invalid fallback or cache policy is rejected at compile time', () => {
  for (const [a, b] of [
    ['fallback', 'unbounded'],
    ['86400000', '0'],
    ['grounding: qwen', 'grounding: nonsense'],
  ]) {
    assert.throws(() => compile({ yamlUtf8: source.replace(a, b) }), { code: 'SCHEMA' });
  }
});
async function checkout(
  dir: string,
  layout: string,
  yamlUtf8 = source,
  provider = new MockVisionProvider(),
) {
  const events: { kind: string; step?: string; data: any }[] = [];
  const old = process.env.SPECROAM_LAYOUT;
  process.env.SPECROAM_LAYOUT = layout;
  try {
    const result = await runCase(
      compile({ yamlUtf8 }),
      join(dir, randomUUID()),
      AbortSignal.timeout(30000),
      (kind, step, _, data) => events.push({ kind, step: step?.id, data }),
      'none',
      provider,
    );
    const all = (kind: string) => events.filter((e) => e.kind === kind);
    assert.ok(!events.some((e) => e.step === 'submit' && /^(vision|cache)\./.test(e.kind)));
    return { result, all, writes: all('run.cleaning')[0].data.writes };
  } finally {
    if (old === undefined) delete process.env.SPECROAM_LAYOUT;
    else process.env.SPECROAM_LAYOUT = old;
  }
}
test('a stale but in-bounds cached point causes one new locate before dispatch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'specroam-revalidate-'));
  const cold = await checkout(dir, 'renamed');
  assert.equal(cold.result.code, 'OK');
  assert.equal(cold.all('cache.stored').length, 1);
  const db = new DatabaseSync(join(dir, 'vision-cache.sqlite'));
  try {
    db.exec('UPDATE locations SET x=0.01, y=0.02');
  } finally {
    db.close();
  }
  const retry = await checkout(dir, 'renamed');
  assert.equal(retry.all('cache.invalidated')[0].data.reason, 'target');
  assert.equal(retry.all('vision.result').length, 1);
  assert.equal(retry.all('vision.clicked').length, 1);
  assert.equal(retry.writes, 1);
  assert.equal(retry.result.code, 'OK');
  const warm = await checkout(dir, 'renamed');
  assert.equal(warm.all('cache.hit').length, 1);
  assert.equal(warm.all('vision.result').length, 0);
  assert.equal(warm.result.code, 'OK');
  const changed = await checkout(dir, 'renamed', source.replace('qwen3-vl-2b-local', 'other-model'));
  assert.equal(changed.all('cache.hit').length, 0);
  assert.equal(changed.all('vision.result').length, 1);
});
test('disabled and duplicate controls never trigger model fallback or writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'specroam-protected-'));
  for (const [layout, code] of [
    ['disabled', 'CONTROL_UNAVAILABLE'],
    ['ambiguous', 'LOCATOR_AMBIGUOUS'],
  ]) {
    const row = await checkout(dir, layout);
    assert.equal(row.result.code, code);
    assert.equal(row.writes, 0);
    assert.equal(row.all('vision.result').length, 0);
  }
});
test('rejected model candidate is never stored or clicked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'specroam-denied-'));
  const row = await checkout(
    dir,
    'renamed',
    source,
    new MockVisionProvider({ point: () => ({ x: 0.01, y: 0.02 }) }),
  );
  assert.equal(row.result.code, 'VISION_TARGET_DENIED');
  assert.equal(row.writes, 0);
  assert.equal(row.all('vision.clicked').length, 0);
  assert.equal(row.all('cache.stored').length, 0);
});
test('cache opt-out still permits visual fallback', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'specroam-no-cache-'));
  const row = await checkout(dir, 'renamed', source.replace('    enabled: true', '    enabled: false'));
  assert.equal(row.result.code, 'OK');
  assert.equal(row.all('vision.result').length, 1);
  assert.equal(row.all('cache.stored').length, 0);
  assert.equal(row.all('cache.miss').length, 0);
});
