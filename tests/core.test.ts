import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { compile } from '../packages/compiler';
import { compare } from '../packages/runtime/engine';
import { product } from '../packages/runtime/fixture';
import { acquireEmulator } from '../packages/drivers/lease';
import { Runner } from '../sdks/typescript/src';

const yamlUtf8 = readFileSync('examples/checkout.yaml', 'utf8');
const irJsonUtf8 = readFileSync('examples/checkout.ir.json');
const web = { yamlUtf8: yamlUtf8.replace('platform: android', 'platform: web') };
const digest = '28c05a21828dc1479c2f81e6c41e65de78e4c1a755b0d04364cb8db7f318ae45';
process.env.SPECROAM_INJECT = 'none';
delete process.env.SPECROAM_SERIAL;

test('the design YAML and IR are identical after normalization', () => {
  const sample = compile({ yamlUtf8 });
  assert.equal(sample.planDigest, digest);
  assert.deepEqual(sample.normalizedIrJson, compile({ irJsonUtf8 }).normalizedIrJson);
  assert.deepEqual(
    sample.levels.map((group) => group.map((s) => s.id)),
    [['locate'], ['submit'], ['shop', 'ledger'], ['compare']],
  );
  assert.notEqual(compile(web).planDigest, digest);
});

for (const [code, a, b] of [
  ['BAD_YAML', 'version:', 'version: "1.0"\nversion:'],
  ['SCHEMA', '"29900"', '29900'],
  ['DUPLICATE_STEP', 'id: shop', 'id: submit'],
  ['MISSING_STEP', 'after: [locate]', 'after: [oops]'],
  ['CYCLE', 'after: []', 'after: [compare]'],
  ['NO_PREVIEW', 'after: [locate]', 'after: []'],
  ['NO_PROOF', 'verifiesBy: [compare]', 'verifiesBy: []'],
  ['ROLE_MISMATCH', 'actor: seller', 'actor: buyer'],
  ['READ_SET', 'reads: [inputs.sku]', 'reads: []'],
  ['MISSING_DEPENDENCY', 'after: [shop, ledger]', 'after: [ledger]'],
  ['EFFECT', 'op: order.submit', 'op: order.submit\n    effect: read'],
  ['PROFILE_MISMATCH', 'buyer_demo', 'shop_demo'],
  ['UNKNOWN_OP', 'api.order', 'api.other'],
]) {
  test('reject ' + code + ' before reserving devices', () => {
    assert.throws(() => compile({ yamlUtf8: yamlUtf8.replace(a, b) }), { code });
  });
}

test('the oracle requires exact strings and operation ownership', () => {
  const expected = { ...product, orderId: '012345' };
  const row = { ...expected, operationId: 'op' };
  compare(expected, 'op', expected, row);
  for (const [key, v] of Object.entries({
    ...product,
    sku: 'A8',
    tenant: 'other',
    minor: '29901',
    currency: 'USD',
    orderId: '12345',
  })) {
    assert.throws(() => compare(expected, 'op', { ...expected, [key]: v }, row), {
      code: 'ASSERT_MISMATCH',
    });
  }
  assert.throws(() => compare(expected, 'unrelated', expected, row), { code: 'ASSERT_MISMATCH' });
});

test('an exclusive local lease can be reacquired after release', async () => {
  const release = await acquireEmulator('emulator-5678');
  try {
    await assert.rejects(acquireEmulator('emulator-5678'), { code: 'DEVICE_BUSY' });
  } finally {
    await release();
  }
  await (
    await acquireEmulator('emulator-5678')
  )();
});

test('gRPC idempotency, event resume, cursor checks and persistent results', async () => {
  const requestId = randomUUID();
  const options = { requestId };
  const runId = await (async () => {
    await using r = await Runner.local();
    assert.ok((await r.describe()).capabilities.includes('android'));
    assert.equal((await r.validate({ yamlUtf8 })).planDigest, digest);
    const h = await r.submit(web, options);
    assert.equal((await r.submit(web, options)).runId, h.runId);
    await assert.rejects(r.submit(web, { requestId, deadlineMs: 60000 }), /REQUEST_CONFLICT/);
    const seq: string[] = [];
    for await (const e of h.watch()) {
      seq.push(e.seq);
      if (e.seq === '3') break;
    }
    for await (const e of h.watch('3')) seq.push(e.seq);
    const result = await h.expectPassed();
    assert.deepEqual(
      seq,
      Array.from({ length: Number(result.lastSeq) }, (_, i) => String(i + 1)),
    );
    await assert.rejects(async () => {
      await h.watch('9999').next();
    }, /BAD_CURSOR/);
    return h.runId;
  })();
  await using r = await Runner.local();
  assert.equal((await r.submit(web, options)).runId, runId);
  assert.equal((await r.get(runId)).verdict, 'PASS');
});

test('cancel before submit leaves no write intent', async () => {
  await using r = await Runner.local();
  const h = await r.submit(web);
  await h.cancel();
  const events: string[] = [];
  for await (const e of h.watch()) events.push(e.kind);
  assert.equal((await h.get()).verdict, 'CANCELLED');
  assert.ok(!events.includes('write.intent'));
});

test('missing emulator never selects a phone or silently uses a Web buyer', async () => {
  await using r = await Runner.local();
  const result = await (await r.submit({ yamlUtf8 })).wait();
  assert.equal(result.verdict, 'ERROR');
  assert.equal(result.code, 'EMULATOR_REQUIRED');
});

test('an unprovable write is inconclusive and never retried', async () => {
  process.env.SPECROAM_INJECT = 'unverifiable';
  try {
    await using r = await Runner.local();
    const h = await r.submit(web);
    let writes = -1;
    for await (const e of h.watch())
      if (e.kind === 'run.cleaning') {
        writes = JSON.parse(e.redactedPayloadJson.toString()).writes;
      }
    const result = await h.get();
    assert.equal(result.verdict, 'INCONCLUSIVE');
    assert.equal(result.code, 'OUTCOME_UNKNOWN');
    assert.equal(writes, 1);
  } finally {
    process.env.SPECROAM_INJECT = 'none';
  }
});

test('concurrent clients share one request, one run and one write', async () => {
  await using a = await Runner.local();
  await using b = await Runner.local();
  const options = { requestId: randomUUID() };
  const [first, second] = await Promise.all([a.submit(web, options), b.submit(web, options)]);
  assert.equal(first.runId, second.runId);
  const results = await Promise.all([first.expectPassed(), second.expectPassed()]);
  assert.deepEqual(results[0], results[1]);
  let intents = 0;
  for await (const e of first.watch()) if (e.kind === 'write.intent') intents++;
  assert.equal(intents, 1);
});
