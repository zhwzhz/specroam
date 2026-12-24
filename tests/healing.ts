import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { store, home, workflow, review, readRun, Platform, runs } from '../packages/studio/workflow';

async function check(platform: Platform) {
  const record = async (layout: string) => {
    const [row] = await workflow({ action: 'record', platform, layout, model: 'qwen' });
    console.log(platform, 'capture', layout, row.runId, row.modelCalls);
    return store.read(row.revision);
  };
  const release = async (id: string, parent: string) => {
    const pair = await workflow({ action: 'verify', platform, layout: 'normal', model: 'qwen', id });
    assert.deepEqual(
      pair.map((r) => r.code),
      ['OK', 'ASSERT_MISMATCH'],
    );
    assert.ok(pair.every((r) => r.modelCalls === 0 && r.writes === 1));
    const active = review(id, 'approve', parent);
    console.log(platform, 'approved test baseline', active.number);
  };
  assert.ok(!store.list().some((r) => r.platform === platform), 'Use an empty isolated acceptance directory');
  const original = await record('normal');
  await release(original.id, '');
  await assert.rejects(
    workflow({ action: 'replay', platform, id: original.id, layout: 'renamed', model: 'qwen' }),
    /REPLAY_STALE/,
  );
  const stale = runs().find((r) => r.platform === platform && r.code === 'REPLAY_STALE');
  assert.equal(stale?.writes, 0);
  assert.equal(stale.modelCalls, 0);
  const changed = await record('renamed');
  assert.equal(changed.parent, original.id);
  assert.equal(changed.bindings.locate.key, 'review-v2');
  assert.equal(changed.bindings.locate.previous, 'preview');
  assert.equal(changed.bindings.locate.source, 'provider');
  const results = readRun(changed.runId).events.filter((e) => e.kind === 'vision.result');
  assert.equal(results.length, 1);
  assert.ok(results[0].payload.usage.input > 100);
  assert.throws(() => review(changed.id, 'approve', original.id), /REVIEW_REQUIRED/);
  await release(changed.id, original.id);
  const [replay] = await workflow({
    action: 'replay',
    platform,
    layout: 'moved',
    id: changed.id,
    model: 'qwen',
  });
  assert.equal(replay.modelCalls, 0);
  assert.equal(replay.writes, 1);
  assert.equal(replay.verdict, 'PASS');
  assert.ok(review(original.id, 'rollback', changed.id).active);
  assert.ok(review(changed.id, 'rollback', original.id).active);
  console.log(platform, 'strict moved', replay.runId, 'rollback OK');
  return { platform, original: original.id, changed: changed.id, replay: replay.runId };
}
async function main() {
  const results = [];
  for (const p of ['android', 'web'] as const) results.push(await check(p));
  writeFileSync(join(home, 'acceptance.json'), JSON.stringify(results, null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
