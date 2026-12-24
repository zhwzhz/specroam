import { isAbsolute } from 'node:path';
import { Fault, requireRule } from '../compiler';
import { MockVisionProvider } from './mock';
import { OpenAICompatibleProvider } from './openai-compatible';
import { ProviderFactory, VisionConfig, VisionProvider } from './types';

export class VisionRegistry {
  private factories = new Map<string, ProviderFactory>();
  register(name: string, factory: ProviderFactory) {
    requireRule(
      /^[a-z][a-z0-9-]{0,47}$/.test(name) && typeof factory === 'function',
      'VISION_INVALID_PLUGIN',
    );
    requireRule(!this.factories.has(name), 'VISION_DUPLICATE_PROVIDER');
    this.factories.set(name, factory);
    return this;
  }
  names() {
    return [...this.factories.keys()].sort();
  }
  create(config?: VisionConfig): VisionProvider | undefined {
    if (!config?.enabled) return;
    const factory = this.factories.get(config.provider ?? '');
    requireRule(factory, 'VISION_UNKNOWN_PROVIDER', '/vision/provider');
    try {
      const provider = factory(Object.freeze({ ...config }));
      requireRule(
        provider.name === config.provider && /^[A-Za-z0-9_.-]{1,40}$/.test(provider.version),
        'VISION_INVALID_PLUGIN',
      );
      const available = provider.capabilities();
      for (const op of ['locate', 'extract', 'assert'] as const)
        requireRule(available.includes(op) && typeof provider[op] === 'function', 'VISION_CAPABILITY');
      return provider;
    } catch (e) {
      throw e instanceof Fault ? e : new Fault('VISION_INVALID_PLUGIN');
    }
  }
}

export function builtins(env: NodeJS.ProcessEnv = process.env) {
  const registry = new VisionRegistry()
    .register('mock', () => new MockVisionProvider())
    .register('openai-compatible', (config) => {
      requireRule(config.model, 'VISION_MODEL', '/vision/model');
      return new OpenAICompatibleProvider({
        model: config.model,
        grounding: config.grounding,
        baseURL: env.VISION_BASE_URL ?? '',
        apiKey: env.VISION_API_KEY,
        allowRemote: env.SPECROAM_ALLOW_REMOTE_VISION === '1',
      });
    });
  // Only a trusted local operator can supply executable plugin code. No paths in the plan.
  const file = env.SPECROAM_VISION_PLUGIN;
  if (file) {
    requireRule(isAbsolute(file), 'VISION_PLUGIN_PATH');
    const plugin = require(file);
    requireRule(typeof plugin.register === 'function', 'VISION_INVALID_PLUGIN');
    plugin.register(registry);
  }
  return registry;
}
