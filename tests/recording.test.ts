import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { compile } from '../packages/compiler';
import { RecordingStore, SelectorSession, validKey } from '../packages/recordings/store';
import { Runner } from '../sdks/typescript/src';

const yamlUtf8 = readFileSync('examples/checkout.yaml', 'utf8');
const web = { yamlUtf8: yamlUtf8.replace('platform: android', 'platform: web') };
const c = compile(web);
function setup() {
  mkdirSync('reports', { recursive: true });
  const dir = mkdtempSync(join('reports', 'unit-'));
  const store = new RecordingStore(dir);
  function draft(key = 'preview', session: SelectorSession = store.open(c)) {
    session.bindings = {
      locate: { key, previous: session.keys.locate, source: 'provider' },
      shop: { key: 'search', previous: 'search', source: 'selector' },
    };
    return store.save(c, session, randomUUID(), 'normal');
  }
  function release(key = 'preview') {
    const r = draft(key);
    store.checked(r.id, randomUUID(), randomUUID());
    return store.change(r.id, 'approve', r.parent);
  }
  return { dir, store, draft, release };
}

test('only reviewed bindings are replayable, and order IDs stay dynamic', () => {
  const { store, draft } = setup();
  const r = draft('review-v2');
  assert.throws(() => store.open(c, r.id), /REPLAY_NOT_APPROVED/);
  assert.throws(() => store.change(r.id, 'approve', ''), /REVIEW_REQUIRED/);
  assert.equal(store.open(c).keys.locate, 'preview');
  assert.equal(store.open(c, r.id, true).keys.locate, 'review-v2');
  assert.equal(r.actions.length, 5);
  assert.ok(r.actions.find((a) => a.step === 'shop')!.reads.includes('submit.orderId'));
  assert.equal(r.actions.find((a) => a.step === 'submit')!.target, 'submit');
  assert.throws(() => store.checked(r.id, 'x', 'x'), /REVIEW_STATE/);
  store.change(r.id, 'reject', '');
  assert.throws(() => store.open(c, r.id, true), /REPLAY_NOT_APPROVED/);
  assert.throws(() => store.checked(r.id, 'a', 'b'), /REVIEW_STATE/);
});
test('reject incomplete recordings, submit controls and selector fragments', () => {
  const { store, draft } = setup();
  assert.throws(() => store.save(c, store.open(c), randomUUID(), 'normal'), /RECORDING_INCOMPLETE/);
  for (const key of ['submit', '', 'a,button', 'a#submit', 'a'.repeat(65)]) {
    assert.equal(validKey(key), false);
    assert.throws(() => draft(key), /UNSTABLE_LOCATOR/);
  }
  assert.deepEqual(store.list(), []);
});
test('approval compare-and-swap detects a concurrent change even after rollback', () => {
  const { store, release, draft } = setup();
  const a = release();
  const old = draft('older');
  store.checked(old.id, 'a', 'b');
  const b = release('review-v2');
  assert.equal(store.open(c).keys.locate, 'review-v2');
  assert.throws(() => store.open(c, a.id), /REPLAY_NOT_APPROVED/);
  assert.throws(() => store.change(a.id, 'rollback', a.id), /REVISION_CONFLICT/);
  store.change(a.id, 'rollback', b.id);
  assert.equal(store.open(c).keys.locate, 'preview');
  assert.throws(() => store.change(old.id, 'approve', a.id), /REVISION_CONFLICT/);
  assert.equal(store.history()[0].action, 'rollback');
  assert.equal(store.list().filter((r) => r.active).length, 1);
});
test('strict replay binds normalized plan and platform, and checks recorded content', () => {
  const { store, dir, release } = setup();
  const r = release('review-v2');
  assert.throws(() => store.open(compile({ yamlUtf8 }), r.id), /REPLAY_STALE/);
  assert.equal(store.open(compile({ yamlUtf8 })).keys.locate, 'preview');
  const db = new DatabaseSync(join(dir, 'recordings.sqlite'));
  try {
    db.prepare('UPDATE revisions SET body=? WHERE id=?').run('{}', r.id);
  } finally {
    db.close();
  }
  assert.throws(() => store.read(r.id), /REPLAY_CORRUPT/);
});
test('SDK rejects ambiguous replay options and failed executions produce no drafts', async () => {
  const { store, dir } = setup();
  await using runner = await Runner.local(process.cwd(), {
    ...process.env,
    SPECROAM_REPORTS: dir,
    SPECROAM_INJECT: 'wrong-order',
    SPECROAM_LAYOUT: 'normal',
  });
  await assert.rejects(
    runner.submit(web, { record: true, replayRevision: randomUUID() }),
    /INVALID_RECORD_MODE/,
  );
  await assert.rejects(runner.submit(web, { replayRevision: '' }), /INVALID_RECORD_MODE/);
  await assert.rejects(runner.submit(web, { replayRevision: randomUUID() }), /REPLAY_MISS/);
  const result = await (await runner.submit(web, { record: true })).wait();
  assert.equal(result.code, 'ASSERT_MISMATCH');
  assert.equal(store.list().length, 0);
});
