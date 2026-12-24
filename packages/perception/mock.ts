import { PNG } from 'pngjs';
import { requireRule } from '../compiler';
import { Frame, ExtractRequest, VisionProvider, VisionRequest, LocateResult } from './types';

// The checkout fixture marks the one non-writing action in teal. This is a
// deterministic pixel detector for tests. It has no DOM, accessibility or driver input.
export function fixturePoint(frame: Frame) {
  const { data, width, height } = PNG.sync.read(frame.png);
  let x0 = width,
    y0 = height,
    x1 = -1,
    y1 = -1,
    count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (
        data[i] < 8 &&
        Math.abs(data[i + 1] - 105) < 7 &&
        Math.abs(data[i + 2] - 102) < 7 &&
        data[i + 3] === 255
      ) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        count++;
      }
    }
  }
  requireRule(count >= 150 && count >= 0.45 * (x1 - x0 + 1) * (y1 - y0 + 1), 'VISION_NO_TARGET');
  return { x: (x0 + x1 + 1) / (2 * width), y: (y0 + y1 + 1) / (2 * height) };
}

export interface MockAnswers {
  point?: (r: VisionRequest) => { x: number; y: number };
  value?: unknown;
  passed?: boolean;
  confidence?: number;
}

export class MockVisionProvider implements VisionProvider {
  readonly name = 'mock';
  readonly version = '1.0';
  constructor(private readonly answers: MockAnswers = {}) {}
  capabilities() {
    return ['locate', 'extract', 'assert'] as const;
  }
  private evidence(r: VisionRequest) {
    r.signal.throwIfAborted();
    return { frameId: r.frame.id, confidence: this.answers.confidence ?? 1 };
  }
  async locate(r: VisionRequest): Promise<LocateResult> {
    return { ...this.evidence(r), ...(this.answers.point ? this.answers.point(r) : fixturePoint(r.frame)) };
  }
  async extract<T>(r: ExtractRequest<T>) {
    return { ...this.evidence(r), value: r.decode(this.answers.value ?? 'A7') };
  }
  async assert(r: VisionRequest) {
    return { ...this.evidence(r), passed: this.answers.passed ?? true };
  }
}
