/**
 * Provider 层入口。
 */

import { AnthropicProvider } from './anthropic';
import { OpenAICompatibleProvider } from './openai';
import type { LLMProvider, ProviderConfig } from './types';

export * from './types';
export * from './endpoint';
export * from './errors';
export * from './http';
export * from './structured';
export * from './models';
export { AnthropicProvider } from './anthropic';
export { OpenAICompatibleProvider } from './openai';

/** 按协议创建适配器 */
export function createProvider(config: ProviderConfig): LLMProvider {
  switch (config.protocol) {
    case 'anthropic':
      return new AnthropicProvider(config);
    case 'openai':
      return new OpenAICompatibleProvider(config);
    default:
      throw new Error(
        `不支持的协议：${String((config as ProviderConfig).protocol)}`,
      );
  }
}