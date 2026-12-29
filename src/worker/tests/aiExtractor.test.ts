import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { InMemoryObjectStorage } from '../src/modules/shipments/storage';
import { GeminiProvider, arrayBufferToBase64 } from '../src/modules/ai/providers/geminiProvider';
import { OpenAIProvider } from '../src/modules/ai/providers/openaiProvider';
import { ClaudeProvider } from '../src/modules/ai/providers/claudeProvider';
import { createLLMProvider } from '../src/modules/ai/providers/factory';
import {
  ProviderConfigError,
  type GenerateJsonRequest,
  type LLMProvider,
} from '../src/modules/ai/providers/types';
import {
  extractShipmentDocuments,
  type StoredDocInput,
} from '../src/modules/ai/extractor';

function textToArrayBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('AI Provider & Multimodal Document Extractor', () => {
  it('skips POST_CLEARANCE_NOISE, parses Invoice PDF via mock LLMProvider, and extracts 1C26TYY local charge', async () => {
    const storage = new InMemoryObjectStorage();
    await storage.put('shipments/s1/INV.pdf', textToArrayBuffer('%PDF-1.4 mock invoice'), 'application/pdf');
    await storage.put('shipments/s1/1C26TYY_01.pdf', textToArrayBuffer('%PDF-1.4 mock vat invoice'), 'application/pdf');
    await storage.put('shipments/s1/MV.pdf', textToArrayBuffer('%PDF-1.4 mock mv'), 'application/pdf');

    const docs: StoredDocInput[] = [
      {
        fileName: 'INV.pdf',
        storagePath: 'shipments/s1/INV.pdf',
        docGroup: 'CARGO_DOC',
        docType: 'Invoice',
        contentType: 'application/pdf',
      },
      {
        fileName: '1C26TYY_01.pdf',
        storagePath: 'shipments/s1/1C26TYY_01.pdf',
        docGroup: 'LOCAL_CHARGE_VAT',
        docType: 'LocalChargeVAT',
        contentType: 'application/pdf',
      },
      {
        fileName: 'MV.pdf',
        storagePath: 'shipments/s1/MV.pdf',
        docGroup: 'POST_CLEARANCE_NOISE',
        docType: 'PostClearanceNoise',
        contentType: 'application/pdf',
      },
    ];

    const calls: GenerateJsonRequest[] = [];
    const mockLlm: LLMProvider = {
      async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
        calls.push(req);
        if (req.prompt.includes('LOCAL_CHARGE_VAT') || req.prompt.includes('1C26TYY_01.pdf')) {
          return {
            items: [
              {
                invoiceNo: '0001234',
                description: 'THC & D/O local charge',
                amountVnd: 4_500_000,
                vatVnd: 360_000,
              },
            ],
          } as T;
        }
        return {
          header: {
            invoiceNo: 'INV-2026-001',
            invoiceDate: '2026-12-20',
            incoterms: 'CIF',
            currency: 'USD',
            invoiceTotal: 12500,
            invoiceOrigin: 'CN',
          },
          lines: [
            {
              lineNo: 1,
              partNumber: 'PN-100',
              rawDescription: 'Industrial Ball Bearing 6205',
              quantity: 500,
              unit: 'PCE',
              unitPrice: 25,
              invoiceValue: 12500,
              originCountry: 'CN',
              provenance: {
                file: 'INV.pdf',
                pageOrSheet: 1,
                row: 1,
              },
            },
          ],
        } as T;
      },
      async embed(): Promise<number[][]> {
        return [];
      },
    };

    const result = await extractShipmentDocuments(docs, storage, mockLlm);

    expect(result.skippedFiles).toEqual(['MV.pdf']);
    expect(calls).toHaveLength(2);
    expect(result.header.invoiceNo).toBe('INV-2026-001');
    expect(result.header.incoterms).toBe('CIF');
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].provenance?.file).toBe('INV.pdf');
    expect(result.localCharges).toHaveLength(1);
    expect(result.localCharges[0].fileName).toBe('1C26TYY_01.pdf');
    expect(result.localCharges[0].amountVnd).toBe(4_500_000);
    expect(result.totalLocalChargeVnd).toBe(4_500_000);
  });

  it('GeminiProvider formats multimodal PDF inlineData, responseMimeType application/json, and 768-dim batchEmbedContents', async () => {
    const capturedRequests: Array<{ url: string; init: RequestInit }> = [];

    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      capturedRequests.push({ url, init: init ?? {} });

      if (url.includes(':generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({ invoiceNo: 'INV-99', total: 1000 }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes(':batchEmbedContents')) {
        const vector = Array.from({ length: 768 }, (_, i) => i * 0.001);
        return new Response(
          JSON.stringify({
            embeddings: [{ values: vector }, { values: vector }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const provider = new GeminiProvider('test-api-key', mockFetch);

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
    const base64 = arrayBufferToBase64(pdfBytes);
    expect(base64).toBe('JVBERg==');

    const jsonResult = await provider.generateJson<{ invoiceNo: string; total: number }>({
      model: 'gemini-2.5-pro',
      systemInstruction: 'Extract invoice fields.',
      prompt: 'Parse this PDF',
      temperature: 0.1,
      attachments: [
        {
          mimeType: 'application/pdf',
          dataBase64: base64,
        },
      ],
    });

    expect(jsonResult).toEqual({ invoiceNo: 'INV-99', total: 1000 });
    expect(capturedRequests[0].url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent?key=test-api-key'
    );
    const genBody = JSON.parse(capturedRequests[0].init.body as string);
    expect(genBody.generationConfig.responseMimeType).toBe('application/json');
    expect(genBody.generationConfig.temperature).toBe(0.1);
    expect(genBody.systemInstruction.parts[0].text).toBe('Extract invoice fields.');
    expect(genBody.contents[0].parts).toEqual([
      {
        inlineData: {
          mimeType: 'application/pdf',
          data: 'JVBERg==',
        },
      },
      {
        text: 'Parse this PDF',
      },
    ]);

    const embeddings = await provider.embed(['bearing steel', 'servo motor']);
    expect(embeddings).toHaveLength(2);
    expect(embeddings[0]).toHaveLength(768);
    expect(capturedRequests[1].url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents?key=test-api-key'
    );
    const embedBody = JSON.parse(capturedRequests[1].init.body as string);
    expect(embedBody.requests).toHaveLength(2);
    expect(embedBody.requests[0].model).toBe('models/gemini-embedding-001');
    expect(embedBody.requests[0].outputDimensionality).toBe(768);
  });

  it('deterministically parses structured xlsx CARGO_DOC with exceljs and attaches row provenance', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('InvoiceLines');
    ws.addRow(['Part No', 'Description', 'Quantity', 'Unit', 'Unit Price', 'Amount', 'Origin']);
    ws.addRow(['SKU-01', 'Stainless Steel Valve', 10, 'PCS', 50, 500, 'JP']);
    ws.addRow(['SKU-02', 'Rubber Gasket', 100, 'PCS', 2, 200, 'TH']);
    const buf = await wb.xlsx.writeBuffer();

    const storage = new InMemoryObjectStorage();
    await storage.put(
      'shipments/s2/PackingInvoice.xlsx',
      buf as ArrayBuffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const mockLlm: LLMProvider = {
      async generateJson(): Promise<never> {
        throw new Error('Should not call LLM for structured xlsx');
      },
      async embed(): Promise<number[][]> {
        return [];
      },
    };

    const result = await extractShipmentDocuments(
      [
        {
          fileName: 'PackingInvoice.xlsx',
          storagePath: 'shipments/s2/PackingInvoice.xlsx',
          docGroup: 'CARGO_DOC',
          docType: 'Invoice',
        },
      ],
      storage,
      mockLlm
    );

    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({
      lineNo: 1,
      partNumber: 'SKU-01',
      rawDescription: 'Stainless Steel Valve',
      quantity: 10,
      unit: 'PCS',
      unitPrice: 50,
      invoiceValue: 500,
      originCountry: 'JP',
      provenance: {
        file: 'PackingInvoice.xlsx',
        pageOrSheet: 'InvoiceLines',
        row: 2,
      },
    });
    expect(result.lines[1].provenance).toEqual({
      file: 'PackingInvoice.xlsx',
      pageOrSheet: 'InvoiceLines',
      row: 3,
    });
  });

  it('OpenAIProvider formats PDF file + image_url attachments, tier models, json_object, and 768-dim embeddings', async () => {
    const capturedRequests: Array<{ url: string; init: RequestInit }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      capturedRequests.push({ url, init: init ?? {} });

      if (url.endsWith('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ hs8: '84821000' }) } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/embeddings')) {
        const vector = Array.from({ length: 768 }, (_, i) => i * 0.001);
        return new Response(
          JSON.stringify({
            data: [
              { index: 1, embedding: vector },
              { index: 0, embedding: vector },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const provider = new OpenAIProvider('sk-openai-test', mockFetch);

    const out = await provider.generateJson<{ hs8: string }>({
      tier: 'deep',
      systemInstruction: 'Classify HS code.',
      prompt: 'Classify bearing',
      attachments: [
        { mimeType: 'application/pdf', dataBase64: 'JVBERg==', filename: 'INV.pdf' },
        { mimeType: 'image/png', dataBase64: 'iVBORw==' },
      ],
    });

    expect(out).toEqual({ hs8: '84821000' });
    expect(capturedRequests[0].url).toBe('https://api.openai.com/v1/chat/completions');
    const chatBody = JSON.parse(capturedRequests[0].init.body as string);
    expect(chatBody.model).toBe('gpt-4.1');
    expect(chatBody.response_format).toEqual({ type: 'json_object' });
    expect(chatBody.messages[0]).toEqual({
      role: 'system',
      content: 'Classify HS code.\nRespond with valid JSON.',
    });
    expect(chatBody.messages[1].content).toEqual([
      {
        type: 'file',
        file: { filename: 'INV.pdf', file_data: 'data:application/pdf;base64,JVBERg==' },
      },
      {
        type: 'image_url',
        image_url: { url: 'data:image/png;base64,iVBORw==' },
      },
      { type: 'text', text: 'Classify bearing' },
    ]);

    const embeddings = await provider.embed(['bearing', 'motor']);
    expect(embeddings).toHaveLength(2);
    expect(embeddings[0]).toHaveLength(768);
    const embedBody = JSON.parse(capturedRequests[1].init.body as string);
    expect(embedBody).toEqual({
      model: 'text-embedding-3-small',
      input: ['bearing', 'motor'],
      dimensions: 768,
    });
  });

  it('ClaudeProvider formats Anthropic PDF document & image attachments, strips JSON fences, and enforces embedding fallback', async () => {
    const capturedRequests: Array<{ url: string; init: RequestInit }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      capturedRequests.push({ url, init: init ?? {} });
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: '```json\n{"invoiceNo":"CLAUDE-01"}\n```',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const claudeNoEmbed = new ClaudeProvider('sk-ant-test', mockFetch);
    const res = await claudeNoEmbed.generateJson<{ invoiceNo: string }>({
      tier: 'fast',
      systemInstruction: 'Extract invoice.',
      prompt: 'Read attached PDF',
      attachments: [
        { mimeType: 'application/pdf', dataBase64: 'JVBERg==' },
        { mimeType: 'image/jpeg', dataBase64: '/9j/4AAQ' },
      ],
    });

    expect(res).toEqual({ invoiceNo: 'CLAUDE-01' });
    expect(capturedRequests[0].url).toBe('https://api.anthropic.com/v1/messages');
    const headers = capturedRequests[0].init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('sk-ant-test');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(capturedRequests[0].init.body as string);
    expect(body.model).toBe('claude-haiku-4-5-20251001');
    expect(body.system).toContain('Extract invoice.');
    expect(body.system).toContain('valid JSON object');
    expect(body.messages[0].content).toEqual([
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' },
      },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/4AAQ' },
      },
      { type: 'text', text: 'Read attached PDF' },
    ]);

    await expect(claudeNoEmbed.embed(['test'])).rejects.toThrow(ProviderConfigError);

    const claudeWithFallback = new ClaudeProvider('sk-ant-test', mockFetch, {
      embed: async (texts) => texts.map(() => [0.1, 0.2]),
    });
    await expect(claudeWithFallback.embed(['test'])).resolves.toEqual([[0.1, 0.2]]);
  });

  it('createLLMProvider selects provider from env and wires embedding fallback for anthropic', async () => {
    const gemini = createLLMProvider({ GEMINI_API_KEY: 'g-key' });
    expect(gemini).toBeInstanceOf(GeminiProvider);

    const openai = createLLMProvider({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'o-key' });
    expect(openai).toBeInstanceOf(OpenAIProvider);

    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ data: [{ index: 0, embedding: [0.5, 0.6] }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as unknown as typeof fetch;

    const claude = createLLMProvider(
      { AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'a-key', OPENAI_API_KEY: 'o-key' },
      mockFetch
    );
    expect(claude).toBeInstanceOf(ClaudeProvider);
    await expect(claude.embed(['hello'])).resolves.toEqual([[0.5, 0.6]]);

    expect(() => createLLMProvider({ AI_PROVIDER: 'openai' })).toThrow(ProviderConfigError);
    expect(() => createLLMProvider({ AI_PROVIDER: 'unknown' })).toThrow(ProviderConfigError);
  });

  it('detaches fetchImpl so this is undefined/globalThis (no Workers Illegal invocation) and injects JSON rule for OpenAI', async () => {
    const capturedOpenAiBodies: Array<Record<string, unknown>> = [];
    const strictFetch = async function (
      this: unknown,
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('openai.com')) {
        capturedOpenAiBodies.push(JSON.parse(init?.body as string));
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200 }
        );
      }
      if (url.includes('anthropic.com')) {
        return new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: 'Here is the extracted result:\n```json\n{"ok":true}\n```\nPlease verify.',
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
        }),
        { status: 200 }
      );
    } as typeof fetch;

    const gemini = new GeminiProvider('g', strictFetch);
    const openai = new OpenAIProvider('o', strictFetch);
    const claude = new ClaudeProvider('c', strictFetch);

    await expect(gemini.generateJson({ prompt: 'test' })).resolves.toEqual({ ok: true });
    await expect(openai.generateJson({ prompt: 'Extract fields' })).resolves.toEqual({ ok: true });
    await expect(claude.generateJson({ prompt: 'Extract fields' })).resolves.toEqual({ ok: true });

    const msgs = capturedOpenAiBodies[0].messages as Array<{ role: string; content: string }>;
    expect(msgs[0]).toEqual({ role: 'system', content: 'Respond with valid JSON.' });
  });

  it('parses accented Vietnamese Excel headers (Tên hàng, Số lượng, Đơn giá, ĐVT, Thành tiền, Xuất xứ) and handles malformed xls', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('BangKe');
    ws.addRow(['Tên hàng', 'Số lượng', 'ĐVT', 'Đơn giá', 'Thành tiền', 'Xuất xứ']);
    ws.addRow(['Van bi inox 304', 25, 'Cái', 120, 3000, 'JP']);
    const buf = await wb.xlsx.writeBuffer();

    const storage = new InMemoryObjectStorage();
    await storage.put(
      'shipments/vn/BangKe.xlsx',
      buf as ArrayBuffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    await storage.put('shipments/vn/Legacy.xls', textToArrayBuffer('not-a-valid-zip-xls'), 'application/vnd.ms-excel');

    const mockLlm: LLMProvider = {
      async generateJson(): Promise<never> {
        throw new Error('Should not call LLM');
      },
      async embed(): Promise<number[][]> {
        return [];
      },
    };

    const result = await extractShipmentDocuments(
      [
        {
          fileName: 'BangKe.xlsx',
          storagePath: 'shipments/vn/BangKe.xlsx',
          docGroup: 'CARGO_DOC',
          docType: 'Invoice',
        },
        {
          fileName: 'Legacy.xls',
          storagePath: 'shipments/vn/Legacy.xls',
          docGroup: 'CARGO_DOC',
          docType: 'PackingList',
        },
      ],
      storage,
      mockLlm
    );

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({
      lineNo: 1,
      rawDescription: 'Van bi inox 304',
      quantity: 25,
      unit: 'Cái',
      unitPrice: 120,
      invoiceValue: 3000,
      originCountry: 'JP',
      provenance: {
        file: 'BangKe.xlsx',
        pageOrSheet: 'BangKe',
        row: 2,
      },
    });
  });
});
