export type VisionOperation = 'locate' | 'extract' | 'assert';
export interface VisionConfig {
  enabled: boolean;
  strategy?: 'always' | 'fallback';
  cache?: { enabled: boolean; ttlMs?: number };
  grounding?: 'normalized' | 'qwen';
  provider?: string;
  model?: string;
  confidenceThreshold?: number;
  timeoutMs?: number;
}
export interface Frame {
  readonly id: string;
  readonly png: Buffer;
  readonly width: number;
  readonly height: number;
  readonly platform: 'web' | 'android';
  readonly role: 'buyer' | 'seller';
}
export interface VisionRequest {
  readonly frame: Frame;
  readonly prompt: string;
  readonly signal: AbortSignal;
}
export interface ExtractRequest<T> extends VisionRequest {
  decode: (raw: unknown) => T;
}
export interface Evidence {
  frameId: string;
  confidence: number;
  usage?: { input: number; output: number };
}
// Both coordinates are normalized to [0,1) in the supplied screenshot.
export interface LocateResult extends Evidence {
  x: number;
  y: number;
}
export interface ExtractResult<T> extends Evidence {
  value: T;
}
export interface AssertResult extends Evidence {
  passed: boolean;
}

export interface VisionProvider {
  readonly name: string;
  readonly version: string;
  capabilities(): readonly VisionOperation[];
  locate(request: VisionRequest): Promise<LocateResult>;
  extract<T>(request: ExtractRequest<T>): Promise<ExtractResult<T>>;
  assert(request: VisionRequest): Promise<AssertResult>;
}
export type ProviderFactory = (config: Readonly<VisionConfig>) => VisionProvider;
