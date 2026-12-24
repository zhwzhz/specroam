import { Fault, requireRule } from '../compiler';
import { coordinate, confidence } from './validation';
import { Evidence, Frame, VisionConfig, VisionOperation, VisionProvider, VisionRequest } from './types';

export interface VisionTrace {
  operation: VisionOperation;
  platform: Frame['platform'];
  role: Frame['role'];
  provider: string;
  version: string;
  model?: string;
  frameId: string;
  durationMs: number;
  confidence?: number;
  usage?: Evidence['usage'];
  code: string;
}

// All plugins, including operator-supplied ones, share the same time and trust boundary.
export class VisionSession {
  constructor(
    private provider: VisionProvider,
    private config: VisionConfig,
    private record: (trace: VisionTrace) => void,
  ) {}
  private async invoke<T extends Evidence>(
    operation: VisionOperation,
    request: VisionRequest,
    run: (r: VisionRequest) => Promise<T>,
    check: (r: T) => void,
  ): Promise<T> {
    const { frame } = request;
    const timeout = AbortSignal.timeout(this.config.timeoutMs ?? 8000);
    const signal = AbortSignal.any([request.signal, timeout]);
    const start = performance.now();
    const trace: VisionTrace = {
      operation,
      platform: frame.platform,
      role: frame.role,
      provider: this.provider.name,
      version: this.provider.version,
      model: this.config.model,
      frameId: frame.id,
      durationMs: 0,
      code: 'OK',
    };
    let interrupt: () => void = () => {};
    try {
      signal.throwIfAborted();
      const aborted = new Promise<never>((_, reject) => {
        interrupt = () => reject(signal.reason);
        signal.addEventListener('abort', interrupt, { once: true });
      });
      const result = await Promise.race([
        run({ ...request, frame: Object.freeze({ ...frame, png: Buffer.from(frame.png) }), signal }),
        aborted,
      ]);
      signal.throwIfAborted();
      requireRule(result?.frameId === frame.id, 'VISION_STALE_FRAME');
      confidence(result.confidence);
      trace.confidence = result.confidence;
      if (
        result.usage &&
        Number.isSafeInteger(result.usage.input) &&
        Number.isSafeInteger(result.usage.output)
      )
        trace.usage = { input: result.usage.input, output: result.usage.output };
      requireRule(result.confidence >= (this.config.confidenceThreshold ?? 0.9), 'VISION_LOW_CONFIDENCE');
      check(result);
      return result;
    } catch (e) {
      const err = request.signal.aborted
        ? request.signal.reason
        : timeout.aborted
          ? new Fault('VISION_TIMEOUT')
          : e instanceof Fault
            ? e
            : new Fault('VISION_PLUGIN_ERROR');
      trace.code = err instanceof Fault ? err.code : 'VISION_INTERRUPTED';
      throw err;
    } finally {
      signal.removeEventListener('abort', interrupt);
      trace.durationMs = Math.round(performance.now() - start);
      this.record(trace);
    }
  }
  locate(request: VisionRequest) {
    return this.invoke(
      'locate',
      request,
      (r) => this.provider.locate(r),
      (p) => {
        coordinate(p.x);
        coordinate(p.y);
      },
    );
  }
  extract<T>(request: VisionRequest, decode: (raw: unknown) => T) {
    return this.invoke(
      'extract',
      request,
      (r) => this.provider.extract({ ...r, decode }),
      () => {},
    );
  }
  assert(request: VisionRequest) {
    return this.invoke(
      'assert',
      request,
      (r) => this.provider.assert(r),
      (a) => requireRule(typeof a.passed === 'boolean', 'VISION_BAD_RESPONSE'),
    );
  }
}
