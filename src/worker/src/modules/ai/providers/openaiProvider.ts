import { stripJsonFences, type GenerateJsonRequest, type LLMProvider } from './types';

const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const OPENAI_EMBED_URL = 'https://api.openai.com/v1/embeddings';
const FAST_MODEL = 'gpt-4.1-mini';
const DEEP_MODEL = 'gpt-4.1';
const EMBEDDING_MODEL = 'text-embedding-3-small';
const EMBEDDING_DIMENSIONS = 768;

interface OpenAIChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

interface OpenAIEmbedResponse {
  data?: Array<{
    index: number;
    embedding: number[];
  }>;
}

export class OpenAIProvider implements LLMProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)
  ) {}

  async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
    const model = req.model ?? (req.tier === 'deep' ? DEEP_MODEL : FAST_MODEL);

    const userContent: Array<Record<string, unknown>> = [];
    for (const attachment of req.attachments ?? []) {
      if (attachment.mimeType === 'application/pdf') {
        userContent.push({
          type: 'file',
          file: {
            filename: attachment.filename ?? 'document.pdf',
            file_data: `data:application/pdf;base64,${attachment.dataBase64}`,
          },
        });
      } else {
        userContent.push({
          type: 'image_url',
          image_url: {
            url: `data:${attachment.mimeType};base64,${attachment.dataBase64}`,
          },
        });
      }
    }
    userContent.push({ type: 'text', text: req.prompt });

    const hasJsonKeyword =
      /json/i.test(req.systemInstruction ?? '') || /json/i.test(req.prompt);
    const systemContent = req.systemInstruction
      ? hasJsonKeyword
        ? req.systemInstruction
        : `${req.systemInstruction}\nRespond with valid JSON.`
      : hasJsonKeyword
        ? undefined
        : 'Respond with valid JSON.';

    const messages: Array<Record<string, unknown>> = [];
    if (systemContent) {
      messages.push({ role: 'system', content: systemContent });
    }
    messages.push({ role: 'user', content: userContent });

    const payload: Record<string, unknown> = {
      model,
      messages,
      response_format: { type: 'json_object' },
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    };

    const doFetch = this.fetchImpl;
    const response = await doFetch(OPENAI_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI chat/completions failed (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as OpenAIChatResponse;
    const rawText = data.choices?.[0]?.message?.content?.trim();
    if (!rawText) {
      throw new Error('OpenAI chat/completions returned empty response');
    }

    return JSON.parse(stripJsonFences(rawText)) as T;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const doFetch = this.fetchImpl;
    const response = await doFetch(OPENAI_EMBED_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI embeddings failed (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as OpenAIEmbedResponse;
    return (data.data ?? [])
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }
}
