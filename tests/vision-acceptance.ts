import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { compile } from '../packages/compiler';
import { captureFrame } from '../packages/perception';
import { compatibleFixture } from './vision-http';

const exec = promisify(execFile);
const root = resolve(process.env.SPECROAM_REPORTS || 'reports', 'vision');
const template = readFileSync('examples/checkout.vision.yaml', 'utf8');
type Platform = 'android' | 'web';
type SDK = 'python' | 'typescript';
interface Event {
  kind: string;
  stepId: string;
  code: string;
  operationId: string;
  actorId: string;
  payload: Record<string, any>;
}

async function main() {
  const webOnly = process.argv.includes('--web');
  if (!webOnly)
    assert.match(process.env.SPECROAM_SERIAL ?? '', /^emulator-\d+$/, 'Dedicated Android emulator required');
  mkdirSync(root, { recursive: true });
  const fixture = await compatibleFixture();
  async function check(platform: Platform, sdk: SDK, provider: 'mock' | 'openai-compatible', deny = false) {
    const http = provider === 'openai-compatible';
    const yamlUtf8 = template
      .replace('platform: android', 'platform: ' + platform)
      .replace('provider: mock', 'provider: ' + provider + (http ? '\n  model: ' + fixture.model : ''));
    const path = join(root, platform + '-' + provider + '.yaml');
    writeFileSync(path, yamlUtf8);
    fixture.calls.length = 0;
    fixture.control.mode = deny ? 'off-target' : 'success';
    const args =
      sdk === 'python'
        ? ['-X', 'utf8', 'scripts/python.py', 'examples/checkout.py', path]
        : ['dist/examples/checkout.js', path];
    const env = {
      ...process.env,
      SPECROAM_REPORTS: root,
      SPECROAM_ROOT: process.cwd(),
      SPECROAM_INJECT: 'none',
      SPECROAM_VISION_PLUGIN: '',
      VISION_API_KEY: fixture.key,
      VISION_BASE_URL: fixture.baseURL,
      SPECROAM_ALLOW_REMOTE_VISION: '0',
    };
    let stdout = '',
      exit = 0;
    try {
      ({ stdout } = await exec(sdk === 'python' ? 'python' : process.execPath, args, {
        windowsHide: true,
        env,
        timeout: 195000,
      }));
    } catch (error) {
      const e = error as { stdout: string; code: number };
      if (!e.stdout?.includes('"runId"')) throw error;
      stdout = e.stdout;
      exit = e.code;
    }
    const summary = JSON.parse(stdout.trim().split('\n').at(-1)!);
    const dir = join(root, summary.runId);
    const raw = readFileSync(join(dir, 'result.json'), 'utf8');
    assert.ok(!raw.includes(fixture.key) && !raw.includes('data:image/png;base64,'));
    const events: Event[] = JSON.parse(raw).events;
    const all = (kind: string) => events.filter((e) => e.kind === kind);
    const last = (kind: string) => all(kind).at(-1)!.payload;
    console.log(platform, sdk, provider, deny ? 'off-target' : 'checkout', summary.code, summary.runId);
    assert.equal(summary.code, deny ? 'VISION_TARGET_DENIED' : 'OK', JSON.stringify(all('run.problem')));
    assert.equal(exit, deny ? 2 : 0);
    assert.equal(summary.verdict, deny ? 'ERROR' : 'PASS');
    assert.equal(last('run.accepted').mode, 'HYBRID');
    assert.equal(summary.planDigest, compile({ yamlUtf8 }).planDigest);
    assert.deepEqual(last('devices.ready'), { buyer: platform, seller: 'web' });
    const results = all('vision.result').map((e) => e.payload);
    assert.deepEqual(
      results.map((r) => r.operation),
      deny ? ['extract', 'assert', 'locate'] : ['extract', 'assert', 'locate', 'locate'],
    );
    assert.ok(results.every((r) => r.provider === provider && r.code === 'OK' && r.confidence >= 0.9));
    assert.ok(events.every((e) => !(e.kind.startsWith('vision.') && e.stepId === 'submit')));
    assert.equal(fixture.calls.length, http ? results.length : 0);
    for (const [i, r] of results.entries()) {
      const png = readFileSync(join(dir, 'vision-' + r.role + '.png'));
      const frame = captureFrame(png, r.role === 'buyer' ? platform : 'web', r.role);
      assert.equal(frame.id, r.frameId);
      if (http) {
        assert.equal(fixture.calls[i].frameId, r.frameId);
        assert.deepEqual(r.usage, { input: 41, output: 8 });
      }
    }
    const clicks = all('vision.clicked');
    assert.deepEqual(
      clicks.map((e) => e.payload.platform),
      deny ? [] : [platform, 'web'],
    );
    assert.equal(last('run.cleaning').writes, deny ? 0 : 1);
    assert.equal(all('write.intent').length, deny ? 0 : 1);
    assert.equal(all('cleanup.failed').length, 0);
    if (!deny) {
      assert.equal(all('vision.verified').length, 2);
      const { expected, shop, ledger } = last('assert.observed');
      assert.deepEqual(shop, expected);
      assert.deepEqual(ledger, { ...expected, operationId: all('write.intent')[0].operationId });
    }
    return {
      runId: summary.runId,
      platform,
      sdk,
      provider,
      scenario: deny ? 'off-target' : 'checkout',
      verdict: summary.verdict,
      code: summary.code,
      calls: results.length,
      http: fixture.calls.length,
      clicks: clicks.length,
      writes: last('run.cleaning').writes,
      orderId: deny ? null : last('assert.observed').expected.orderId,
    };
  }
  try {
    const rows = [];
    for (const platform of (webOnly ? ['web'] : ['web', 'android']) as Platform[]) {
      rows.push(await check(platform, platform === 'web' ? 'python' : 'typescript', 'mock'));
      rows.push(await check(platform, platform === 'web' ? 'typescript' : 'python', 'openai-compatible'));
      rows.push(
        await check(platform, platform === 'web' ? 'python' : 'typescript', 'openai-compatible', true),
      );
    }
    writeFileSync(join(root, webOnly ? 'web.json' : 'acceptance.json'), JSON.stringify(rows, null, 2));
  } finally {
    await fixture.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
