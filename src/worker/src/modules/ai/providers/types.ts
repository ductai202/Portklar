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

/**
 * Extracts a JSON payload from LLM text responses, stripping optional
 * markdown code fences and leading/trailing prose if present.
 */
export function stripJsonFences(rawText: string): string {
  const trimmed = rawText.trim();

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }

  const firstObj = trimmed.indexOf('{');
  const firstArr = trimmed.indexOf('[');
  let start = -1;
  if (firstObj !== -1 && firstArr !== -1) {
    start = Math.min(firstObj, firstArr);
  } else {
    start = firstObj !== -1 ? firstObj : firstArr;
  }

  if (start !== -1) {
    const closeChar = trimmed[start] === '{' ? '}' : ']';
    const end = trimmed.lastIndexOf(closeChar);
    if (end > start) {
      return trimmed.slice(start, end + 1).trim();
    }
  }

  return trimmed;
}
