import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from '../packages/compiler';
import { Web } from '../packages/drivers/web';
import { openFixture } from '../packages/runtime/fixture';
import {
  builtins,
  VisionRegistry,
  VisionSession,
  MockVisionProvider,
  OpenAICompatibleProvider,
  captureFrame,
  checkFresh,
  Frame,
  VisionRequest,
  VisionTrace,
  VisionProvider,
} from '../packages/perception';
import { compatibleFixture, ResponseMode } from './vision-http';
import { Runner } from '../sdks/typescript/src';

let frame: Frame;
let other: Buffer;
let http: Awaited<ReturnType<typeof compatibleFixture>>;
const yamlUtf8 = readFileSync('examples/checkout.vision.yaml', 'utf8');
const config = { enabled: true, provider: 'mock' };
const req = (): VisionRequest => ({ frame, prompt: 'Locate preview', signal: AbortSignal.timeout(5000) });
const session = (p: VisionProvider) => new VisionSession(p, config, () => {});
before(async () => {
  const web = new Web();
  const service = await openFixture('vision-tests', '012345', 'none');
  try {
    await web.open(service, true);
    frame = captureFrame(await web.screenshot('buyer'), 'web', 'buyer');
    other = await web.screenshot('seller');
  } finally {
    await web.close();
    service.close();
  }
  http = await compatibleFixture();
});
after(async () => {
  await http?.close();
});

test('registry is isolated, rejects duplicate, unknown and incomplete providers', () => {
  const registry = new VisionRegistry();
  registry.register('mock', () => new MockVisionProvider());
  assert.equal(registry.create({ enabled: false }), undefined);
  assert.throws(() => registry.register('mock', () => new MockVisionProvider()), {
    code: 'VISION_DUPLICATE_PROVIDER',
  });
  assert.throws(() => registry.create({ ...config, provider: 'other' }), {
    code: 'VISION_UNKNOWN_PROVIDER',
  });
  const provider = new MockVisionProvider();
  Object.assign(provider, { capabilities: () => ['locate'] });
  assert.throws(() => new VisionRegistry().register('mock', () => provider).create(config), {
    code: 'VISION_CAPABILITY',
  });
});
test('operator can load a local provider, plan cannot specify a plugin path or secrets', () => {
  const registry = builtins({ SPECROAM_VISION_PLUGIN: resolve('examples/vision-plugin.cjs') });
  assert.equal(registry.create({ ...config, provider: 'sample' })!.name, 'sample');
  assert.throws(() => builtins({ SPECROAM_VISION_PLUGIN: 'relative.cjs' }), { code: 'VISION_PLUGIN_PATH' });
  assert.throws(
    () => compile({ yamlUtf8: yamlUtf8.replace('confidenceThreshold: 0.9', 'confidenceThreshold: 1.5') }),
    { code: 'SCHEMA' },
  );
  for (const field of ['apiKey: abc', 'file: other.cjs', 'baseURL: https://example.invalid']) {
    assert.throws(() => compile({ yamlUtf8: yamlUtf8 + '\n  ' + field + '\n' }), { code: 'SCHEMA' });
  }
});
test('endpoint safety blocks credentials in URLs, remote by default and cleartext over LAN', () => {
  const create = (baseURL: string, allowRemote = false) =>
    new OpenAICompatibleProvider({ baseURL, allowRemote, model: 'example' });
  assert.throws(() => create('http://remote.invalid/v1', true), { code: 'VISION_HTTPS_REQUIRED' });
  assert.throws(() => create('https://example.invalid/v1'), { code: 'VISION_REMOTE_DISABLED' });
  assert.throws(() => create('https://user:token@example.invalid/v1', true), { code: 'VISION_BASE_URL' });
  assert.throws(() => create('https://example.invalid/v1', true), { code: 'VISION_API_KEY' });
});
test('SDK preflight rejects missing model and unknown provider before any device allocation', async () => {
  await using r = await Runner.local();
  const m = await r.describe();
  assert.ok(m.capabilities.includes('vision:openai-compatible') && m.capabilities.includes('vision:mock'));
  for (const [name, code] of [
    ['unknown', 'VISION_UNKNOWN_PROVIDER'],
    ['openai-compatible', 'VISION_MODEL'],
  ]) {
    const result = await r.validate({ yamlUtf8: yamlUtf8.replace('provider: mock', 'provider: ' + name) });
    assert.equal(result.errors[0].code, code);
  }
});
test('mock reads screenshot pixels, supports scripted extraction and assertion', async () => {
  const p = session(new MockVisionProvider({ value: '012345', passed: false }));
  const result = await p.locate(req());
  assert.equal(result.frameId, frame.id);
  assert.equal((await p.extract(req(), String)).value, '012345');
  assert.equal((await p.assert(req())).passed, false);
  checkFresh(frame, Buffer.from(frame.png));
  assert.throws(() => checkFresh(frame, other), { code: 'VISION_STALE_FRAME' });
});
test('reject low confidence, invalid coordinates, wrong response frame and plugin exception', async () => {
  await assert.rejects(session(new MockVisionProvider({ confidence: 0.1 })).locate(req()), {
    code: 'VISION_LOW_CONFIDENCE',
  });
  await assert.rejects(
    session(new MockVisionProvider({ point: () => ({ x: Number.NaN, y: 1 }) })).locate(req()),
    { code: 'VISION_BOUNDS' },
  );
  const stale = new MockVisionProvider();
  stale.locate = async () => ({ x: 0.5, y: 0.5, frameId: 'prior', confidence: 1 });
  await assert.rejects(session(stale).locate(req()), { code: 'VISION_STALE_FRAME' });
  stale.locate = async () => {
    throw new Error('hidden plugin details');
  };
  await assert.rejects(session(stale).locate(req()), { code: 'VISION_PLUGIN_ERROR' });
});
test('deadline and explicit cancellation work even with a non-responsive plugin', async () => {
  const stuck = new MockVisionProvider();
  stuck.locate = async () => new Promise(() => {});
  const timed = new VisionSession(stuck, { ...config, timeoutMs: 50 }, () => {});
  await assert.rejects(timed.locate(req()), { code: 'VISION_TIMEOUT' });
  const controller = new AbortController();
  const result = timed.locate({ ...req(), signal: controller.signal });
  controller.abort(new Error('operator cancel'));
  await assert.rejects(result, /operator cancel/);
});
const adapter = () =>
  new OpenAICompatibleProvider({ baseURL: http.baseURL, model: http.model, apiKey: http.key });
test('compatible adapter sends PNG and bearer, parses typed JSON and records only safe metadata', async () => {
  const trace: VisionTrace[] = [];
  const p = new VisionSession(adapter(), { enabled: true, provider: 'openai-compatible' }, (t) =>
    trace.push(t),
  );
  http.control.mode = 'success';
  assert.equal((await p.locate(req())).frameId, frame.id);
  assert.equal((await p.extract(req(), String)).value, 'A7');
  assert.equal((await p.assert(req())).passed, true);
  http.control.mode = 'mismatch';
  assert.equal((await p.assert(req())).passed, false);
  assert.equal(trace.length, 4);
  assert.deepEqual(trace[0].usage, { input: 41, output: 8 });
  assert.ok(!JSON.stringify(trace).includes(http.key));
});
const failures: [ResponseMode, string][] = [
  ['unauthorized', 'VISION_HTTP_401'],
  ['low', 'VISION_LOW_CONFIDENCE'],
  ['out-of-range', 'VISION_BOUNDS'],
  ['broken', 'VISION_BAD_RESPONSE'],
  ['tool', 'VISION_BAD_RESPONSE'],
  ['redirect', 'VISION_NETWORK'],
  ['oversized', 'VISION_RESPONSE_LIMIT'],
  ['slow', 'VISION_TIMEOUT'],
];
for (const [mode, code] of failures) {
  test('compatible adapter fails closed on ' + mode, async () => {
    http.control.mode = mode;
    const p = new VisionSession(
      adapter(),
      { enabled: true, timeoutMs: mode === 'slow' ? 100 : 4000 },
      () => {},
    );
    await assert.rejects(p.locate(req()), { code, message: code });
  });
}
