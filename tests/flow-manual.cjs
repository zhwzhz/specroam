const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const platform = process.argv.includes('--android') ? 'android' : 'web';
  mkdirSync('reports', { recursive: true });
  const home = mkdtempSync(resolve('reports', 'manual-' + platform + '-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['dist/packages/studio/server.js'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, SPECROAM_STUDIO_PORT: String(port), SPECROAM_STUDIO_DIR: home },
  });
  try {
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(12000) });
    const token = (await (await fetch(base)).text()).match(/name="specroam-session" content="([^"]+)"/)[1];
    const call = async (path, body) => {
      const res = await fetch(
        base + '/api/' + path,
        body
          ? {
              method: 'POST',
              headers: { origin: base, 'x-specroam-session': token, 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }
          : {},
      );
      const json = await res.json();
      assert.ok(res.ok, path + ' ' + JSON.stringify(json));
      return json;
    };
    async function poll(test) {
      for (let i = 0; i < 280; i++) {
        const current = await call('state');
        if (current.activity?.error) throw new Error(current.activity.error);
        if (test(current)) return current;
        await wait(1000);
      }
      throw new Error('timed out');
    }
    const { id } = await call('flows/manual', { platform });
    console.log(home, platform, 'session', id);
    await poll((s) => s.recorder === id);
    let frame = await call('flows/interact', { id });
    try {
      console.log(
        'targets',
        frame.marks.map((m) => m.target),
      );
      for (const action of [
        { op: 'fill', target: 'id:query', value: 'A7' },
        { op: 'click', target: 'id:search' },
        { op: 'assert', target: 'id:result', value: 'A7' },
      ]) {
        assert.ok(frame.marks.some((m) => m.target === action.target));
        frame = await call('flows/interact', { id, seq: frame.seq, action });
        console.log(action.op, frame.seq);
      }
      assert.equal(frame.draft.plan.steps.length, 3);
      writeFileSync(home + '/capture.yaml', frame.draft.yaml);
      writeFileSync(home + '/screen.png', Buffer.from(frame.frame, 'base64'));
    } finally {
      await call('flows/interact', { id, stop: true });
    }
    await poll((s) => !s.activity.active);
    const { yaml, digest } = frame.draft;
    const saved = await call('flows/save', { yaml });
    assert.equal((await call('flows/' + saved.id)).digest, digest);
    await call('flows/run', { yaml, digest });
    const final = await poll((s) => !s.activity.active);
    console.log('Replay', final.runs[0].runId, final.runs[0].code);
    assert.equal(final.runs[0].verdict, 'PASS');
  } finally {
    child.kill();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
