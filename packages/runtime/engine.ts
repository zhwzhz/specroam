import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { canonical, Compiled, Fault, requireRule, Step } from '../compiler';
import { Android } from '../drivers/android';
import { Web } from '../drivers/web';
import type { VisionProvider } from '../perception';
import type { SelectorSession } from '../recordings/store';
import { checkoutGuide } from './checkout-vision';
import { Fixture, Injection, openFixture, Order, product, RecordRow } from './fixture';

export interface Result {
  verdict: string;
  code: string;
}
export type Emit = (
  kind: string,
  step?: Pick<Step, 'actor' | 'id'>,
  code?: string,
  payload?: unknown,
  refs?: string[],
  opId?: string,
) => void;
export function compare(expected: Order, operationId: string, shop: Order, ledger: RecordRow) {
  if (
    canonical(shop) !== canonical(expected) ||
    canonical(ledger) !== canonical({ ...expected, operationId })
  )
    throw new Fault('ASSERT_MISMATCH', '', 'FAIL');
}
function failure(e: unknown): Result {
  if (e instanceof Fault) return { verdict: e.verdict, code: e.code };
  return { verdict: 'ERROR', code: 'DRIVER_ERROR' };
}

export async function runCase(
  c: Compiled,
  dir: string,
  signal: AbortSignal,
  emit: Emit,
  injection: Injection = 'none',
  provider?: VisionProvider,
  recording?: SelectorSession,
): Promise<Result> {
  const { plan, levels } = c;
  const guide = (step: Step, platform: 'android' | 'web') =>
    recording || (provider && plan.vision?.enabled)
      ? checkoutGuide(provider, plan.vision, step, platform, dir, emit, plan, recording)
      : undefined;
  const web = new Web();
  const android = plan.actors.buyer.platform === 'android' ? new Android() : undefined;
  const buyer = android ?? web;
  const operationId = randomUUID();
  // The expected values come from the plan, the actual values from the local catalog.
  const orderId = '0' + String(10000 + Math.floor(Math.random() * 90000));
  let fixture: Fixture | undefined;
  let result: Result = { verdict: 'PASS', code: 'OK' };
  let submitted: string | undefined;
  let shop: Order | undefined, ledger: RecordRow | undefined;
  let dispatched = false;
  const save = async (role: 'buyer' | 'seller', file: string) => {
    const bytes = role === 'buyer' && android ? await android.screenshot() : await web.screenshot(role);
    writeFileSync(join(dir, file), bytes);
    return file;
  };
  const execute = async (step: Step, f: Fixture) => {
    const timeout = AbortSignal.timeout(step.timeoutMs);
    const stop = AbortSignal.any([signal, timeout]);
    const op = step.id === 'submit' ? operationId : undefined;
    emit('step.started', step, '', { platform: plan.actors[step.actor].platform });
    try {
      stop.throwIfAborted();
      let payload: unknown = {};
      const refs: string[] = [];
      switch (step.op) {
        case 'ui.prepare':
          requireRule(canonical(plan.inputs) === canonical(product), 'PREVIEW_MISMATCH');
          await buyer.prepare(stop, guide(step, android ? 'android' : 'web'));
          refs.push(await save('buyer', 'preview.png'));
          break;
        case 'order.submit': {
          requireRule(!dispatched, 'WRITE_ALREADY_DISPATCHED');
          emit('write.intent', step, '', {}, [], operationId);
          dispatched = true;
          try {
            submitted = await buyer.submit(stop);
            if (injection === 'lost-ack' || injection === 'unverifiable')
              throw new Fault('RECEIPT_INTERRUPTED');
          } catch (error) {
            if (error instanceof Fault && error.code === 'FOCUS_LOST') throw error;
            emit('write.reconciling', step, '', { reason: String(error).slice(0, 200) }, [], operationId);
            // Never resend the click. A matching backend row alone is insufficient.
            try {
              const recovery = AbortSignal.timeout(6500);
              let rows: RecordRow[] = [];
              for (let n = 0; n < 4 && !rows.length; n++) {
                await delay(200);
                try {
                  rows = await f.query('/lookup/' + operationId, recovery);
                } catch {
                  recovery.throwIfAborted();
                }
              }
              if (rows.length !== 1) throw new Error('unknown');
              const id = await buyer.receipt(recovery);
              if (canonical(rows[0]) !== canonical({ ...plan.inputs, orderId: id, operationId }))
                throw new Error('mismatch');
              submitted = id;
            } catch {
              throw new Fault('OUTCOME_UNKNOWN', '', 'INCONCLUSIVE');
            }
          }
          requireRule(/^\d{6}$/.test(submitted), 'RECEIPT_INVALID');
          emit('write.confirmed', step, '', { orderId: submitted }, [], operationId);
          payload = { orderId: submitted };
          refs.push(await save('buyer', 'receipt.png'));
          break;
        }
        case 'ui.order':
          requireRule(submitted, 'NO_ORDER');
          shop = await web.shop(submitted, stop, guide(step, 'web'));
          refs.push(await save('seller', 'seller.png'));
          payload = shop;
          break;
        case 'api.order':
          requireRule(submitted, 'NO_ORDER');
          ledger = await f.query('/api/' + submitted, stop);
          payload = ledger;
          break;
        case 'assert.order':
          requireRule(shop && ledger && submitted, 'NO_PROOF');
          payload = { expected: { ...plan.inputs, orderId: submitted }, shop, ledger };
          emit('assert.observed', step, '', payload);
          compare({ ...plan.inputs, orderId: submitted }, operationId, shop, ledger);
          if (f.writes() !== 1) throw new Fault('DUPLICATE_WRITE', '', 'FAIL');
          payload = { orderId: submitted, writes: f.writes() };
          break;
        default:
          throw new Fault('UNKNOWN_OP');
      }
      stop.throwIfAborted();
      emit('step.passed', step, '', payload, refs, op);
    } catch (error) {
      const err =
        error instanceof Fault && error.verdict === 'INCONCLUSIVE'
          ? error
          : signal.aborted
            ? signal.reason
            : timeout.aborted
              ? new Fault('STEP_TIMEOUT')
              : error;
      emit('step.failed', step, failure(err).code, { reason: String(err).slice(0, 300) }, [], op);
      throw err;
    }
  };
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plan.json'), c.normalizedIrJson);
    requireRule(
      recording?.strict || !plan.vision?.enabled || provider?.name === plan.vision.provider,
      'VISION_UNKNOWN_PROVIDER',
    );
    requireRule(['none', 'wrong-order', 'lost-ack', 'unverifiable'].includes(injection), 'UNKNOWN_INJECTION');
    if (android) requireRule(/^emulator-[0-9]+$/.test(process.env.SPECROAM_SERIAL || ''), 'EMULATOR_REQUIRED');
    signal.throwIfAborted();
    const f = (fixture = await openFixture(operationId, orderId, injection));
    await web.open(f, !android);
    signal.throwIfAborted();
    if (android) await android.open(f);
    signal.throwIfAborted();
    emit('devices.ready', undefined, '', { buyer: android ? 'android' : 'web', seller: 'web' });
    for (const layer of levels) {
      const done = await Promise.allSettled(layer.map((s) => execute(s, f)));
      const fail = done.find((r) => r.status === 'rejected');
      if (fail?.status === 'rejected') throw fail.reason;
    }
  } catch (error) {
    result = failure(error);
    emit('run.problem', undefined, result.code, { reason: String(error).slice(0, 300) });
  } finally {
    emit('run.cleaning', undefined, '', { writes: fixture?.writes() ?? 0 });
    const closed = await Promise.allSettled([android?.close(), web.close()]);
    fixture?.close();
    if (closed.some((x) => x.status === 'rejected')) {
      emit('cleanup.failed', undefined, 'CLEANUP_FAILED');
      if (result.verdict === 'PASS') result = { verdict: 'ERROR', code: 'CLEANUP_FAILED' };
    }
  }
  return result;
}
