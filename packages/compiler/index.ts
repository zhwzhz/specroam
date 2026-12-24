import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Ajv2020 } from 'ajv/dist/2020';
import { parseDocument, isAlias, visit } from 'yaml';
import type { VisionConfig } from '../perception/types';

export interface Inputs {
  tenant: string;
  sku: string;
  currency: string;
  minor: string;
}
export interface Actor {
  platform: 'android' | 'web' | 'api';
  locale: string;
  profile: string;
}
export interface Step {
  id: string;
  actor: string;
  op: string;
  reads: string[];
  intent: string;
  after: string[];
  effect: string;
  timeoutMs: number;
  verifiesBy: string[];
}
export interface Plan {
  vision?: VisionConfig;
  caseId: string;
  version: string;
  inputs: Inputs;
  intentLocale: string;
  reportLocale: string;
  actors: Record<string, Actor>;
  steps: Step[];
}
export interface Source {
  record?: boolean;
  replayRevision?: string;
  yamlUtf8?: string;
  irJsonUtf8?: Buffer;
}
export class Fault extends Error {
  constructor(
    readonly code: string,
    readonly path = '',
    readonly verdict = 'ERROR',
    message = code,
  ) {
    super(message);
  }
}
export function requireRule(value: unknown, code: string, path = ''): asserts value {
  if (!value) throw new Fault(code, path);
}
const schema = JSON.parse(readFileSync(resolve(__dirname, '../../../contracts/plan.schema.json'), 'utf8'));
const validate = new Ajv2020({ strict: true }).compile<Plan>(schema);
const inputKeys = ['inputs.tenant', 'inputs.sku', 'inputs.minor', 'inputs.currency'];
interface Rule {
  role: string;
  op: string;
  effect: string;
  reads: string[];
}
const nodes = new Map<string, Rule>([
  ['locate', { role: 'buyer', op: 'ui.prepare', effect: 'navigate', reads: ['inputs.sku'] }],
  ['submit', { role: 'buyer', op: 'order.submit', effect: 'write', reads: inputKeys }],
  ['shop', { role: 'seller', op: 'ui.order', effect: 'read', reads: ['submit.orderId'] }],
  ['ledger', { role: 'audit', op: 'api.order', effect: 'read', reads: ['submit.orderId', 'inputs.tenant'] }],
  [
    'compare',
    {
      role: 'audit',
      op: 'assert.order',
      effect: 'assert',
      reads: ['submit.orderId', 'submit.operationId', 'shop.order', 'ledger.order', ...inputKeys],
    },
  ],
]);
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function decode(source: Source): unknown {
  const json = source.irJsonUtf8;
  requireRule((source.yamlUtf8 !== undefined) !== (json !== undefined), 'ONE_SOURCE');
  const text = json !== undefined ? new TextDecoder('utf-8', { fatal: true }).decode(json) : source.yamlUtf8!;
  requireRule(Buffer.byteLength(text) <= 65536, 'PLAN_TOO_LARGE');
  if (json !== undefined) JSON.parse(text);
  const doc = parseDocument(text, { uniqueKeys: true, stringKeys: true });
  requireRule(!doc.errors.length && !doc.warnings.length, 'BAD_YAML');
  visit(doc, (_, n, path) => {
    requireRule(
      path.length <= 14 && !isAlias(n) && !(n && typeof n === 'object' && 'tag' in n && n.tag),
      'BAD_YAML',
    );
  });
  return doc.toJS({ maxAliasCount: 0 });
}
export function compile(source: Source) {
  let obj: unknown;
  try {
    obj = decode(source);
  } catch (e) {
    throw e instanceof Fault ? e : new Fault('BAD_SOURCE');
  }
  return compileCheckout(obj);
}
export function compileCheckout(obj: unknown) {
  requireRule(
    obj && typeof obj === 'object' && 'steps' in obj && Array.isArray(obj.steps),
    'SCHEMA',
    '/steps',
  );
  const ids = new Set<string>();
  for (const [i, s] of obj.steps.entries()) {
    const path = '/steps/' + i;
    requireRule(s && typeof s === 'object', 'SCHEMA', path);
    requireRule(!ids.has(s.id), 'DUPLICATE_STEP', path + '/id');
    ids.add(s.id);
    const rule = nodes.get(s.id);
    requireRule(rule && s.op === rule.op, 'UNKNOWN_OP', path + '/op');
    if (!('effect' in s)) s.effect = rule.effect;
    if (!('timeoutMs' in s)) s.timeoutMs = 10000;
    if (!('verifiesBy' in s)) s.verifiesBy = [];
  }
  if (!validate(obj)) throw new Fault('SCHEMA', validate.errors?.[0].instancePath);
  const plan = obj;
  requireRule(ids.size === nodes.size, 'TEMPLATE', '/steps');
  const { buyer, seller, audit } = plan.actors;
  requireRule(
    Object.keys(plan.actors).length === 3 &&
      ['android', 'web'].includes(buyer?.platform) &&
      seller?.platform === 'web' &&
      audit?.platform === 'api',
    'CAPABILITY',
    '/actors',
  );
  requireRule(
    buyer.locale === 'ja-JP' &&
      seller.locale === 'en-US' &&
      audit.locale === 'en-US' &&
      buyer.profile === 'buyer_demo' &&
      seller.profile === 'shop_demo' &&
      audit.profile === 'audit_readonly',
    'PROFILE_MISMATCH',
    '/actors',
  );
  for (const [i, s] of plan.steps.entries()) {
    const rule = nodes.get(s.id)!;
    const path = '/steps/' + i;
    requireRule(s.actor === rule.role, 'ROLE_MISMATCH', path + '/actor');
    requireRule(s.effect === rule.effect, 'EFFECT', path + '/effect');
    requireRule(
      s.after.every((id) => ids.has(id)),
      'MISSING_STEP',
      path + '/after',
    );
    requireRule(
      s.reads.length === rule.reads.length && rule.reads.every((key) => s.reads.includes(key)),
      'READ_SET',
      path + '/reads',
    );
    requireRule(
      canonical(s.verifiesBy) === canonical(s.id === 'submit' ? ['compare'] : []),
      'NO_PROOF',
      path + '/verifiesBy',
    );
  }
  const seen = new Map<string, Set<string>>();
  const levels: Step[][] = [];
  while (seen.size < ids.size) {
    const ready = plan.steps.filter((s) => !seen.has(s.id) && s.after.every((p) => seen.has(p)));
    requireRule(ready.length, 'CYCLE', '/steps');
    for (const step of ready) {
      const parents = new Set(step.after.flatMap((k) => [k, ...seen.get(k)!]));
      for (const ref of step.reads) {
        const [owner] = ref.split('.');
        requireRule(owner === 'inputs' || parents.has(owner), 'MISSING_DEPENDENCY', step.id);
      }
      if (step.id === 'submit') requireRule(parents.has('locate'), 'NO_PREVIEW', step.id);
      seen.set(step.id, parents);
    }
    levels.push(ready);
  }
  const normalizedIrJson = Buffer.from(canonical(plan));
  const planDigest = createHash('sha256').update(normalizedIrJson).digest('hex');
  return { plan, levels, normalizedIrJson, planDigest };
}
export type Compiled = ReturnType<typeof compile>;
