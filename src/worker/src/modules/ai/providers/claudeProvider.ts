import {
  ProviderConfigError,
  stripJsonFences,
  type GenerateJsonRequest,
  type LLMProvider,
} from './types';

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const FAST_MODEL = 'claude-haiku-4-5-20251001';
const DEEP_MODEL = 'claude-sonnet-4-5-20250929';
const DEFAULT_MAX_TOKENS = 4096;

interface AnthropicMessagesResponse {
  content?: Array<{
    type: string;
    text?: string;
  }>;
}

export interface EmbeddingFallbackProvider {
  embed(texts: string[]): Promise<number[][]>;
}

export class ClaudeProvider implements LLMProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly embeddingProvider?: EmbeddingFallbackProvider
  ) {}

  async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
    const model = req.model ?? (req.tier === 'deep' ? DEEP_MODEL : FAST_MODEL);

    const content: Array<Record<string, unknown>> = [];
    for (const attachment of req.attachments ?? []) {
      if (attachment.mimeType === 'application/pdf') {
        content.push({
          type: 'document',
          source: {
            type: 'base64',
            media_type: 'application/pdf',
            data: attachment.dataBase64,
          },
        });
      } else {
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: attachment.mimeType,
            data: attachment.dataBase64,
          },
        });
      }
    }
    content.push({ type: 'text', text: req.prompt });

    const jsonOnlyInstruction =
      'Respond with ONLY a valid JSON object matching the requested schema. Do not include any explanatory prose or markdown outside the JSON.';
    const systemPrompt = req.systemInstruction
      ? `${req.systemInstruction}\n\n${jsonOnlyInstruction}`
      : jsonOnlyInstruction;

    const payload: Record<string, unknown> = {
      model,
      max_tokens: DEFAULT_MAX_TOKENS,
      system: systemPrompt,
      messages: [{ role: 'user', content }],
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    };

    const doFetch = this.fetchImpl;
    const response = await doFetch(ANTHROPIC_MESSAGES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Anthropic messages failed (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as AnthropicMessagesResponse;
    const rawText = (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Anthropic messages returned empty response');
    }

    return JSON.parse(stripJsonFences(rawText)) as T;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.embeddingProvider) {
      throw new ProviderConfigError(
        'Anthropic Claude has no native embedding endpoint; configure OPENAI_API_KEY or GEMINI_API_KEY for embeddings.'
      );
    }
    return this.embeddingProvider.embed(texts);
  }
}
