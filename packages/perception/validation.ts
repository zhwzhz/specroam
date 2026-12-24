import { requireRule } from '../compiler';

export function confidence(n: unknown): asserts n is number {
  requireRule(typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1, 'VISION_BAD_RESPONSE');
}
export function coordinate(n: unknown): asserts n is number {
  requireRule(typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1, 'VISION_BOUNDS');
}
