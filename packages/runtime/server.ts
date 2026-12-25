import {
  Server,
  ServerCredentials,
  status,
  ServerUnaryCall,
  sendUnaryData,
  ServerWritableStream,
} from '@grpc/grpc-js';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import { generate, Prompt } from '../flow/generate';
import { compileAny } from '../flow/compile';
import { executeAgent } from '../agent/engine';
import { executeFlow } from '../flow/runtime';
import { Fault, Source, canonical } from '../compiler';
import { Remote, Run, Event } from '../../sdks/typescript/src/wire';
import { Emit, runCase } from './engine';
import { RecordingStore } from '../recordings/store';
import { builtins } from '../perception';
const vision = builtins();
import { Injection } from './fixture';

interface Start {
  requestId: string;
  plan: Source;
  mode: string;
  expectedPlanDigest: string;
  environmentRef: string;
  baselineRevision: string;
  deadlineMs: number;
}
interface Key {
  runId: string;
}
type Cursor = Key & { afterSeq: string };
const root = resolve(process.env.SPECROAM_REPORTS || 'reports');
const token = randomBytes(32).toString('hex');
const server = new Server({ 'grpc.max_receive_message_length': 256 * 1024 });
const active = new Map<string, AbortController>();
const changes = new EventEmitter();
changes.setMaxListeners(50);
mkdirSync(root, { recursive: true });
const db = new DatabaseSync(join(root, 'runs.sqlite'));
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS runs(
    id TEXT PRIMARY KEY, request TEXT UNIQUE, hash TEXT, summary TEXT
  );
  CREATE TABLE IF NOT EXISTS events(
    id TEXT, seq INTEGER, data TEXT, PRIMARY KEY(id,seq)
  );`);
function rpc(code: status, message: string) {
  return Object.assign(new Error(message), { code });
}
function read(id: string): Run {
  const r = db.prepare('SELECT summary FROM runs WHERE id=?').get(id);
  if (!r) throw rpc(status.NOT_FOUND, 'UNKNOWN_RUN');
  return JSON.parse(String(r.summary));
}
function rows(id: string, after: string): Event[] {
  return db
    .prepare('SELECT data FROM events WHERE id=? AND seq>? ORDER BY seq')
    .all(id, BigInt(after))
    .map((r) => JSON.parse(String(r.data)));
}
function eventWriter(run: Run): Emit {
  return (kind, step, code = '', payload = {}, refs = [], operationId = '') => {
    if (kind === 'run.cleaning') run.state = 'CLEANING';
    if (kind === 'devices.ready') run.state = 'RUNNING';
    const seq = String(BigInt(run.lastSeq) + 1n);
    const event = {
      runId: run.runId,
      seq,
      actorId: step?.actor ?? '',
      stepId: step?.id ?? '',
      attempt: step ? 1 : 0,
      unixMs: String(Date.now()),
      kind,
      code,
      evidenceRefs: refs,
      operationId,
      leaseEpoch: '0',
      payload,
    };
    run.lastSeq = seq;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO events VALUES(?,?,?)').run(run.runId, BigInt(seq), JSON.stringify(event));
      db.prepare('UPDATE runs SET summary=? WHERE id=?').run(JSON.stringify(run), run.runId);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    changes.emit(run.runId);
  };
}
function start(req: Start): Run {
  if (!req.requestId || req.requestId.length > 128 || !req.plan)
    throw rpc(status.INVALID_ARGUMENT, 'INVALID_REQUEST');
  if (req.baselineRevision !== 'fixture-v1' || req.environmentRef !== 'local')
    throw rpc(status.FAILED_PRECONDITION, 'ONLY_LOCAL_FIXTURE_V1');
  if (req.deadlineMs < 1000 || req.deadlineMs > 300000) throw rpc(status.INVALID_ARGUMENT, 'DEADLINE_RANGE');
  const compiled = compileAny(req.plan);
  const config = compiled.kind === 'checkout' ? compiled.plan.vision : undefined;
  const { record = false, replayRevision = '' } = req.plan;
  if (record && replayRevision) throw rpc(status.INVALID_ARGUMENT, 'INVALID_RECORD_MODE');
  if (
    req.mode !==
    (compiled.kind === 'agent' ? 'EXPLORE' : !replayRevision && config?.enabled ? 'HYBRID' : 'STRICT')
  )
    throw rpc(status.FAILED_PRECONDITION, 'VISION_MODE_MISMATCH');
  if (compiled.planDigest !== req.expectedPlanDigest) throw rpc(status.FAILED_PRECONDITION, 'PLAN_CHANGED');
  const hash = createHash('sha256')
    .update(
      canonical({
        ...req,
        plan: compiled.planDigest,
        ...(record ? { record } : {}),
        ...(replayRevision ? { replayRevision } : {}),
      }),
    )
    .digest('hex');
  const existing = db.prepare('SELECT id,hash FROM runs WHERE request=?').get(req.requestId);
  if (existing) {
    if (existing.hash !== hash) throw rpc(status.ALREADY_EXISTS, 'REQUEST_CONFLICT');
    return read(String(existing.id));
  }
  if (active.size) throw rpc(status.RESOURCE_EXHAUSTED, 'RUNNER_BUSY');
  const library = record || replayRevision ? new RecordingStore(root) : undefined;
  const recording =
    compiled.kind !== 'checkout'
      ? undefined
      : library?.open(
          compiled,
          replayRevision,
          !!replayRevision && process.env.SPECROAM_VERIFY_REVISION === replayRevision,
        );
  const provider = replayRevision ? undefined : vision.create(config);
  const run: Run = {
    runId: randomUUID(),
    planDigest: compiled.planDigest,
    state: 'RESERVING',
    verdict: '',
    code: '',
    lastSeq: '0',
  };
  const won = db
    .prepare('INSERT INTO runs VALUES(?,?,?,?) ON CONFLICT(request) DO NOTHING')
    .run(run.runId, req.requestId, hash, JSON.stringify(run));
  if (!won.changes) {
    const owner = db.prepare('SELECT id,hash FROM runs WHERE request=?').get(req.requestId)!;
    if (owner.hash !== hash) throw rpc(status.ALREADY_EXISTS, 'REQUEST_CONFLICT');
    return read(String(owner.id));
  }
  const emit = eventWriter(run);
  emit('run.accepted', undefined, '', { mode: req.mode, planDigest: run.planDigest });
  if (recording)
    emit(recording.strict ? 'replay.started' : 'recording.started', undefined, '', {
      revision: recording.revision,
      layout: process.env.SPECROAM_LAYOUT || 'normal',
    });
  const cancel = new AbortController();
  cancel.signal.addEventListener(
    'abort',
    () => {
      if (run.state !== 'CLEANING') {
        run.state = 'CANCELLING';
        emit('run.cancelling', undefined, (cancel.signal.reason as Fault).code);
      }
    },
    { once: true },
  );
  active.set(run.runId, cancel);
  const timer = setTimeout(() => cancel.abort(new Fault('RUN_TIMEOUT')), req.deadlineMs);
  const dir = join(root, run.runId);
  setImmediate(async () => {
    let result;
    try {
      result =
        compiled.kind === 'agent'
          ? await executeAgent(compiled, dir, cancel.signal, emit)
          : compiled.kind === 'flow'
            ? await executeFlow(compiled, dir, cancel.signal, emit)
            : await runCase(
                compiled,
                dir,
                cancel.signal,
                emit,
                (process.env.SPECROAM_INJECT || 'none') as Injection,
                provider,
                recording,
              );
    } catch {
      result = { verdict: 'ERROR', code: 'RUNNER_ERROR' };
    }
    clearTimeout(timer);
    if (cancel.signal.aborted && result.verdict === 'PASS') {
      const reason = cancel.signal.reason as Fault;
      result = { verdict: reason.verdict, code: reason.code };
    }
    if (compiled.kind === 'checkout' && record && recording && library && result.verdict === 'PASS') {
      try {
        const draft = library.save(compiled, recording, run.runId, process.env.SPECROAM_LAYOUT || 'normal');
        emit('recording.draft', undefined, '', {
          id: draft.id,
          number: draft.number,
          bindings: draft.bindings,
        });
      } catch (e) {
        result = { verdict: 'ERROR', code: e instanceof Fault ? e.code : 'RECORDING_ERROR' };
      }
    }
    Object.assign(run, result, { state: 'FINISHED' });
    active.delete(run.runId);
    emit('run.finished', undefined, result.code, result);
    try {
      writeFileSync(join(dir, 'result.json'), JSON.stringify({ run, events: rows(run.runId, '0') }, null, 2));
    } catch (e) {
      console.error('Export failed', e);
    }
    if (closing) shutdown();
  });
  return { ...run };
}
function authorize(call: { metadata: { get(k: string): unknown[] } }) {
  if (call.metadata.get('authorization')[0] !== 'Bearer ' + token)
    throw rpc(status.UNAUTHENTICATED, 'AUTH_REQUIRED');
}
function asError(error: unknown) {
  if (error instanceof Fault) return rpc(status.INVALID_ARGUMENT, error.code + ' ' + error.path);
  return error instanceof Error && 'code' in error && typeof error.code === 'number'
    ? rpc(error.code, error.message)
    : rpc(status.INTERNAL, 'RUNNER_ERROR');
}
function unary<A, B>(fn: (arg: A) => B) {
  return (call: ServerUnaryCall<A, B>, cb: sendUnaryData<B>) => {
    try {
      authorize(call);
      cb(null, fn(call.request));
    } catch (e) {
      cb(asError(e));
    }
  };
}
server.addService(Remote.service, {
  describe: unary(() => ({
    runnerVersion: require('../../../package.json').version,
    registryVersion: 'fixture-v1',
    planVersions: ['1.0', '2.0', 'explore/1'],
    capabilities: [
      'web',
      'android',
      'api',
      'strict',
      'checkout',
      'flow-v2',
      'explore-v1',
      'generate-v1',
      'hybrid',
      'vision-fallback',
      'vision-cache',
      'recording-v1',
      ...vision.names().map((name) => 'vision:' + name),
    ],
  })),
  generate(call: ServerUnaryCall<Prompt, unknown>, cb: sendUnaryData<unknown>) {
    try {
      authorize(call);
      const { text, platform, provider } = call.request;
      generate({ text, platform: platform || 'web', provider: provider || 'rules' }).then(
        (r) => cb(null, r),
        (e) => cb(asError(e)),
      );
    } catch (e) {
      cb(asError(e));
    }
  },
  validate: unary((arg: Source) => {
    try {
      const checked = compileAny(arg);
      const { normalizedIrJson, planDigest } = checked;
      if (checked.kind === 'checkout' && !arg.replayRevision) vision.create(checked.plan.vision);
      return { errors: [], normalizedIrJson, planDigest };
    } catch (e) {
      if (e instanceof Fault) return { errors: [{ code: e.code, message: e.message, path: e.path }] };
      throw e;
    }
  }),
  start: unary(start),
  get: unary((k: Key) => read(k.runId)),
  cancel: unary((k: Key) => {
    if (!active.has(k.runId) && read(k.runId).state !== 'FINISHED')
      throw rpc(status.FAILED_PRECONDITION, 'CANCEL_AT_OWNER');
    active.get(k.runId)?.abort(new Fault('CANCELLED', '', 'CANCELLED'));
    return read(k.runId);
  }),
  watch(call: ServerWritableStream<Cursor, Event>) {
    const id = call.request.runId;
    let cursor = call.request.afterSeq;
    let poll: NodeJS.Timeout | undefined;
    const remove = () => {
      changes.off(id, send);
      clearInterval(poll);
    };
    function send() {
      try {
        for (const e of rows(id, cursor)) {
          const { payload, ...event } = e as Event & { payload: unknown };
          call.write({ ...event, redactedPayloadJson: Buffer.from(JSON.stringify(payload)) });
          cursor = e.seq;
        }
        if (read(id).state === 'FINISHED') {
          remove();
          call.end();
        }
      } catch (e) {
        remove();
        call.emit('error', asError(e));
      }
    }
    try {
      authorize(call);
      if (BigInt(cursor) > BigInt(read(id).lastSeq)) throw rpc(status.OUT_OF_RANGE, 'BAD_CURSOR');
      changes.on(id, send);
      // A second SDK process can reattach to an existing request through the shared database.
      if (!active.has(id)) poll = setInterval(send, 250);
      call.once('cancelled', remove);
      send();
    } catch (e) {
      call.emit('error', asError(e));
    }
  },
});
let closing = false;
function shutdown() {
  closing = true;
  for (const c of active.values()) c.abort(new Fault('CANCELLED', '', 'CANCELLED'));
  if (!active.size)
    server.tryShutdown(() => {
      db.close();
      process.exit(0);
    });
}
server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (e, port) => {
  if (e) throw e;
  console.log(JSON.stringify({ endpoint: '127.0.0.1:' + port, token }));
  if (process.argv.includes('--child')) {
    process.stdin.resume();
    process.stdin.once('end', shutdown);
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
});
