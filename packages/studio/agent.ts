import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Runner } from '../../sdks/typescript/src';
import { compileMission, Mission } from '../agent/mission';
import { policy } from '../agent/policy';
import { profileFor } from '../flow/screens';
import { requireRule } from '../compiler';
import { home, summary, uuid } from './workflow';

export type AgentJob = { action: 'agent'; platform: Mission['platform']; mission: Mission; id: string };
export function prepareAgent(raw: unknown): AgentJob {
  const { plan } = compileMission(raw);
  policy(plan, profileFor(plan));
  return { action: 'agent', platform: plan.platform, mission: plan, id: randomUUID() };
}
function marker(id: string) {
  requireRule(uuid.test(id), 'INVALID_JOB');
  return join(home, '.jobs', id + '.stop');
}
export function stopAgent(id: string) {
  mkdirSync(join(home, '.jobs'), { recursive: true });
  writeFileSync(marker(id), 'cancel');
}
export async function runAgent(job: AgentJob, progress: (value: unknown) => void) {
  const path = marker(job.id);
  if (existsSync(path)) throw new Error('CANCELLED');
  await using runner = await Runner.local(process.cwd(), { ...process.env, SPECROAM_REPORTS: home });
  const h = await runner.submit(
    { irJsonUtf8: Buffer.from(JSON.stringify(job.mission)) },
    { deadlineMs: 240000 },
  );
  let sent = false;
  const poll = setInterval(() => {
    if (!sent && existsSync(path)) {
      sent = true;
      h.cancel().catch(() => {
        sent = false;
      });
    }
  }, 250);
  try {
    for await (const e of h.watch()) {
      const payload = JSON.parse(e.redactedPayloadJson.toString());
      progress({
        id: h.runId,
        kind: e.kind,
        step: e.stepId,
        ...(e.kind === 'agent.decision' ? { op: payload.op, target: payload.target } : {}),
      });
    }
    return [summary(h.runId)];
  } finally {
    clearInterval(poll);
  }
}
