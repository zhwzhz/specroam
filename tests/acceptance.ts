import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../packages/compiler';

const exec = promisify(execFile);
const root = process.env.SPECROAM_REPORTS || 'reports';
const digest = compile({ irJsonUtf8: readFileSync('examples/checkout.ir.json') }).planDigest;
async function check(sdk: string, injection: string, verdict: string) {
  const args =
    sdk === 'python'
      ? ['-X', 'utf8', 'scripts/python.py', 'examples/checkout.py']
      : ['dist/examples/checkout.js'];
  let stdout: string;
  try {
    ({ stdout } = await exec(sdk === 'python' ? 'python' : process.execPath, args, {
      env: { ...process.env, SPECROAM_INJECT: injection },
      windowsHide: true,
      timeout: 210000,
    }));
  } catch (error) {
    const e = error as { code: number; stdout: string };
    if (verdict !== 'FAIL' || e.code !== 1) throw error;
    stdout = e.stdout;
  }
  const summary = JSON.parse(stdout.trim().split('\n').at(-1)!);
  const dir = join(root, summary.runId);
  const report = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
  const events: {
    kind: string;
    code: string;
    payload: Record<string, any>;
    seq: string;
    operationId: string;
  }[] = report.events;
  const event = (kind: string) => events.find((e) => e.kind === kind)!;
  console.log(sdk, injection, summary.verdict, summary.code, summary.runId);
  assert.equal(summary.verdict, verdict);
  assert.equal(summary.planDigest, digest);
  assert.deepEqual(event('devices.ready').payload, { buyer: 'android', seller: 'web' });
  assert.equal(event('run.cleaning').payload.writes, 1);
  assert.equal(events.filter((e) => e.kind === 'write.intent').length, 1);
  assert.equal(
    events.some((e) => e.kind === 'write.reconciling'),
    injection === 'lost-ack',
  );
  assert.ok(events.every((e, i) => BigInt(e.seq) === BigInt(i + 1)));
  for (const img of ['preview.png', 'receipt.png', 'seller.png']) assert.ok(existsSync(join(dir, img)));
  const { expected, shop, ledger } = event('assert.observed').payload;
  assert.equal(ledger.operationId, event('write.intent').operationId);
  assert.deepEqual(ledger, { ...expected, operationId: ledger.operationId });
  assert.equal(events.filter((e) => e.kind === 'write.confirmed').length, 1);
  assert.ok(!events.some((e) => e.kind === 'cleanup.failed'));
  assert.match(expected.orderId, /^0\d{5}$/);
  assert.equal(ledger.orderId, expected.orderId);
  if (injection === 'wrong-order') {
    assert.equal(summary.code, 'ASSERT_MISMATCH');
    assert.notEqual(shop.orderId, expected.orderId);
    assert.equal(shop.minor, expected.minor);
  } else {
    assert.deepEqual(expected, shop);
    assert.equal(summary.code, 'OK');
  }
  return { sdk, injection, ...summary, orderId: expected.orderId, shopId: shop.orderId };
}
async function main() {
  assert.match(
    process.env.SPECROAM_SERIAL ?? '',
    /^emulator-\d+$/,
    'Set SPECROAM_SERIAL to a dedicated test emulator',
  );
  const runs = [];
  for (const [sdk, fault, verdict] of [
    ['typescript', 'none', 'PASS'],
    ['python', 'none', 'PASS'],
    ['typescript', 'wrong-order', 'FAIL'],
    ['python', 'lost-ack', 'PASS'],
  ])
    runs.push(await check(sdk, fault, verdict));
  writeFileSync(join(root, 'acceptance.json'), JSON.stringify(runs, null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
