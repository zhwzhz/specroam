import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Fault, requireRule, Step, Plan } from '../compiler';
import {
  captureFrame,
  checkFresh,
  Frame,
  VisionConfig,
  VisionProvider,
  VisionSession,
  LocationCache,
  lookupFor,
  Lookup,
  Position,
} from '../perception';
import { defaults, SelectorSession, validKey, Slot } from '../recordings/store';
import type { Emit } from './engine';

export type Candidate = Position & { frame: Frame; cached: boolean; lookup?: Lookup };
export interface Guide {
  key: string;
  observe(key: string, source: 'selector' | 'provider' | 'cache'): void;
  fallback: boolean;
  primary(found: boolean): void;
  target(png: Buffer, signal: AbortSignal): Promise<Candidate>;
  verify(c: Candidate, png: Buffer, signal: AbortSignal): void;
  reject(c: Candidate, error: unknown): boolean;
  clicked(c: Candidate, x: number, y: number): void;
  confirmed(): void;
}

// The retry boundary ends before dispatch. Never retry a click, even if the driver timed out.
export async function verifiedCandidate(
  guide: Guide,
  signal: AbortSignal,
  screenshot: () => Promise<Buffer>,
  validate: (c: Candidate) => Promise<{ x: number; y: number }>,
) {
  for (;;) {
    signal.throwIfAborted();
    const c = await guide.target(await screenshot(), signal);
    try {
      const point = await validate(c);
      guide.verify(c, await screenshot(), signal);
      return { c, ...point };
    } catch (e) {
      if (!guide.reject(c, e)) throw e;
    }
  }
}

// Only the preview and search nodes can request guidance. No submit capability.
export function checkoutGuide(
  provider: VisionProvider | undefined,
  config: VisionConfig | undefined,
  step: Step,
  platform: Frame['platform'],
  dir: string,
  emit: Emit,
  plan: Plan,
  recording?: SelectorSession,
): Guide {
  const prepare = step.op === 'ui.prepare';
  requireRule(prepare || step.op === 'ui.order', 'VISION_ACTION_DENIED');
  const role = prepare ? 'buyer' : 'seller';
  const file = 'vision-' + role + '.png';
  const slot = step.id as Slot;
  const key = recording?.keys[slot] ?? defaults[slot];
  const observe: Guide['observe'] = (actual, source) => {
    if (!recording) return;
    requireRule(validKey(actual), 'UNSTABLE_LOCATOR');
    const binding = { key: actual, previous: key, source };
    recording.bindings[slot] = binding;
    emit(
      recording.strict ? 'replay.bound' : actual !== key ? 'healing.candidate' : 'recording.bound',
      step,
      '',
      { ...binding, platform, role },
    );
  };
  const primary = (found: boolean) => {
    emit(found ? 'locator.hit' : 'locator.miss', step, '', { platform, role, key });
    if (!found && recording?.strict) throw new Fault('REPLAY_STALE', slot);
  };
  if (recording?.strict || !provider || !config) {
    const blocked = (): never => {
      throw new Fault('REPLAY_STALE', slot);
    };
    return {
      key,
      observe,
      primary,
      fallback: true,
      target: blocked,
      verify: blocked,
      clicked: blocked,
      reject: blocked,
      confirmed() {},
    };
  }
  const fallback = !!recording || config.strategy === 'fallback';
  const cache =
    (config.cache?.enabled ?? fallback)
      ? new LocationCache(join(dir, '..', 'vision-cache.sqlite'), config.cache?.ttlMs ?? 86400000)
      : undefined;
  let bypass = false;
  let pending: Candidate | undefined;
  const prompt = prepare
    ? 'Locate the preview button labelled 注文内容を確認.'
    : 'Locate the Find order button.';
  const scope = {
    caseId: plan.caseId,
    tenant: plan.inputs.tenant,
    actor: plan.actors[role],
    step: step.id,
    op: step.op,
    intent: step.intent,
    prompt,
    version: provider.version,
    provider: provider.name,
    model: config.model ?? '',
    revision: process.env.SPECROAM_VISION_REVISION ?? 'fixture-v1',
    grounding: config.grounding ?? 'normalized',
    strategy: config.strategy ?? 'always',
    endpoint:
      process.env.SPECROAM_VISION_REVISION &&
      /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(process.env.VISION_BASE_URL ?? '')
        ? 'local-pinned'
        : (process.env.VISION_BASE_URL ?? ''),
  };
  const session = new VisionSession(provider, config, (t) => emit('vision.result', step, t.code, t, [file]));
  return {
    key,
    observe,
    primary,
    fallback,
    async target(png, signal) {
      const frame = captureFrame(png, platform, role);
      writeFileSync(join(dir, file), png);
      emit(
        'vision.frame',
        step,
        '',
        { frameId: frame.id, width: frame.width, height: frame.height, platform },
        [file],
      );
      if (prepare && !fallback) {
        const sku = await session.extract(
          { frame, signal, prompt: 'Read just the ASCII product code in the product heading.' },
          (raw) => {
            requireRule(typeof raw === 'string' && raw.length <= 64, 'VISION_BAD_RESPONSE');
            return raw;
          },
        );
        if (sku.value !== 'A7') throw new Fault('VISION_SKU_MISMATCH', '', 'FAIL');
        const price = await session.assert({
          frame,
          signal,
          prompt: 'The visible product price is CNY 299.00.',
        });
        if (!price.passed) throw new Fault('VISION_PRICE_MISMATCH', '', 'FAIL');
      }
      const lookup = cache ? lookupFor(frame, scope) : undefined;
      let position: Position | undefined;
      if (cache && lookup && !bypass) {
        const entry = cache.read(lookup, config.confidenceThreshold ?? 0.9);
        if (entry.hit) {
          position = entry.position;
          emit('cache.hit', step, '', { key: lookup.key, frameId: frame.id });
        } else {
          if (entry.reason) emit('cache.invalidated', step, '', { key: lookup.key, reason: entry.reason });
          emit('cache.miss', step, '', { key: lookup.key, frameId: frame.id });
        }
      }
      const { x, y, confidence } = position ?? (await session.locate({ frame, signal, prompt }));
      emit('vision.candidate', step, '', {
        frameId: frame.id,
        x,
        y,
        platform,
        confidence,
        source: position ? 'cache' : 'provider',
      });
      return { frame, x, y, confidence, cached: !!position, lookup };
    },
    verify(c, png, signal) {
      signal.throwIfAborted();
      checkFresh(c.frame, png);
      emit('vision.verified', step, '', { frameId: c.frame.id, platform });
    },
    reject(c, error) {
      if (
        !cache ||
        !c.lookup ||
        !c.cached ||
        bypass ||
        !(error instanceof Fault) ||
        !['VISION_STALE_FRAME', 'VISION_TARGET_DENIED'].includes(error.code)
      )
        return false;
      cache.evict(c.lookup);
      bypass = true;
      emit('cache.invalidated', step, '', {
        key: c.lookup.key,
        reason: error.code === 'VISION_STALE_FRAME' ? 'stale' : 'target',
      });
      return true;
    },
    clicked(c, x, y) {
      pending = c;
      emit('vision.clicked', step, '', { x, y, platform, source: c.cached ? 'cache' : 'provider' });
    },
    confirmed() {
      if (!pending || pending.cached || !cache || !pending.lookup) return;
      cache.put(pending.lookup, pending);
      emit('cache.stored', step, '', { key: pending.lookup.key, frameId: pending.frame.id });
      pending = undefined;
    },
  };
}
