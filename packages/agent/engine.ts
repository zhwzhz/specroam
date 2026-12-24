import { join } from 'node:path';
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { stringify } from 'yaml';
import { Fault, requireRule } from '../compiler';
import { Action, compileFlow, Flow } from '../flow/compile';
import { executeFlow } from '../flow/runtime';
import { createScreen, profileFor, Screen, Profile } from '../flow/screens';
import type { Emit, Result } from '../runtime/engine';
import { CompiledMission, Mission } from './mission';
import { Planner, plannerFor, Option } from './planner';
import { Access, inspect, policy } from './policy';

export interface Trail {
  bindings: Map<string, Option>;
  path: Action[];
  states: Set<string>;
  blocked: Set<string>;
  calls: number;
  decisions: number;
  actual?: string;
  replay?: Result;
  stale: number;
}
export const trail = (): Trail => ({
  bindings: new Map(),
  path: [],
  states: new Set(),
  blocked: new Set(),
  calls: 0,
  decisions: 0,
  stale: 0,
});
export async function explore(
  m: Mission,
  access: Access,
  screen: Screen,
  planner: Planner,
  signal: AbortSignal,
  t: Trail,
  emit: Emit,
  photo: (index: number) => Promise<string[]>,
) {
  const attempted = new Set<string>(),
    recent: string[] = [];
  const actor = 'device';
  const look = async () => {
    signal.throwIfAborted();
    return inspect(m, await screen.marks(signal), access);
  };
  let previous = '';
  for (let i = 0; i <= m.maxSteps; i++) {
    let snap = await look();
    // Give slow transitions a chance to settle without repeating a dispatched click.
    for (
      let n = 0;
      n < 3 && (snap.state === previous || (!snap.options.length && snap.observed === undefined));
      n++
    ) {
      await sleep(160, undefined, { signal });
      snap = await look();
    }
    t.states.add(snap.state);
    snap.blocked.forEach((k) => t.blocked.add(k));
    const step = { id: 's' + (i + 1), actor };
    const refs = await photo(i + 1);
    const options = snap.options.filter((o) => !attempted.has(snap.state + '|' + o.target));
    emit(
      'agent.observed',
      step,
      '',
      { state: snap.state, view: snap.view, blocked: snap.blocked, options },
      refs,
    );
    const eligible = !m.input || t.path.some((s) => s.op === 'fill');
    if (snap.observed !== undefined && eligible) {
      const target = m.expect.target;
      const a: Action = { ...step, op: 'assert', ...m.expect };
      const actual = await screen.apply({ ...a, op: 'read' }, signal);
      requireRule(actual !== undefined, 'ORACLE_CHANGED');
      const ok =
        m.expect.match === 'visible' ||
        (m.expect.match === 'contains' ? actual.includes(m.expect.value!) : actual === m.expect.value);
      t.actual = actual.slice(0, 256);
      // Some search pages display a placeholder before the user submits a query.
      const transient = !ok && m.profile === 'demo' && !t.path.some((s) => s.target === 'id:search');
      if (!transient) {
        emit('step.started', step, '', { op: 'assert', target, platform: m.platform });
        emit('agent.assertion', step, ok ? 'OK' : 'ASSERT_MISMATCH', { ...m.expect, actual: t.actual }, refs);
        t.path.push(a);
        if (!ok) {
          emit('step.failed', step, 'ASSERT_MISMATCH', { target }, refs);
          throw new Fault('ASSERT_MISMATCH', step.id, 'FAIL');
        }
        emit('step.passed', step, '', { op: 'assert', target }, refs);
        return;
      }
    }
    if (i === m.maxSteps) throw new Fault('AGENT_BUDGET', step.id, 'INCONCLUSIVE');
    if (!options.length)
      throw new Fault(snap.options.length ? 'AGENT_LOOP' : 'NO_SAFE_ACTION', step.id, 'INCONCLUSIVE');
    signal.throwIfAborted();
    const started = Date.now();
    if (m.planner === 'qwen') t.calls++;
    const pick = await planner.pick(
      { goal: m.goal, input: m.input, view: snap.view, recent: recent.slice(-6), options },
      signal,
    );
    t.decisions++;
    requireRule(Number.isInteger(pick) && pick >= 0 && pick < options.length, 'BAD_DECISION');
    const chosen = options[pick];
    emit('agent.decision', step, '', { planner: m.planner, pick, ...chosen, ms: Date.now() - started });
    const fresh = await look();
    if (
      fresh.state !== snap.state ||
      !fresh.options.some((o) => o.target === chosen.target && o.op === chosen.op)
    ) {
      t.stale++;
      emit('agent.replan', step, 'STATE_CHANGED');
      continue;
    }
    const action: Action = {
      ...step,
      op: chosen.op,
      target: chosen.target,
      ...(chosen.op === 'fill' ? { value: m.input } : {}),
    };
    compileFlow({
      version: '2.0',
      caseId: m.caseId,
      actors: { device: { platform: m.platform, profile: m.profile } },
      steps: [action],
    });
    signal.throwIfAborted();
    emit('step.started', step, '', { op: chosen.op, target: chosen.target, platform: m.platform });
    attempted.add(snap.state + '|' + chosen.target);
    const applied = await screen.apply(action, signal);
    if (applied === undefined) {
      t.stale++;
      emit('agent.replan', step, 'ELEMENT_MISSING');
      continue;
    }
    t.bindings.set(action.id, chosen);
    t.path.push(action);
    recent.push(chosen.op + ' ' + chosen.label);
    previous = snap.state;
    emit('step.passed', step, '', { op: chosen.op, target: chosen.target });
    await sleep(180, undefined, { signal });
  }
  throw new Fault('AGENT_BUDGET', '', 'INCONCLUSIVE');
}
// Re-check the original policy and label on every automatic replay lookup.
export function protectReplay(m: Mission, profile: Profile, t: Trail, base: Screen): Screen {
  const access = policy(m, profile);
  return {
    start: (signal) => base.start(signal),
    close: () => base.close(),
    screenshot: () => base.screenshot(),
    marks: (s) => base.marks(s),
    async apply(s, signal) {
      const marks = await base.marks(signal);
      const snap = inspect(m, marks, access);
      if (!marks.some((o) => o.target === s.target)) return undefined;
      if (s.op === 'assert')
        requireRule(s.target === m.expect.target && snap.observed !== undefined, 'ORACLE_CHANGED');
      else {
        const bound = t.bindings.get(s.id);
        requireRule(
          bound &&
            snap.options.some(
              (o) =>
                o.target === s.target &&
                o.target === bound.target &&
                o.op === s.op &&
                o.label === bound.label,
            ),
          'REPLAY_CHANGED',
        );
      }
      signal.throwIfAborted();
      return base.apply(s, signal);
    },
  };
}
const diagnosis: Record<string, string> = {
  ASSERT_MISMATCH: '已找到目标控件，实际文本与预设断言不一致。请核对测试数据和界面展示。',
  AGENT_BUDGET: '决策次数已达上限，尚未完成目标。请检查任务条件和路径。',
  NO_SAFE_ACTION: '当前页面没有允许操作的控件。请检查测试数据、控件标识和本地权限。',
  AGENT_LOOP: '已尝试当前状态下所有可选动作。请检查导航循环和搜索条件。',
  REPLAY_FAILED: '新会话未能重现成功路径，未导出回归用例。请检查页面时序和依赖。',
  PLANNER_START: '本地模型启动失败，请检查模型文件和运行环境。',
  CANCELLED: '用户已停止任务。',
  RUN_TIMEOUT: '任务超过总时限。',
};
export async function executeAgent(
  c: CompiledMission,
  dir: string,
  signal: AbortSignal,
  emit: Emit,
): Promise<Result> {
  mkdirSync(dir, { recursive: true });
  const m = c.plan,
    t = trail();
  writeFileSync(join(dir, 'plan.json'), c.normalizedIrJson);
  let result: Result = { verdict: 'PASS', code: 'OK' },
    draft = '',
    failedStep = '';
  let screen: Screen | undefined, planner: Planner | undefined;
  emit('agent.started', undefined, '', m);
  try {
    const profile = profileFor(m);
    const access = policy(m, profile);
    planner = await plannerFor(m, signal);
    screen = createScreen(profile);
    await screen.start(signal);
    emit('devices.ready', undefined, '', { buyer: m.platform });
    await explore(m, access, screen, planner, signal, t, emit, async (i) => {
      const file = 'agent-' + i + '.png';
      writeFileSync(join(dir, file), await screen!.screenshot());
      return [file];
    });
    await screen.close();
    screen = undefined;
    await planner.close();
    planner = undefined;
    signal.throwIfAborted();
    const flow: Flow = {
      version: '2.0',
      caseId: m.caseId,
      actors: { device: { platform: m.platform, profile: m.profile } },
      steps: t.path,
    };
    const checked = compileFlow(flow);
    emit('agent.replay.started', undefined, '', { planDigest: checked.planDigest });
    const replayDir = join(dir, 'replay');
    t.replay = await executeFlow(
      checked,
      replayDir,
      signal,
      (kind, step, code, payload) => {
        emit('agent.replay.' + kind, undefined, code, { step: step?.id, payload });
      },
      () => protectReplay(m, profile, t, createScreen(profile)),
    );
    signal.throwIfAborted();
    requireRule(t.replay.verdict === 'PASS', 'REPLAY_FAILED');
    copyFileSync(join(replayDir, 'flow-' + t.path.length + '.png'), join(dir, 'agent-replay.png'));
    draft = stringify(flow, { lineWidth: 0 });
    emit('agent.verified', undefined, 'OK', { planDigest: checked.planDigest }, ['agent-replay.png']);
  } catch (err) {
    const reason = signal.aborted ? signal.reason : err;
    const e = reason instanceof Fault ? reason : new Fault('AGENT_DRIVER_ERROR');
    failedStep = e.path;
    result = { verdict: e.verdict, code: e.code };
    emit('run.problem', undefined, e.code, { path: e.path });
  } finally {
    emit('run.cleaning');
    const cleanup = await Promise.allSettled([screen?.close(), planner?.close()]);
    if (cleanup.some((r) => r.status === 'rejected')) {
      emit('cleanup.failed', undefined, 'CLEANUP_FAILED');
      if (result.verdict === 'PASS') result = { verdict: 'ERROR', code: 'CLEANUP_FAILED' };
    }
  }
  if (signal.aborted) result = { verdict: signal.reason.verdict, code: signal.reason.code };
  const summary = {
    ...result,
    goal: m.goal,
    platform: m.platform,
    profile: m.profile,
    planner: m.planner,
    assertion: m.expect,
    actual: t.actual,
    decisions: t.decisions,
    modelCalls: t.calls,
    distinctStates: t.states.size,
    blocked: [...t.blocked],
    replans: t.stale,
    path: t.path,
    replay: t.replay,
    failedStep,
    diagnosis:
      result.verdict === 'PASS'
        ? '目标断言和独立回放均通过。'
        : diagnosis[result.code] || '运行异常，请检查最后一帧、步骤和错误码。',
  };
  writeFileSync(join(dir, 'agent.json'), JSON.stringify(summary, null, 2));
  emit('agent.report', undefined, result.code, summary);
  if (result.verdict === 'PASS') {
    writeFileSync(join(dir, 'regression.yaml'), draft);
    emit('agent.export', undefined, 'OK', { yaml: draft });
  } else {
    const lines = [
      '# 探索异常 · ' + result.code,
      '',
      m.goal,
      '',
      summary.diagnosis,
      '',
      '- 平台 ' + m.platform + ' / ' + m.profile,
      '- 期望 ' + JSON.stringify(m.expect),
      '- 实际 ' + JSON.stringify(t.actual ?? '未到达断言'),
      '- 失败步骤 ' + (failedStep || '参见事件'),
      '',
      '## 已执行路径',
      '',
      ...t.path.map((s) => '- ' + s.id + '  ' + s.op + '  ' + s.target),
      '',
      '详细证据见同目录中的 result.json 与 agent-*.png。',
    ];
    writeFileSync(join(dir, 'issue.md'), lines.join('\n'));
  }
  return result;
}
