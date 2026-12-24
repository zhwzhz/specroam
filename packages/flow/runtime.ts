import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Fault, requireRule } from '../compiler';
import type { Emit, Result } from '../runtime/engine';
import { Actor, CompiledFlow, Action, interpolate } from './compile';
import { Screen, createScreen, profileFor } from './screens';

export async function perform(screen: Screen, action: Action, signal: AbortSignal) {
  signal.throwIfAborted();
  if (action.op === 'screenshot') return;
  for (;;) {
    const actual = await screen.apply(action, signal);
    signal.throwIfAborted();
    if (action.op === 'swipe') return;
    if (actual !== undefined) {
      if (action.op === 'assert') {
        const ok =
          action.match === 'visible' ||
          (action.match === 'contains'
            ? !!action.value && actual.includes(action.value)
            : actual === action.value);
        if (!ok) throw new Fault('ASSERT_MISMATCH', action.id, 'FAIL');
      }
      if (action.op === 'read') requireRule(actual.length <= 4096, 'OUTPUT_LIMIT');
      return actual;
    }
    // The only retry is a lookup that has not dispatched any action.
    await sleep(135, undefined, { signal });
  }
}
export async function executeFlow(
  c: CompiledFlow,
  dir: string,
  signal: AbortSignal,
  emit: Emit,
  screenFor: (actor: Actor) => Screen = (actor) => createScreen(profileFor(actor)),
): Promise<Result> {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plan.json'), c.normalizedIrJson);
  const { plan, levels } = c;
  const actors = [...new Set(plan.steps.map((s) => s.actor))];
  const screens = new Map<string, Screen>();
  const values = new Map<string, string>();
  let result: Result = { verdict: 'PASS', code: 'OK' };
  const fault = (e: unknown) =>
    signal.aborted ? (signal.reason as Fault) : e instanceof Fault ? e : new Fault('DRIVER_ERROR');
  emit('flow.started', undefined, '', { caseId: plan.caseId, actors: plan.actors, layers: levels.length });
  try {
    for (const key of actors) screens.set(key, screenFor(plan.actors[key]));
    for (const screen of screens.values()) {
      signal.throwIfAborted();
      await screen.start(signal);
    }
    emit('devices.ready', undefined, '', { actors });
    for (const [level, steps] of levels.entries()) {
      signal.throwIfAborted();
      const results = await Promise.allSettled(
        steps.map(async (s) => {
          const screen = screens.get(s.actor)!;
          const controller = new AbortController();
          const stop = AbortSignal.any([signal, controller.signal]);
          const timeout = setTimeout(() => controller.abort(new Fault('STEP_TIMEOUT', s.id)), s.timeoutMs);
          const file = 'flow-' + String(plan.steps.indexOf(s) + 1) + '.png';
          const evidence = async () => {
            writeFileSync(join(dir, file), await screen.screenshot());
            return [file];
          };
          emit('step.started', s, '', {
            op: s.op,
            target: s.target,
            platform: plan.actors[s.actor].platform,
            level,
          });
          try {
            const action = { ...s };
            if (s.value !== undefined)
              action.value = interpolate(s.value, (owner, key) =>
                owner === 'inputs' ? plan.inputs[key] : values.get(owner)!,
              );
            requireRule((action.value?.length ?? 0) <= 4096, 'VALUE_LIMIT');
            const actual = await perform(screen, action, stop);
            stop.throwIfAborted();
            clearTimeout(timeout);
            if (s.op === 'read') values.set(s.id, actual!);
            const refs = ['screenshot', 'assert'].includes(s.op) ? await evidence() : [];
            emit(
              'step.passed',
              s,
              '',
              { op: s.op, match: s.match, output: s.op === 'read' ? s.id + '.text' : undefined },
              refs,
            );
          } catch (err) {
            const e = fault(stop.aborted ? stop.reason : err);
            clearTimeout(timeout);
            emit(
              'step.failed',
              s,
              e.code,
              { op: s.op, target: s.target },
              signal.aborted ? [] : await evidence().catch(() => []),
            );
            throw e;
          } finally {
            clearTimeout(timeout);
          }
        }),
      );
      const failure = results.find((r) => r.status === 'rejected');
      if (failure) throw failure.reason;
    }
  } catch (err) {
    const e = fault(err);
    result = { verdict: e.verdict, code: e.code };
    emit('run.problem', undefined, e.code, { path: e.path });
  } finally {
    emit('run.cleaning');
    const closed = await Promise.allSettled([...screens.values()].map((s) => s.close()));
    if (closed.some((r) => r.status === 'rejected')) {
      emit('cleanup.failed', undefined, 'CLEANUP_FAILED');
      if (result.verdict === 'PASS') result = { verdict: 'ERROR', code: 'CLEANUP_FAILED' };
    }
  }
  return result;
}
