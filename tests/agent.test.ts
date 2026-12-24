import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileMission } from '../packages/agent/mission';
import { inspect, policy } from '../packages/agent/policy';
import { explore, protectReplay, trail } from '../packages/agent/engine';
import { compileAny, parseFlow } from '../packages/flow/compile';
import { Mark, Screen } from '../packages/flow/screens';
import { Runner } from '../sdks/typescript/src';

const goal = '查找“蓝牙耳机”，打开商品详情，验证价格等于“299.00”';
const raw = { version: 'explore/1', goal };
const m = compileMission({ version: 'explore/1', goal: '打开详情，验证价格等于“299.00”' }).plan;
const access = { click: ['id:go'], fill: ['id:q'], read: ['id:price'] };
const profile = { platform: 'web' as const, exploration: access };
const go: Mark = {
  target: 'id:go',
  x: 0,
  y: 0,
  w: 80,
  h: 50,
  label: 'Show details',
  text: 'Details',
  enabled: true,
  input: false,
  clickable: true,
  sensitive: false,
};
const price = { ...go, target: 'id:price', label: 'Price', text: '299.00', clickable: false };
const signal = new AbortController().signal;
function stub(marks: () => Promise<Mark[]>, apply: Screen['apply']): Screen {
  return {
    async start() {},
    async close() {},
    async screenshot() {
      return Buffer.alloc(0);
    },
    marks,
    apply,
  };
}
test('mission normalizes YAML, IR and bilingual goals with a fixed oracle', () => {
  const c = compileAny({ yamlUtf8: readFileSync('examples/agent.web.yaml', 'utf8') });
  assert.equal(c.kind, 'agent');
  assert.equal(c.plan.input, '蓝牙耳机');
  assert.equal(c.planDigest, compileAny({ irJsonUtf8: c.normalizedIrJson }).planDigest);
  const en = compileMission({ ...raw, goal: 'Find "headphones", verify price equals "299.00".' }).plan;
  assert.equal(en.input, 'headphones');
  assert.deepEqual(en.expect, c.plan.expect);
  assert.equal(compileMission({ ...raw, goal: '搜索机械键盘，检查库存包含有货' }).plan.input, '机械键盘');
});
test('mission rejects missing oracle, free-form operations, invalid budget and recording', () => {
  for (const change of [
    { goal: '随意探索' },
    { maxSteps: 25 },
    { maxSteps: 0 },
    { maxSteps: 2.5 },
    { planner: 'other' },
    { steps: [] },
    { expect: { target: 'text:Buy', match: 'visible' } },
  ]) {
    assert.throws(() => compileMission({ ...raw, ...change }));
  }
  assert.throws(
    () => compileAny({ irJsonUtf8: Buffer.from(JSON.stringify(raw)), record: true }),
    /AGENT_RECORD_MODE/,
  );
});
test('an explicit profile grant and an independent read-only oracle are required', () => {
  assert.throws(() => policy(m, { platform: 'web' }), /EXPLORATION_DISABLED/);
  assert.throws(
    () => policy(m, { ...profile, exploration: { ...access, click: ['id:price'] } }),
    /ORACLE_DENIED/,
  );
  assert.throws(() => inspect(m, [price, price], access), /ORACLE_AMBIGUOUS/);
  assert.throws(() => inspect(m, [{ ...price, input: true }], access), /ORACLE_AMBIGUOUS/);
});
test('duplicate, disabled, sensitive, unlisted and destructive controls cannot be selected', () => {
  for (const marks of [
    [go, go],
    [{ ...go, enabled: false }],
    [{ ...go, sensitive: true }],
    [{ ...go, target: 'id:extra' }],
    [{ ...go, label: '点击支付' }],
    [{ ...go, text: 'Delete account' }],
  ]) {
    assert.equal(inspect(m, marks, access).options.length, 0);
  }
  assert.deepEqual(
    inspect(m, [go], access).options.map((o) => o.target),
    ['id:go'],
  );
});
test('a stale choice is discarded before dispatch, and the next observation is independently asserted', async () => {
  const t = trail(),
    ops: string[] = [];
  let changed = false;
  const screen = stub(
    async () => (changed ? [price] : [go]),
    async (a) => {
      ops.push(a.op);
      return price.text;
    },
  );
  await explore(
    m,
    access,
    screen,
    {
      async close() {},
      async pick() {
        changed = true;
        return 0;
      },
    },
    signal,
    t,
    () => {},
    async () => [],
  );
  assert.equal(t.stale, 1);
  assert.deepEqual(ops, ['read']);
  assert.equal(t.actual, price.text);
  assert.deepEqual(
    t.path.map((a) => a.op),
    ['assert'],
  );
});
test('invalid planner output cannot execute a UI action', async () => {
  let executed = false;
  const screen = stub(
    async () => [go],
    async () => {
      executed = true;
      return '';
    },
  );
  await assert.rejects(
    explore(
      m,
      access,
      screen,
      {
        async close() {},
        async pick() {
          return 1;
        },
      },
      signal,
      trail(),
      () => {},
      async () => [],
    ),
    /BAD_DECISION/,
  );
  assert.equal(executed, false);
});
test('automatic replay stops before clicking if the same id changes label or permission', async () => {
  const t = trail();
  t.bindings.set('s1', { target: go.target, label: go.label, op: 'click' });
  for (const mark of [
    { ...go, label: 'A new control' },
    { ...go, enabled: false },
  ]) {
    const screen = stub(
      async () => [mark],
      async () => assert.fail('must never click'),
    );
    const safe = protectReplay(m, profile, t, screen);
    await assert.rejects(
      safe.apply({ id: 's1', actor: 'device', op: 'click', target: go.target }, signal),
      /REPLAY_CHANGED/,
    );
  }
});
test('TypeScript SDK returns a Web exploration report and a verified v2 flow', async () => {
  mkdirSync('reports', { recursive: true });
  const folder = mkdtempSync(resolve('reports', 'agent-sdk-'));
  await using runner = await Runner.local(process.cwd(), { ...process.env, SPECROAM_REPORTS: folder });
  const h = await runner.explore(goal, { planner: 'heuristic' });
  const { run, report, regressionYaml } = await h.exploration();
  assert.equal(run.verdict, 'PASS', run.code);
  assert.equal(report?.actual, '299.00');
  assert.equal(report?.modelCalls, 0);
  assert.ok(regressionYaml);
  const flow = parseFlow(regressionYaml);
  assert.equal(flow.plan.steps.at(-1)?.op, 'assert');
  assert.ok(!flow.plan.steps.some((s) => s.target === 'id:buy'));
});
