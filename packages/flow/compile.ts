import { compileMission } from '../agent/mission';
import { Ajv2020 } from 'ajv/dist/2020';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { canonical, Fault, requireRule, decode, compileCheckout, Source } from '../compiler';

export type Platform = 'web' | 'android';
export interface Actor {
  platform: Platform;
  profile: string;
}
export type Op = 'click' | 'fill' | 'read' | 'assert' | 'wait' | 'swipe' | 'screenshot';
export interface Action {
  id: string;
  actor: string;
  op: Op;
  target?: string;
  value?: string;
  match?: 'equals' | 'contains' | 'visible';
  after?: string[];
  timeoutMs?: number;
}
export interface Flow {
  version: '2.0';
  caseId: string;
  inputs?: Record<string, string>;
  actors: Record<string, Actor>;
  steps: Action[];
}
const validate = new Ajv2020({ strict: true }).compile<Flow>(
  JSON.parse(readFileSync(resolve(__dirname, '../../../contracts/flow.schema.json'), 'utf8')),
);
const variable = /\$\{([A-Za-z][\w-]*)\.([A-Za-z][\w-]*)\}/g;
export function interpolate(value: string, get: (owner: string, key: string) => string) {
  requireRule(!value.replace(variable, '').includes('$' + '{'), 'BAD_REFERENCE');
  return value.replace(variable, (_, owner, key) => get(owner, key));
}
export function checkAction(s: Action, p: Platform, path: string) {
  const { op, value, target, match } = s;
  const needsTarget = op !== 'swipe' && op !== 'screenshot';
  requireRule(needsTarget === (target !== undefined), 'BAD_TARGET', path + '/target');
  if (target) {
    const sep = target.indexOf(':'),
      key = target.slice(sep + 1),
      strategy = target.slice(0, sep);
    requireRule(
      sep > 0 &&
        !!key.trim() &&
        !/[\x00-\x1f]/.test(key) &&
        (strategy === 'text' ||
          (strategy === 'id' && /^[\w.-]+$/.test(key)) ||
          (p === 'web' && strategy === 'testid' && /^[\w.-]+$/.test(key)) ||
          (p === 'android' && strategy === 'res' && /^[\w.]+:id\/[\w]+$/.test(key))),
      'BAD_TARGET',
      path + '/target',
    );
  }
  requireRule(match === undefined || op === 'assert', 'BAD_MATCH', path + '/match');
  const needsValue = op === 'fill' || op === 'swipe' || (op === 'assert' && match !== 'visible');
  requireRule(needsValue === (value !== undefined), 'BAD_VALUE', path + '/value');
  if (match === 'contains') requireRule(value, 'BAD_VALUE', path + '/value');
  if (op === 'swipe')
    requireRule(['up', 'down', 'left', 'right'].includes(value!), 'BAD_DIRECTION', path + '/value');
}
export function compileFlow(obj: unknown) {
  if (!validate(obj)) {
    const error = validate.errors?.[0];
    throw new Fault('FLOW_SCHEMA', error?.instancePath || '/', 'ERROR', error?.message);
  }
  const plan = obj;
  requireRule(
    Object.values(plan.actors).filter((a) => a.platform === 'android').length <= 1,
    'ANDROID_LIMIT',
    '/actors',
  );
  const ids = new Map<string, Action>();
  for (const [i, s] of plan.steps.entries()) {
    const path = '/steps/' + i;
    requireRule(!ids.has(s.id), 'DUPLICATE_STEP', path + '/id');
    requireRule(Object.hasOwn(plan.actors, s.actor), 'UNKNOWN_ACTOR', path + '/actor');
    checkAction(s, plan.actors[s.actor].platform, path);
    ids.set(s.id, s);
  }
  const steps = plan.steps.map((s, i) => ({
    ...s,
    after: s.after ?? (i ? [plan.steps[i - 1].id] : []),
    timeoutMs: s.timeoutMs ?? 10000,
  }));
  for (const [i, s] of steps.entries())
    requireRule(
      s.after.every((k) => ids.has(k)),
      'MISSING_STEP',
      '/steps/' + i + '/after',
    );
  const parents = new Map<string, Set<string>>(),
    last = new Map<string, string>();
  const levels: (typeof steps)[] = [];
  while (parents.size < steps.length) {
    const ready = steps.filter((s) => !parents.has(s.id) && s.after.every((id) => parents.has(id)));
    requireRule(ready.length, 'CYCLE', '/steps');
    for (const s of ready) {
      const deps = new Set(s.after.flatMap((id) => [id, ...parents.get(id)!]));
      const path = '/steps/' + steps.indexOf(s);
      const prior = last.get(s.actor);
      requireRule(!prior || deps.has(prior), 'ACTOR_RACE', path + '/after');
      if (s.value !== undefined)
        interpolate(s.value, (actor, key) => {
          if (actor === 'inputs')
            requireRule(Object.hasOwn(plan.inputs ?? {}, key), 'UNKNOWN_INPUT', path + '/value');
          else
            requireRule(
              deps.has(actor) && ids.get(actor)?.op === 'read' && key === 'text',
              'BAD_REFERENCE',
              path + '/value',
            );
          return '';
        });
      parents.set(s.id, deps);
      last.set(s.actor, s.id);
    }
    levels.push(ready);
  }
  const normalized = { ...plan, inputs: plan.inputs ?? {}, steps };
  const normalizedIrJson = Buffer.from(canonical(normalized));
  requireRule(normalizedIrJson.length <= 65536, 'PLAN_TOO_LARGE');
  return {
    kind: 'flow' as const,
    plan: normalized,
    levels,
    normalizedIrJson,
    planDigest: createHash('sha256').update(normalizedIrJson).digest('hex'),
  };
}
export type CompiledFlow = ReturnType<typeof compileFlow>;
export function compileAny(source: Source) {
  let parsed;
  try {
    parsed = decode(source);
  } catch (e) {
    throw e instanceof Fault ? e : new Fault('BAD_SOURCE');
  }
  if (parsed && typeof parsed === 'object' && 'version' in parsed && parsed.version === 'explore/1') {
    requireRule(!source.record && !source.replayRevision, 'AGENT_RECORD_MODE');
    return compileMission(parsed);
  }
  if (parsed && typeof parsed === 'object' && 'version' in parsed && parsed.version === '2.0') {
    requireRule(!source.record && !source.replayRevision, 'FLOW_RECORD_MODE');
    return compileFlow(parsed);
  }
  return { kind: 'checkout' as const, ...compileCheckout(parsed) };
}
export function parseFlow(yamlUtf8: string) {
  const c = compileAny({ yamlUtf8 });
  requireRule(c.kind === 'flow', 'FLOW_REQUIRED');
  return c;
}
