import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { Runner } from '../../sdks/typescript/src';
import { requireRule, decode } from '../compiler';
import { home, summary, uuid } from './workflow';
import { parseFlow, Platform } from '../flow/compile';
import { profileFor } from '../flow/screens';

export type FlowJob = { action: 'flow'; platform: Platform; id: string; digest: string };
export type ManualJob = { action: 'manual'; platform: Platform; profile: string; secret: string };
const cases = join(home, 'cases'),
  tasks = join(home, '.jobs');
export function inspectFlow(body: { yaml?: string; plan?: unknown }) {
  const yaml = body.yaml ?? stringify(body.plan, { lineWidth: 0 });
  requireRule(typeof yaml === 'string', 'BAD_YAML');
  const c = parseFlow(yaml);
  const platforms = [...new Set(c.plan.steps.map((s) => c.plan.actors[s.actor].platform))];
  return {
    yaml,
    plan: decode({ yamlUtf8: yaml }),
    digest: c.planDigest,
    layers: c.levels.map((g) => g.map((s) => s.id)),
    platforms,
  };
}
export function listCases() {
  mkdirSync(cases, { recursive: true });
  const items = [];
  for (const name of readdirSync(cases)) {
    if (!uuid.test(name.slice(0, -5)) || !name.endsWith('.yaml')) continue;
    try {
      const c = parseFlow(readFileSync(join(cases, name), 'utf8'));
      items.push({ id: name.slice(0, -5), name: c.plan.caseId, steps: c.plan.steps.length });
    } catch {}
  }
  return items;
}
export function loadCase(id: string) {
  if (id === 'web' || id === 'cross')
    return inspectFlow({ yaml: readFileSync('examples/flow.' + id + '.yaml', 'utf8') });
  requireRule(uuid.test(id), 'BAD_CASE');
  return inspectFlow({ yaml: readFileSync(join(cases, id + '.yaml'), 'utf8') });
}
export function saveCase(yaml: string) {
  const { plan } = parseFlow(yaml);
  const id = randomUUID();
  mkdirSync(cases, { recursive: true });
  writeFileSync(join(cases, id + '.yaml'), yaml, { flag: 'wx' });
  return { id, name: plan.caseId, steps: plan.steps.length };
}
export function prepareFlow(yaml: string, digest: string): FlowJob {
  const c = parseFlow(yaml);
  requireRule(digest === c.planDigest, 'PLAN_CHANGED');
  const actors = c.plan.steps.map((s) => c.plan.actors[s.actor]);
  for (const a of actors) profileFor(a);
  const id = randomUUID();
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(tasks, id + '.yaml'), yaml, { flag: 'wx' });
  return {
    action: 'flow',
    id,
    digest,
    platform: actors.some((a) => a.platform === 'android') ? 'android' : 'web',
  };
}
export async function runFlowJob(job: FlowJob, progress: (e: Record<string, unknown>) => void) {
  requireRule(uuid.test(job.id), 'INVALID_JOB');
  const yamlUtf8 = readFileSync(join(tasks, job.id + '.yaml'), 'utf8');
  requireRule(parseFlow(yamlUtf8).planDigest === job.digest, 'PLAN_CHANGED');
  await using runner = await Runner.local(process.cwd(), { ...process.env, SPECROAM_REPORTS: home });
  const handle = await runner.submit({ yamlUtf8 }, { deadlineMs: 240000 });
  for await (const e of handle.watch()) progress({ id: handle.runId, step: e.stepId, kind: e.kind });
  return [summary(handle.runId)];
}
