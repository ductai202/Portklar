import { stripJsonFences, type GenerateJsonRequest, type LLMProvider } from './types';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FAST_MODEL = 'gemini-2.5-flash';
const DEEP_MODEL = 'gemini-2.5-pro';
const EMBEDDING_MODEL = 'gemini-embedding-001';
const EMBEDDING_DIMENSIONS = 768;

/**
 * Encodes an ArrayBuffer to base64 using chunked Uint8Array reads
 * to stay 100% Cloudflare Workers compatible without stack overflows.
 */
export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

interface GeminiBatchEmbedResponse {
  embeddings?: Array<{
    values?: number[];
  }>;
}

export class GeminiProvider implements LLMProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)
  ) {}

  async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
    const model = req.model ?? (req.tier === 'deep' ? DEEP_MODEL : FAST_MODEL);
    const url = `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const parts: Array<Record<string, unknown>> = [];
    for (const attachment of req.attachments ?? []) {
      parts.push({
        inlineData: {
          mimeType: attachment.mimeType,
          data: attachment.dataBase64,
        },
      });
    }
    parts.push({ text: req.prompt });

    const payload: Record<string, unknown> = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      },
    };

    if (req.systemInstruction) {
      payload.systemInstruction = {
        parts: [{ text: req.systemInstruction }],
      };
    }

    const doFetch = this.fetchImpl;
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini generateContent failed (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as GeminiGenerateResponse;
    const rawText = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini generateContent returned empty response');
    }

    return JSON.parse(stripJsonFences(rawText)) as T;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const url = `${GEMINI_BASE_URL}/${EMBEDDING_MODEL}:batchEmbedContents?key=${encodeURIComponent(this.apiKey)}`;
    const payload = {
      requests: texts.map((text) => ({
        model: `models/${EMBEDDING_MODEL}`,
        content: { parts: [{ text }] },
        outputDimensionality: EMBEDDING_DIMENSIONS,
      })),
    };

    const doFetch = this.fetchImpl;
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini batchEmbedContents failed (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as GeminiBatchEmbedResponse;
    return (data.embeddings ?? []).map((item) => item.values ?? []);
  }
}
