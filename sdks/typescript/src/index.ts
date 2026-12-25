import { spawn, ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import * as grpc from '@grpc/grpc-js';
import { Remote, Run, Event, Validation, Manifest } from './wire';
export type { Run, Event, Validation, Manifest } from './wire';

export type Source = { yamlUtf8: string } | { irJsonUtf8: Buffer };
export interface Draft {
  yamlUtf8: string;
  planDigest: string;
  provider: string;
}
export interface Exploration {
  platform?: 'web' | 'android';
  profile?: string;
  planner?: 'qwen' | 'heuristic';
  input?: string;
  caseId?: string;
  maxSteps?: number;
  expect?: { target: string; match: 'equals' | 'contains' | 'visible'; value?: string };
}
export interface Options {
  requestId?: string;
  deadlineMs?: number;
  record?: boolean;
  replayRevision?: string;
}
export function exitCode(verdict: string): number {
  const codes = new Map([
    ['PASS', 0],
    ['FAIL', 1],
    ['ERROR', 2],
    ['INCONCLUSIVE', 3],
    ['CANCELLED', 4],
  ]);
  return codes.get(verdict) ?? 2;
}
export class Runner {
  private readonly client: grpc.Client;
  private readonly headers = new grpc.Metadata();
  private constructor(
    endpoint: string,
    token: string,
    private child?: ChildProcess,
  ) {
    if (!/^127\.0\.0\.1:\d+$/.test(endpoint)) throw new Error('local endpoints only');
    this.client = new Remote(endpoint, grpc.credentials.createInsecure());
    this.headers.set('authorization', 'Bearer ' + token);
  }
  static connect(endpoint: string, token: string) {
    return new Runner(endpoint, token);
  }
  static async local(root?: string, env: NodeJS.ProcessEnv = process.env) {
    // The npm tarball preserves the same dist/ layout as a developer build.
    const override = root || env.SPECROAM_ROOT;
    const home = override ? resolve(override) : resolve(__dirname, '../../../..');
    const entry = resolve(home, 'dist/packages/runtime/server.js');
    if (!existsSync(entry)) throw new Error('SpecRoam Runner missing at ' + entry);
    const child = spawn(process.execPath, [entry, '--child'], {
      cwd: override ? home : process.cwd(),
      env,
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    try {
      const line = await lines[Symbol.asyncIterator]().next();
      if (line.done) throw new Error('Runner failed to start. Check Node.js 24+ and the error above.');
      const { endpoint, token } = JSON.parse(line.value);
      return new Runner(endpoint, token, child);
    } catch (e) {
      child.stdin.end();
      throw e;
    } finally {
      lines.close();
    }
  }
  private call<T>(method: string, arg: unknown, timeoutMs = 10000): Promise<T> {
    const fn = (this.client as unknown as Record<string, Function>)[method];
    return new Promise((ok, fail) =>
      fn.call(
        this.client,
        arg,
        this.headers,
        { deadline: Date.now() + timeoutMs },
        (err: grpc.ServiceError | null, res: T) => (err ? fail(err) : ok(res)),
      ),
    );
  }
  describe() {
    return this.call<Manifest>('describe', {});
  }
  async generate(
    text: string,
    {
      platform = 'web',
      provider = 'rules',
    }: { platform?: 'web' | 'android'; provider?: 'rules' | 'qwen' } = {},
  ) {
    if (!(await this.describe()).capabilities.includes('generate-v1'))
      throw new Error('UNSUPPORTED_GENERATOR');
    return this.call<Draft>('generate', { text, platform, provider }, 240000);
  }
  explore(goal: string, options: Exploration = {}, run: Pick<Options, 'requestId' | 'deadlineMs'> = {}) {
    const spec = { ...options, planner: options.planner ?? 'heuristic', version: 'explore/1', goal };
    return this.submit({ irJsonUtf8: Buffer.from(JSON.stringify(spec)) }, run);
  }
  validate(source: Source) {
    return this.call<Validation>('validate', source);
  }
  async submit(source: Source, opts: Options = {}) {
    const manifest = await this.describe();
    if (
      !manifest.planVersions.includes('1.0') ||
      manifest.registryVersion !== 'fixture-v1' ||
      !manifest.capabilities.includes('strict')
    )
      throw new Error('UNSUPPORTED_RUNNER');
    if (
      opts.replayRevision !== undefined &&
      (opts.record || typeof opts.replayRevision !== 'string' || !opts.replayRevision.trim())
    )
      throw new Error('INVALID_RECORD_MODE');
    if ((opts.record || opts.replayRevision) && !manifest.capabilities.includes('recording-v1'))
      throw new Error('UNSUPPORTED_RECORDING');
    const plan = { ...source, record: !!opts.record, replayRevision: opts.replayRevision ?? '' };
    const validation = await this.validate(plan);
    if (validation.errors.length) throw new Error(JSON.stringify(validation.errors));
    const { vision, version } = JSON.parse(validation.normalizedIrJson.toString('utf8'));
    const explore = version === 'explore/1';
    if (explore && !manifest.capabilities.includes('explore-v1')) throw new Error('UNSUPPORTED_AGENT');
    if (
      !opts.replayRevision &&
      vision?.enabled &&
      (!manifest.capabilities.includes('hybrid') ||
        !manifest.capabilities.includes('vision:' + vision.provider))
    )
      throw new Error('UNSUPPORTED_VISION_PROVIDER');
    const run = await this.call<Run>('start', {
      plan,
      requestId: opts.requestId ?? randomUUID(),
      mode: explore ? 'EXPLORE' : !opts.replayRevision && vision?.enabled ? 'HYBRID' : 'STRICT',
      baselineRevision: 'fixture-v1',
      environmentRef: 'local',
      deadlineMs: opts.deadlineMs ?? (explore ? 240000 : 120000),
      expectedPlanDigest: validation.planDigest,
    });
    return new Handle(this, run.runId);
  }
  submitFile(path: string, opts?: Options) {
    const bytes = readFileSync(path);
    return this.submit(
      path.endsWith('.json') ? { irJsonUtf8: bytes } : { yamlUtf8: bytes.toString('utf8') },
      opts,
    );
  }
  get(runId: string) {
    return this.call<Run>('get', { runId });
  }
  cancel(runId: string) {
    return this.call<Run>('cancel', { runId, requestId: randomUUID(), reason: 'client' });
  }
  async *watch(runId: string, afterSeq = '0'): AsyncGenerator<Event> {
    const client = this.client as grpc.Client & {
      watch: (q: unknown, m: grpc.Metadata, o: grpc.CallOptions) => grpc.ClientReadableStream<Event>;
    };
    const stream = client.watch({ runId, afterSeq }, this.headers, { deadline: Date.now() + 330000 });
    try {
      for await (const event of stream) yield event as Event;
    } finally {
      stream.cancel();
    }
  }
  async close() {
    this.client.close();
    if (this.child && this.child.exitCode === null && !this.child.signalCode) {
      const closed = once(this.child, 'exit');
      this.child.stdin?.end();
      await closed;
    }
    this.child = undefined;
  }
  async [Symbol.asyncDispose]() {
    await this.close();
  }
}
export class Handle {
  constructor(
    private runner: Runner,
    readonly runId: string,
  ) {}
  watch(afterSeq = '0') {
    return this.runner.watch(this.runId, afterSeq);
  }
  get() {
    return this.runner.get(this.runId);
  }
  cancel() {
    return this.runner.cancel(this.runId);
  }
  async wait() {
    for await (const e of this.watch()) if (e.kind === 'run.finished') break;
    return this.get();
  }
  /** Consume the entire event stream, including the verified v2 artifact when available. */
  async exploration() {
    let report: Record<string, unknown> | undefined;
    let regressionYaml: string | undefined;
    for await (const event of this.watch()) {
      if (event.kind === 'agent.report') report = JSON.parse(event.redactedPayloadJson.toString('utf8'));
      if (event.kind === 'agent.export')
        regressionYaml = JSON.parse(event.redactedPayloadJson.toString('utf8')).yaml;
    }
    const run = await this.get();
    return { run, report, regressionYaml: run.verdict === 'PASS' ? regressionYaml : undefined };
  }
  async expectPassed() {
    const r = await this.wait();
    if (r.verdict !== 'PASS') throw new Error(JSON.stringify(r));
    return r;
  }
}
