import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { Fault, requireRule } from '../compiler';
import { Action, compileFlow } from '../flow/compile';
import { createScreen, profileFor } from '../flow/screens';
import { perform } from '../flow/runtime';
import type { ManualJob } from './flows';
import { inspectFlow } from './flows';

export async function manual(job: ManualJob) {
  const actor = { platform: job.platform, profile: job.profile };
  const screen = createScreen(profileFor(actor));
  const actions: Action[] = [];
  const plan = () => ({ version: '2.0', caseId: 'manual_flow', actors: { device: actor }, steps: actions });
  let count = 0,
    busy = false;
  let timer: NodeJS.Timeout;
  const server = createServer(async (req, res) => {
    const send = (value: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + job.secret) return send({}, 403);
    if (busy) return send({ error: 'BUSY' }, 409);
    busy = true;
    clearTimeout(timer);
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const command = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (command.stop) {
        send({ done: true });
        server.close();
        return;
      }
      if (command.action) {
        requireRule(command.seq === count, 'FRAME_CHANGED');
        const { op, target, value, match } = command.action;
        const s = {
          id: 's' + (actions.length + 1),
          actor: 'device',
          op,
          ...(target ? { target } : {}),
          ...(value === undefined ? {} : { value }),
          ...(match ? { match } : {}),
        };
        compileFlow({ ...plan(), steps: [...actions, s] });
        requireRule(!value?.includes('$' + '{'), 'BAD_REFERENCE');
        count++;
        await perform(screen, s, AbortSignal.timeout(6500));
        actions.push(s);
        await sleep(180);
      }
      const marks = await screen.marks();
      const png = await screen.screenshot();
      send({
        seq: count,
        marks,
        frame: png.toString('base64'),
        draft: actions.length ? inspectFlow({ plan: plan() }) : null,
      });
    } catch (e) {
      send({ error: e instanceof Fault ? e.code : 'MANUAL_ACTION_FAILED' }, 400);
    } finally {
      busy = false;
      if (server.listening) timer = setTimeout(() => server.close(), 180000);
    }
  });
  try {
    await screen.start(AbortSignal.timeout(115000));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    requireRule(address && typeof address !== 'string', 'SESSION_MISSING');
    timer = setTimeout(() => server.close(), 180000);
    console.log('SESSION ' + address.port);
    await once(server, 'close');
    return [];
  } finally {
    if (server.listening) server.close();
    await screen.close();
  }
}
