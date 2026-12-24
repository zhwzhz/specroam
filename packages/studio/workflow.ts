import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { Runner } from '../../sdks/typescript/src';
import { RecordingStore } from '../recordings/store';
import { canonical, compile, requireRule } from '../compiler';

export const home = resolve(process.env.SPECROAM_STUDIO_DIR || 'reports/studio');
export const store = new RecordingStore(home);
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export type Platform = 'web' | 'android';
export type Job = {
  action: 'record' | 'verify' | 'replay';
  platform: Platform;
  layout: string;
  model: 'mock' | 'qwen';
  id?: string;
};
export const layouts = ['normal', 'renamed', 'moved', 'seller-renamed'];
export function validateJob(job: Job) {
  requireRule(
    job &&
      ['record', 'verify', 'replay'].includes(job.action) &&
      ['web', 'android'].includes(job.platform) &&
      layouts.includes(job.layout) &&
      ['mock', 'qwen'].includes(job.model),
    'INVALID_JOB',
  );
  if (job.action === 'record') requireRule(job.id === undefined, 'INVALID_JOB');
  if (job.action !== 'record') {
    requireRule(job.id && uuid.test(job.id), 'REPLAY_MISS');
    const revision = store.read(job.id);
    requireRule(revision.platform === job.platform, 'REPLAY_STALE');
    requireRule(
      job.action === 'verify' ? ['draft', 'verified'].includes(revision.status) : revision.active,
      'REVIEW_STATE',
    );
  }
}
export interface StoredEvent {
  kind: string;
  code: string;
  stepId: string;
  actorId: string;
  seq: string;
  unixMs: string;
  payload: Record<string, any>;
  operationId: string;
  evidenceRefs: string[];
}
export interface StoredRun {
  run: { runId: string; code: string; verdict: string; planDigest: string };
  events: StoredEvent[];
}
export function readRun(id: string): StoredRun {
  requireRule(uuid.test(id), 'UNKNOWN_RUN');
  const stored: StoredRun = JSON.parse(readFileSync(join(home, id, 'result.json'), 'utf8'));
  requireRule(stored.run.runId === id, 'EVIDENCE_INCOMPLETE');
  return stored;
}
export function summary(id: string) {
  const { events, run } = readRun(id);
  const find = (kind: string) => events.find((e) => e.kind === kind);
  const flow = find('flow.started')?.payload;
  const agent = find('agent.started')?.payload;
  const report = find('agent.report')?.payload;
  const info = find('recording.started') ?? find('replay.started');
  const meta = existsSync(join(home, id, 'studio.json'))
    ? JSON.parse(readFileSync(join(home, id, 'studio.json'), 'utf8'))
    : {};
  const order = find('write.confirmed')?.payload.orderId;
  return {
    ...run,
    order,
    revision: find('recording.draft')?.payload.id || info?.payload.revision,
    at: Number(events[0].unixMs),
    ms: Number(events.at(-1)!.unixMs) - Number(events[0].unixMs),
    caseId: agent?.caseId ?? flow?.caseId,
    exploration: agent
      ? {
          goal: agent.goal,
          planner: agent.planner,
          profile: agent.profile,
          decisions: report?.decisions,
          states: report?.distinctStates,
          verified: report?.replay?.verdict === 'PASS',
        }
      : undefined,
    platform: agent
      ? agent.platform
      : flow
        ? events.some((e) => e.kind === 'step.started' && e.payload.platform === 'android') ||
          Object.values(flow.actors).some((a: any) => a.platform === 'android')
          ? 'android'
          : 'web'
        : (find('devices.ready')?.payload.buyer ?? meta.platform),
    layout: info?.payload.layout,
    modelCalls: report?.modelCalls ?? events.filter((e) => e.kind === 'vision.result').length,
    action: agent
      ? 'agent'
      : flow
        ? 'flow'
        : (meta.action ?? (find('recording.started') ? 'record' : 'replay')),
    negative: !!meta.negative,
    changes: events.filter((e) => e.kind === 'healing.candidate').map((e) => e.payload),
    provider: find('vision.result')?.payload.provider,
    writes: find('run.cleaning')?.payload.writes,
  };
}
export function runs() {
  return readdirSync(home)
    .filter((id) => uuid.test(id) && existsSync(join(home, id, 'result.json')))
    .flatMap((id) => {
      try {
        return [summary(id)];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.at - a.at);
}
export function evidence(r: StoredRun, negative = false) {
  const { run, events } = r;
  const find = (kind: string) => events.filter((e) => e.kind === kind);
  const intent = find('write.intent');
  const observed = find('assert.observed')[0]?.payload;
  const confirmed = find('write.confirmed')[0];
  const expected = observed?.expected;
  const final = events.at(-1);
  requireRule(
    final?.kind === 'run.finished' &&
      final.payload.code === run.code &&
      final.payload.verdict === run.verdict &&
      find('assert.observed').length === 1 &&
      find('run.cleaning').length === 1,
    'EVIDENCE_INCOMPLETE',
  );
  requireRule(
    run.code === (negative ? 'ASSERT_MISMATCH' : 'OK') &&
      run.verdict === (negative ? 'FAIL' : 'PASS') &&
      intent.length === 1 &&
      find('write.confirmed').length === 1 &&
      find('run.cleaning')[0]?.payload.writes === 1 &&
      intent[0].operationId &&
      confirmed.operationId === intent[0].operationId &&
      expected?.orderId === confirmed.payload.orderId &&
      /^\d{6}$/.test(expected.orderId) &&
      /^\d{6}$/.test(observed?.shop?.orderId) &&
      canonical(observed.ledger) === canonical({ ...expected, operationId: intent[0].operationId }) &&
      canonical({ ...observed.shop, orderId: expected.orderId }) === canonical(expected) &&
      (expected.orderId !== observed.shop.orderId) === negative &&
      find('cleanup.failed').length === 0,
    'EVIDENCE_INCOMPLETE',
  );
  for (const file of ['preview.png', 'receipt.png', 'seller.png'])
    requireRule(existsSync(join(home, run.runId, file)), 'EVIDENCE_INCOMPLETE');
  if (find('replay.started').length) {
    requireRule(
      find('replay.bound').length === 2 &&
        find('run.accepted')[0].payload.mode === 'STRICT' &&
        events.every((e) => !e.kind.startsWith('vision.') && !e.kind.startsWith('cache.')),
      'REPLAY_NOT_STRICT',
    );
  }
}

export async function workflow(job: Job, progress: (e: Record<string, unknown>) => void = () => {}) {
  validateJob(job);
  const capture = job.action === 'record';
  const verify = job.action === 'verify';
  const revision = job.id ? store.read(job.id) : undefined;
  const source = capture
    ? {
        yamlUtf8: readFileSync('examples/checkout.live.yaml', 'utf8')
          .replace('platform: android', 'platform: ' + job.platform)
          .replace(
            'provider: openai-compatible',
            'provider: ' + (job.model === 'mock' ? 'mock' : 'openai-compatible'),
          )
          .replace('    enabled: true', '    enabled: false'),
      }
    : { irJsonUtf8: readFileSync(join(home, revision!.runId, 'plan.json')) };
  const checked = compile(source);
  if (revision) {
    requireRule(checked.planDigest === revision.digest, 'REPLAY_STALE');
    evidence(readRun(revision.runId));
  }
  const launch = async (negative: boolean) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SPECROAM_REPORTS: home,
      SPECROAM_LAYOUT: verify ? revision!.layout : job.layout,
      SPECROAM_INJECT: negative ? 'wrong-order' : 'none',
      SPECROAM_VERIFY_REVISION: verify ? job.id : '',
      SPECROAM_VISION_PLUGIN: '',
      SPECROAM_ALLOW_REMOTE_VISION: '0',
    };
    if (!capture) {
      env.VISION_BASE_URL = '';
      env.VISION_API_KEY = '';
      env.LLAMA_API_KEY = '';
    }
    await using runner = await Runner.local(process.cwd(), env);
    const handle = await runner.submit(source, {
      record: capture,
      replayRevision: capture ? undefined : job.id,
      deadlineMs: 180000,
    });
    for await (const e of handle.watch())
      progress({ id: handle.runId, step: e.stepId, kind: e.kind, negative });
    const result = await handle.get();
    writeFileSync(
      join(home, handle.runId, 'studio.json'),
      JSON.stringify({ action: job.action, negative, platform: job.platform }),
    );
    const row = summary(result.runId);
    if (!negative && row.verdict !== 'PASS') throw new Error(row.code);
    const r = readRun(result.runId);
    evidence(r, negative);
    if (!capture)
      requireRule(
        r.events.find((e) => e.kind === 'replay.started')?.payload.revision === job.id,
        'REPLAY_STALE',
      );
    return row;
  };
  const positive = await launch(false);
  if (!verify) return [positive];
  const negative = await launch(true);
  store.checked(job.id!, positive.runId, negative.runId);
  return [positive, negative];
}

export function review(id: string, action: 'approve' | 'reject' | 'rollback', expected: string) {
  const revision = store.read(id);
  if (action !== 'reject') {
    requireRule(revision.check, 'REVIEW_REQUIRED');
    const original = readRun(revision.runId);
    const plan = compile({ irJsonUtf8: readFileSync(join(home, revision.runId, 'plan.json')) });
    const draft = original.events.find((e) => e.kind === 'recording.draft')?.payload;
    requireRule(
      plan.planDigest === revision.digest &&
        original.run.planDigest === revision.digest &&
        draft?.id === id &&
        canonical(draft.bindings) === canonical(revision.bindings),
      'REPLAY_STALE',
    );
    evidence(original);
    const pair = [revision.check.positive, revision.check.negative];
    for (const [i, runId] of pair.entries()) {
      const r = readRun(runId);
      const start = r.events.find((e) => e.kind === 'replay.started')?.payload;
      requireRule(
        r.run.planDigest === revision.digest &&
          start?.revision === id &&
          start?.layout === revision.layout &&
          Object.entries(revision.bindings).every(([step, b]) =>
            r.events.some(
              (e) =>
                e.kind === 'replay.bound' &&
                e.stepId === step &&
                e.payload.key === b.key &&
                e.payload.source === 'selector',
            ),
          ),
        'REPLAY_STALE',
      );
      evidence(r, i === 1);
    }
  }
  return store.change(id, action, expected);
}
