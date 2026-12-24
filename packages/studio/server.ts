import { createServer, IncomingMessage } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Fault, requireRule } from '../compiler';
import { store, runs, home, readRun, review, Job, validateJob } from './workflow';

import { FlowJob, ManualJob, inspectFlow, listCases, loadCase, saveCase, prepareFlow } from './flows';
import { generate } from '../flow/generate';
import { prepareAgent, AgentJob, stopAgent } from './agent';
import { profileFor } from '../flow/screens';
const root = resolve('studio');
const key = randomBytes(24).toString('hex');
const port = Number(process.env.SPECROAM_STUDIO_PORT || 4816);
const base = 'http://127.0.0.1:' + port;
const modelReady =
  existsSync('.local/vlm/mmproj-Qwen3VL-2B-Instruct-F16.gguf') &&
  existsSync('.local/vlm/bin/llama-server.exe') &&
  existsSync('.local/vlm/Qwen3VL-2B-Instruct-Q4_K_M.gguf');
interface Activity {
  id: string;
  action: string;
  platform: string;
  active: boolean;
  started: number;
  stage: string;
  trace?: { step: string; op: string; target: string }[];
  progress?: { kind: string; step: string; negative: boolean; op?: string; target?: string };
  stopping?: boolean;
  error?: string;
  finished?: number;
  rows?: unknown;
}
let activity: Activity | undefined;
let capture: { id: string; secret: string; port: number } | undefined;
let generating = false;
function launch(job: Job | FlowJob | ManualJob | AgentJob) {
  if (job.action !== 'flow' && job.action !== 'manual' && job.action !== 'agent') validateJob(job);
  const android = job.platform === 'android';
  const live = job.action === 'record' && job.model === 'qwen';
  if (live) requireRule(modelReady, 'VLM_NOT_INSTALLED');
  const file = live || android ? 'powershell.exe' : process.execPath;
  const args = live
    ? ['-NoProfile', '-File', 'scripts/live.ps1', '-StudioJob', ...(android ? [] : ['-WebOnly'])]
    : android
      ? ['-NoProfile', '-File', 'scripts/accept.ps1', '-Suite', 'studio']
      : ['dist/packages/studio/job.js'];
  const task: Activity = {
    id: job.action === 'agent' ? job.id : randomUUID(),
    action: job.action,
    platform: job.platform,
    active: true,
    started: Date.now(),
    stage: live ? '加载本地视觉模型' : android ? '准备 Android 设备' : '启动本地运行器',
  };
  activity = task;
  const child = spawn(file, args, {
    env: {
      ...process.env,
      SPECROAM_STUDIO_JOB: JSON.stringify(job),
      SPECROAM_STUDIO_DIR: home,
      SPECROAM_VISION_PLUGIN: '',
      VISION_API_KEY: '',
      VISION_BASE_URL: '',
      SPECROAM_VERIFY_REVISION: '',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const consume = (line: string) => {
    try {
      if (job.action === 'manual' && /^SESSION [0-9]+$/.test(line)) {
        capture = { id: task.id, secret: job.secret, port: Number(line.slice(8)) };
        task.stage = '录制中';
      }
      if (line.startsWith('EVENT ')) {
        const event = JSON.parse(line.slice(6));
        task.progress = event;
        if (job.action === 'agent') {
          if (event.kind === 'agent.decision')
            (task.trace ??= []).push({ step: event.step, op: event.op, target: event.target });
          if (event.kind === 'agent.started')
            task.stage = job.mission.planner === 'qwen' ? '加载 Qwen 模型' : '启动探索';
          if (event.kind === 'agent.observed') task.stage = '观察页面并选择动作';
          if (event.kind === 'agent.replay.started') task.stage = '在新会话中回放';
          if (event.kind === 'agent.report') task.stage = '整理探索报告';
        } else task.stage = '执行测试';
      }
      if (line.startsWith('RESULT ')) task.rows = JSON.parse(line.slice(7));
      if (line.startsWith('FAILED '))
        task.error = line
          .slice(7)
          .replace(/[^A-Za-z0-9_ .:-]/g, '')
          .slice(0, 120);
      if (line.includes('Waiting for SpecRoam28')) task.stage = '等待 Android 模拟器';
    } catch {
      task.error = 'WORKER_OUTPUT';
    }
  };
  for (const output of [child.stdout, child.stderr]) createInterface({ input: output }).on('line', consume);
  child.on('error', () => {
    task.error = 'LAUNCH_ERROR';
  });
  child.on('close', (code) => {
    if (capture?.id === task.id) capture = undefined;
    task.active = false;
    task.finished = Date.now();
    if (code !== 0 || !task.rows) task.error ??= 'WORKER_FAILED';
    task.stage = task.error ? '执行失败' : '执行完成';
  });
  return task;
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const part of req) {
    total += part.length;
    requireRule(total <= 160 * 1024, 'REQUEST_LIMIT');
    chunks.push(part);
  }
  const data = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(data);
  } catch {
    throw new Fault('INVALID_REQUEST');
  }
}
const http = createServer(async (req, res) => {
  const send = (value: unknown, status = 200, mime = 'application/json') => {
    res.writeHead(status, {
      'Content-Type': mime + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    });
    res.end(mime === 'application/json' ? JSON.stringify(value) : value);
  };
  try {
    requireRule(req.headers.host === '127.0.0.1:' + port, 'HOST_DENIED');
    if (req.headers.origin) requireRule(req.headers.origin === base, 'ORIGIN_DENIED');
    const path = new URL(req.url || '/', base).pathname;
    if (req.method === 'GET') {
      if (/^\/icons\/[a-z0-9-]+\.svg$/.test(path))
        return send(readFileSync(join('node_modules/lucide-static', path.slice(1))), 200, 'image/svg+xml');
      if (path === '/specroam.svg')
        return send(readFileSync(join('docs', 'brand', 'specroam.svg')), 200, 'image/svg+xml');
      if (path === '/')
        return send(
          readFileSync(join(root, 'index.html'), 'utf8').replace('__SESSION__', key),
          200,
          'text/html',
        );
      if (['/app.js', '/style.css', '/flow.js', '/flow.css', '/agent.js', '/agent.css'].includes(path))
        return send(
          readFileSync(join(root, path.slice(1))),
          200,
          path.endsWith('js') ? 'text/javascript' : 'text/css',
        );
      if (path === '/api/flows') return send(listCases());
      const file = path.match(/^\/api\/flows\/([a-z0-9-]+)$/);
      if (file) return send(loadCase(file[1]));
      if (path === '/api/state')
        return send({
          runs: runs(),
          revisions: store.list(),
          history: store.history(),
          activity,
          recorder: capture?.id,
          modelReady,
        });
      const item = path.match(/^\/api\/run\/([a-f0-9-]{36})$/);
      if (item) return send(readRun(item[1]));
      const image = path.match(
        /^\/api\/shot\/([a-f0-9-]{36})\/(preview|receipt|seller|vision-buyer|vision-seller|flow-[0-9]{1,2}|agent-(?:[0-9]{1,2}|replay))\.png$/,
      );
      if (image) return send(readFileSync(join(home, image[1], image[2] + '.png')), 200, 'image/png');
    }
    if (req.method === 'POST') {
      if (
        req.headers.origin !== base ||
        req.headers['x-specroam-session'] !== key ||
        !req.headers['content-type']?.startsWith('application/json')
      )
        return send({ error: 'FORBIDDEN' }, 403);
      const request = await body(req);
      requireRule(request && typeof request === 'object' && !Array.isArray(request), 'INVALID_REQUEST');
      if (path === '/api/flows/interact') {
        requireRule(capture && activity?.active && request.id === capture.id, 'SESSION_MISSING');
        const r = await fetch('http://127.0.0.1:' + capture.port, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
          headers: { authorization: 'Bearer ' + capture.secret, 'content-type': 'application/json' },
          body: JSON.stringify(request),
        });
        return send(await r.json(), r.status);
      }
      if (path === '/api/flows/check') return send(inspectFlow(request));
      if (path === '/api/flows/save') return send(saveCase(request.yaml));
      if (path === '/api/agent/stop') {
        requireRule(
          activity?.active && activity.action === 'agent' && activity.id === request.id,
          'INVALID_JOB',
        );
        stopAgent(activity.id);
        activity.stopping = true;
        return send({ ok: true });
      }
      if (activity?.active || generating) return send({ error: 'BUSY' }, 409);
      if (path === '/api/agent') {
        const job = prepareAgent(request);
        requireRule(job.mission.planner !== 'qwen' || modelReady, 'VLM_NOT_INSTALLED');
        return send(launch(job), 202);
      }
      if (path === '/api/flows/generate') {
        generating = true;
        try {
          const draft = await generate(request);
          return send({ ...inspectFlow({ yaml: draft.yamlUtf8 }), provider: draft.provider });
        } finally {
          generating = false;
        }
      }
      if (path === '/api/flows/run') return send(launch(prepareFlow(request.yaml, request.digest)), 202);
      if (path === '/api/flows/manual') {
        const { platform, profile = 'demo' } = request;
        requireRule(
          ['web', 'android'].includes(platform) &&
            typeof profile === 'string' &&
            /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(profile),
          'BAD_PROFILE',
        );
        profileFor({ platform, profile });
        return send(
          launch({ action: 'manual', platform, profile, secret: randomBytes(24).toString('hex') }),
          202,
        );
      }
      if (path === '/api/jobs') {
        const { action, layout, platform, model, id } = request;
        requireRule(['record', 'verify', 'replay'].includes(action), 'INVALID_JOB');
        return send(launch({ action, layout, platform, model, id }), 202);
      }
      if (path === '/api/review') {
        const { id, action, expected } = request;
        requireRule(
          ['approve', 'rollback', 'reject'].includes(action) &&
            typeof id === 'string' &&
            typeof expected === 'string',
          'INVALID_REQUEST',
        );
        return send(review(id, action, expected));
      }
    }
    return send({ error: 'NOT_FOUND' }, 404);
  } catch (e) {
    if (e instanceof Fault)
      return send({ error: e.code, path: e.path }, e.code === 'REVISION_CONFLICT' ? 409 : 400);
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return send({ error: 'NOT_FOUND' }, 404);
    return send({ error: 'STUDIO_ERROR' }, 500);
  }
});
http.listen(port, '127.0.0.1', () => console.log('SpecRoam Studio ' + base));
