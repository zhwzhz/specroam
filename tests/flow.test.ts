import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileAny, parseFlow, compileFlow, Action, interpolate } from '../packages/flow/compile';
import { generate } from '../packages/flow/generate';
import { Runner } from '../sdks/typescript/src';

function simple(steps: Partial<Action>[]) {
  return {
    version: '2.0',
    caseId: 'minimal',
    actors: { w: { platform: 'web', profile: 'demo' } },
    steps: steps.map((s, i) => ({ id: 's' + i, actor: 'w', op: 'click', target: 'id:search', ...s })),
  };
}
const yaml = readFileSync('examples/flow.cross.yaml', 'utf8');
test('v2 YAML and normalized JSON share digest, action graph and dynamic input semantics', () => {
  const c = parseFlow(yaml);
  const ir = compileAny({ irJsonUtf8: c.normalizedIrJson });
  assert.equal(ir.planDigest, c.planDigest);
  assert.equal(c.levels.length, 6);
  assert.deepEqual(
    c.levels[3].map((s) => s.id),
    ['transfer', 'status'],
  );
  assert.equal(
    interpolate('A ${inputs.x}', () => '${other.text}'),
    'A ${other.text}',
  );
  assert.throws(() => parseFlow(yaml.replace('keyword: A7-2026', 'keyword: *other')), /BAD_YAML|FLOW_SCHEMA/);
});
for (const [code, steps] of [
  ['DUPLICATE_STEP', [{}, { id: 's0' }]],
  ['CYCLE', [{ after: ['s1'] }, {}]],
  ['UNKNOWN_ACTOR', [{ actor: 'mobile' }]],
  ['MISSING_STEP', [{ after: ['s9'] }]],
  ['ACTOR_RACE', [{}, { after: [] }]],
  ['BAD_TARGET', [{ target: 'xpath://input' }]],
  ['BAD_DIRECTION', [{ op: 'swipe', target: undefined, value: 'near' }]],
  ['BAD_REFERENCE', [{ op: 'read' }, { op: 'fill', value: '${s0.id}' }]],
  ['UNKNOWN_INPUT', [{ op: 'assert', value: '${inputs.secret}' }]],
  ['BAD_MATCH', [{ match: 'visible' }]],
  ['BAD_VALUE', [{ op: 'assert', match: 'contains', value: '' }]],
  ['FLOW_SCHEMA', [{ timeoutMs: 999999 }]],
] as [string, Partial<Action>[]][])
  test('v2 refuses ' + code, () => assert.throws(() => compileFlow(simple(steps)), { code }));
test('references require a transitive dependency even on separate devices', () => {
  const source = yaml.replace('[ready, capture]', '[ready]');
  assert.throws(() => parseFlow(source), /BAD_REFERENCE/);
});
test('multilingual generation respects Chinese quotes, commas, leading zeros and actor switches', async () => {
  const draft = await generate({
    text: 'Android 在搜索框输入“001，甲”，点击搜索，Web fill query with "001,abc", click search, assert result equals "001,abc"',
  });
  const plan = parseFlow(draft.yamlUtf8).plan;
  assert.equal(plan.steps[0].value, '001，甲');
  assert.equal(plan.steps[2].value, '001,abc');
  assert.equal(plan.steps[4].match, 'equals');
  assert.deepEqual(
    plan.steps.map((s) => s.actor),
    ['android', 'android', 'web', 'web', 'web'],
  );
  const shorthand = await generate({ text: '在 Web 上搜索“耳机，然后截图”并验证结果包含“耳机”' });
  assert.equal(parseFlow(shorthand.yamlUtf8).plan.steps[0].value, '耳机，然后截图');
  assert.equal(parseFlow(shorthand.yamlUtf8).plan.steps.length, 3);
  await assert.rejects(generate({ text: '点击搜索，删除所有内容' }), /UNRECOGNIZED_CLAUSE/);
  await assert.rejects(generate({ text: '输入“未结束' }), /QUOTE_OPEN/);
});
test('TypeScript generates and executes a configured site and stops after a failed assertion', async () => {
  mkdirSync('reports', { recursive: true });
  const report = mkdtempSync(resolve('reports', 'flow-site-'));
  const http = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.end(
      '<input id="q"><button id="go" onclick="document.querySelector(\'#answer\').textContent=document.querySelector(\'#q\').value">Find</button><b id="answer">empty</b>',
    );
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  try {
    const addr = http.address();
    assert.ok(addr && typeof addr !== 'string');
    const targets = join(report, 'targets.json');
    writeFileSync(
      targets,
      JSON.stringify({ catalog: { platform: 'web', url: 'http://127.0.0.1:' + addr.port } }),
    );
    await using client = await Runner.local(process.cwd(), {
      ...process.env,
      SPECROAM_REPORTS: report,
      SPECROAM_TARGETS: targets,
    });
    const draft = await client.generate(
      'fill #q with "001",click #go,assert #answer equals "001",screenshot',
    );
    assert.equal(parseFlow(draft.yamlUtf8).planDigest, draft.planDigest);
    const yamlUtf8 = draft.yamlUtf8.replace('profile: demo', 'profile: catalog');
    const h = await client.submit({ yamlUtf8 });
    await h.expectPassed();
    const bad = await client.submit({ yamlUtf8: yamlUtf8.replace('target: id:answer', 'target: id:go') });
    const events = [];
    for await (const event of bad.watch()) events.push(event);
    assert.equal((await bad.get()).code, 'ASSERT_MISMATCH');
    assert.equal(events.find((e) => e.kind === 'step.failed')?.evidenceRefs.length, 1);
    assert.ok(!events.some((e) => e.stepId === 's4'));
    const missing = await client.submit({
      irJsonUtf8: Buffer.from(JSON.stringify(simple([{ op: 'wait', target: 'id:missing', timeoutMs: 300 }]))),
    });
    assert.equal((await missing.wait()).code, 'STEP_TIMEOUT');
  } finally {
    http.close();
  }
});
