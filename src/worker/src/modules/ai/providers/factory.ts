import type { Env } from '../../../env';
import { ClaudeProvider, type EmbeddingFallbackProvider } from './claudeProvider';
import { GeminiProvider } from './geminiProvider';
import { OpenAIProvider } from './openaiProvider';
import { ProviderConfigError, type LLMProvider } from './types';

export type AIProviderName = 'gemini' | 'openai' | 'anthropic';

export function createLLMProvider(
  env: Pick<Env, 'AI_PROVIDER' | 'GEMINI_API_KEY' | 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY'>,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init)
): LLMProvider {
  const provider = (env.AI_PROVIDER ?? 'gemini').toLowerCase() as AIProviderName;

  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) {
      throw new ProviderConfigError('GEMINI_API_KEY is required when AI_PROVIDER=gemini');
    }
    return new GeminiProvider(env.GEMINI_API_KEY, fetchImpl);
  }

  if (provider === 'openai') {
    if (!env.OPENAI_API_KEY) {
      throw new ProviderConfigError('OPENAI_API_KEY is required when AI_PROVIDER=openai');
    }
    return new OpenAIProvider(env.OPENAI_API_KEY, fetchImpl);
  }

  if (provider === 'anthropic') {
    if (!env.ANTHROPIC_API_KEY) {
      throw new ProviderConfigError('ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic');
    }
    let embeddingFallback: EmbeddingFallbackProvider | undefined;
    if (env.OPENAI_API_KEY) {
      embeddingFallback = new OpenAIProvider(env.OPENAI_API_KEY, fetchImpl);
    } else if (env.GEMINI_API_KEY) {
      embeddingFallback = new GeminiProvider(env.GEMINI_API_KEY, fetchImpl);
    }
    return new ClaudeProvider(env.ANTHROPIC_API_KEY, fetchImpl, embeddingFallback);
  }

  throw new ProviderConfigError(`Unsupported AI_PROVIDER: ${String(env.AI_PROVIDER)}`);
}
