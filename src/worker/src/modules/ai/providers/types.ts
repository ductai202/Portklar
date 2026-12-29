export interface LLMInlinePart {
  mimeType: string;
  dataBase64: string;
  filename?: string;
}

export interface GenerateJsonRequest {
  model?: string;
  tier?: 'fast' | 'deep';
  systemInstruction?: string;
  prompt: string;
  attachments?: LLMInlinePart[];
  temperature?: number;
}

export interface LLMProvider {
  generateJson<T>(req: GenerateJsonRequest): Promise<T>;
  embed(texts: string[]): Promise<number[][]>;
}

export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderConfigError';
  }
}

export function stripJsonFences(rawText: string): string {
  return rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}
