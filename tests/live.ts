import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';
import { compile } from '../packages/compiler';

const exec = promisify(execFile);
type Platform = 'web' | 'android';
type Scenario = 'primary' | 'cold' | 'warm' | 'moved' | 'seller';
interface Ev {
  unixMs: string;
  kind: string;
  code: string;
  stepId: string;
  actorId: string;
  operationId: string;
  payload: Record<string, any>;
}
const input = 'examples/checkout.live.yaml';
const root = resolve(process.env.SPECROAM_REPORTS || 'reports', 'live');
const batch = randomUUID();
const dir = join(root, batch);
const model = 'qwen3-vl-2b-local';
const layouts = {
  primary: 'normal',
  cold: 'renamed',
  warm: 'renamed',
  moved: 'moved',
  seller: 'seller-renamed',
};

async function run(platform: Platform, scenario: Scenario) {
  const py = (platform === 'web') === (scenario === 'cold' || scenario === 'moved');
  const args = py
    ? ['-X', 'utf8', 'scripts/python.py', 'examples/checkout.py', input]
    : ['dist/examples/checkout.js', input];
  if (platform === 'web') args.push('--web');
  const env = {
    ...process.env,
    SPECROAM_INJECT: 'none',
    SPECROAM_ROOT: process.cwd(),
    SPECROAM_REPORTS: dir,
    SPECROAM_LAYOUT: layouts[scenario],
    SPECROAM_ALLOW_REMOTE_VISION: '0',
    SPECROAM_VISION_PLUGIN: '',
  };
  let stdout: string;
  try {
    ({ stdout } = await exec(py ? 'python' : process.execPath, args, {
      env,
      windowsHide: true,
      timeout: 170000,
    }));
  } catch (error) {
    const e = error as { stdout: string; stderr: string };
    console.error('Run failed', platform, scenario, e.stdout?.slice(-850), e.stderr?.slice(-300));
    throw error;
  }
  const summary = JSON.parse(stdout.trim().split('\n').at(-1)!);
  const report = JSON.parse(readFileSync(join(dir, summary.runId, 'result.json'), 'utf8'));
  const events: Ev[] = report.events;
  const all = (kind: string) => events.filter((e) => e.kind === kind);
  const one = (kind: string) => {
    const a = all(kind);
    assert.equal(a.length, 1, kind);
    return a[0];
  };
  const calls = all('vision.result');
  const trace = calls[0]?.payload;
  const expectedCalls = ['cold', 'moved', 'seller'].includes(scenario) ? 1 : 0;
  const role = scenario === 'seller' ? 'seller' : 'buyer';
  const candidate = all('vision.candidate')[0]?.payload;
  const click = all('vision.clicked')[0]?.payload;
  const frame = all('vision.frame')[0]?.payload;
  const yamlUtf8 = readFileSync(input, 'utf8').replace('platform: android', 'platform: ' + platform);
  assert.equal(compile({ yamlUtf8 }).planDigest, summary.planDigest);
  assert.equal(summary.verdict, 'PASS');
  assert.equal(one('run.accepted').payload.mode, 'HYBRID');
  assert.deepEqual(one('devices.ready').payload, { buyer: platform, seller: 'web' });
  assert.equal(one('run.cleaning').payload.writes, 1);
  const { expected, shop, ledger } = one('assert.observed').payload;
  assert.deepEqual(shop, expected);
  assert.deepEqual(ledger, { ...expected, operationId: one('write.intent').operationId });
  assert.ok(!events.some((e) => e.stepId === 'submit' && /^(vision|cache)\./.test(e.kind)));
  assert.equal(calls.length, expectedCalls);
  assert.equal(all('cache.stored').length, expectedCalls);
  assert.equal(all('cache.hit').length, scenario === 'warm' ? 1 : 0);
  assert.equal(all('cache.invalidated').length, scenario === 'moved' ? 1 : 0);
  if (scenario === 'moved') assert.equal(one('cache.invalidated').payload.reason, 'pixels');
  assert.equal(all('locator.hit').length, scenario === 'primary' ? 2 : 1);
  if (scenario === 'primary') {
    assert.ok(!events.some((e) => /^(vision|cache)\./.test(e.kind)));
  } else {
    assert.equal(one('locator.miss').actorId, role);
    assert.equal(one('vision.verified').payload.frameId, frame.frameId);
    assert.equal(one('vision.clicked').actorId, role);
    assert.equal(candidate.source, scenario === 'warm' ? 'cache' : 'provider');
    assert.equal(candidate.frameId, frame.frameId);
    assert.equal(click.x, Math.floor(candidate.x * frame.width));
    assert.equal(click.y, Math.floor(candidate.y * frame.height));
  }
  if (expectedCalls) {
    assert.equal(trace.provider, 'openai-compatible');
    assert.equal(trace.model, model);
    assert.equal(trace.operation, 'locate');
    assert.equal(trace.frameId, frame.frameId);
    assert.ok(trace.usage.input > 100 && trace.usage.output > 0);
  }
  const row = {
    platform,
    scenario,
    layout: layouts[scenario],
    sdk: py ? 'Python' : 'TypeScript',
    runId: summary.runId,
    role,
    calls: calls.length,
    modelMs: trace?.durationMs ?? 0,
    usage: trace?.usage,
    orderId: expected.orderId,
    cacheKey: all('cache.hit')[0]?.payload.key ?? all('cache.stored')[0]?.payload.key,
    source: candidate?.source ?? 'primary',
    confidence: candidate?.confidence,
    x: click?.x,
    y: click?.y,
    frame,
    elapsedMs: Number(events.at(-1)!.unixMs) - Number(events[0].unixMs),
  };
  console.log(platform, scenario, row.sdk, row.source, row.modelMs + 'ms', row.orderId, summary.runId);
  return row;
}
async function main() {
  const url = process.env.VISION_BASE_URL ?? '';
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  const response = await fetch(url + '/models', {
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + process.env.VISION_API_KEY },
  });
  const models = (await response.json()) as { data: { id: string }[] };
  assert.ok(
    models.data.some((m) => m.id === model),
    'Local Qwen model is not loaded',
  );
  const webOnly = process.argv.includes('--web');
  if (!webOnly) assert.match(process.env.SPECROAM_SERIAL ?? '', /^emulator-\d+$/);
  mkdirSync(dir, { recursive: true });
  const rows = [];
  for (const platform of (webOnly ? ['web'] : ['android', 'web']) as Platform[]) {
    const primary = await run(platform, 'primary');
    const cold = await run(platform, 'cold');
    const warm = await run(platform, 'warm');
    const moved = await run(platform, 'moved');
    assert.ok(cold.cacheKey && warm.cacheKey === cold.cacheKey && moved.cacheKey === cold.cacheKey);
    assert.equal(cold.x, warm.x);
    assert.equal(cold.y, warm.y);
    assert.ok(Math.abs(cold.y - moved.y) > 50, 'The button must actually move');
    rows.push(primary, cold, warm, moved);
  }
  rows.push(await run('web', 'seller'));
  const evidence = { batch, model, revision: process.env.SPECROAM_VISION_REVISION, rows };
  writeFileSync(join(root, webOnly ? 'web.json' : 'acceptance.json'), JSON.stringify(evidence, null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
