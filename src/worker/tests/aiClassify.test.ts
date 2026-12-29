import { describe, expect, it, vi } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import { createApp } from '../src/index';
import { classifyLineItem } from '../src/modules/ai/classifier';
import { analyzeShipment } from '../src/modules/ai/orchestrator';
import {
  ProviderConfigError,
  type GenerateJsonRequest,
  type LLMProvider,
} from '../src/modules/ai/providers/types';
import { hybridRetrieve } from '../src/modules/ai/retriever';
import { signJwt } from '../src/modules/identity/jwt';
import { InMemoryObjectStorage } from '../src/modules/shipments/storage';

const JWT_SECRET = 'test-jwt-secret-ai-classify';
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

describe('Task 7: Hybrid retriever, 2-tier classifier & analyze orchestrator', () => {
  it('hybridRetrieve always binds tenant_id = $1 on tenant_memory queries', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const mockDb: QueryExecutor = {
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
        calls.push({ sql, params });
        const norm = sql.toLowerCase();
        if (norm.includes('tenant_memory.entries') && norm.includes('<=>')) {
          return [
            {
              id: 'mem-1',
              tenant_id: TENANT_B,
              client_id: 'client-b1',
              source_type: 'APPROVED_DRAFT',
              declaration_no: null,
              direction: 'IMPORT',
              regime_code: 'A11',
              product_description: 'Van dien tu 24V',
              hs8: '84818099',
              origin_country: 'JP',
              unit: 'PCE',
              unit_price: 45,
              currency: 'USD',
              metadata: {},
              score: 0.92,
            },
          ] as T[];
        }
        if (norm.includes('tenant_memory.entries')) {
          return [
            {
              id: 'mem-1',
              tenant_id: TENANT_B,
              client_id: 'client-b1',
              source_type: 'APPROVED_DRAFT',
              declaration_no: null,
              direction: 'IMPORT',
              regime_code: 'A11',
              product_description: 'Van dien tu 24V',
              hs8: '84818099',
              origin_country: 'JP',
              unit: 'PCE',
              unit_price: 45,
              currency: 'USD',
              metadata: {},
              score: 0.75,
            },
            {
              id: 'mem-2',
              tenant_id: TENANT_B,
              client_id: 'client-b1',
              source_type: 'MANUAL',
              declaration_no: null,
              direction: 'IMPORT',
              regime_code: 'A11',
              product_description: 'Van bi inox 304',
              hs8: '84818073',
              origin_country: 'CN',
              unit: 'PCE',
              unit_price: 12,
              currency: 'USD',
              metadata: {},
              score: 0.5,
            },
          ] as T[];
        }
        if (norm.includes('shared.tariff_items')) {
          return [
            {
              hs8: '84818099',
              description_vi: 'Van khác',
              description_en: 'Other valves',
              unit: 'PCE',
              mfn_rate: 5,
              vat_rate: 10,
              fta_rates: {},
              version_year: 2022,
            },
          ] as T[];
        }
        return [] as T[];
      },
    };

    const bundle = await hybridRetrieve(mockDb, TENANT_B, 'solenoid valve 24V', [0.1, 0.2, 0.3], 5);

    const memoryCalls = calls.filter((c) => c.sql.toLowerCase().includes('tenant_memory.entries'));
    expect(memoryCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of memoryCalls) {
      expect(call.sql).toContain('tenant_id = $1');
      expect(call.params[0]).toBe(TENANT_B);
    }

    expect(bundle.memoryMatches.length).toBe(2);
    expect(bundle.memoryMatches[0].id).toBe('mem-1');
    expect(bundle.memoryMatches[0].rrfScore).toBeGreaterThan(bundle.memoryMatches[1].rrfScore);
    expect(bundle.tariffCandidates).toHaveLength(1);
    expect(bundle.tariffCandidates[0].hs8).toBe('84818099');
  });

  it("stays on Tier 1 (tier: 'fast') when confidence >= 0.78 and escalates to Tier 2 (tier: 'deep') when < 0.78", async () => {
    const emptyRetrieval = { memoryMatches: [], tariffCandidates: [] };

    const fastRequests: GenerateJsonRequest[] = [];
    const highConfLlm: LLMProvider = {
      async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
        fastRequests.push(req);
        return {
          standardDescriptionVi: 'Van điện từ công nghiệp 24VDC, thân đồng',
          selectedHs8: '84818099',
          top3Hs: [{ hs8: '84818099', confidence: 0.91, reason: 'Exact valve match' }],
          regimeCode: 'A11',
          confidenceScore: 0.91,
          evidenceSource: 'tenant_memory',
          llmComplianceNotes: ['Kiểm tra nhãn hàng hóa theo NĐ 43/2017'],
        } as T;
      },
      async embed() {
        return [];
      },
    };

    const tier1Result = await classifyLineItem(
      {
        lineNo: 1,
        rawDescription: 'Solenoid Valve 24VDC',
        quantity: 10,
        unit: 'PCE',
        unitPrice: 20,
        invoiceValue: 200,
      },
      'IMPORT',
      emptyRetrieval,
      highConfLlm,
    );

    expect(fastRequests).toHaveLength(1);
    expect(fastRequests[0].tier).toBe('fast');
    expect(tier1Result.tierUsed).toBe('TIER_1_FAST');
    expect(tier1Result.selectedHs8).toBe('84818099');
    expect(tier1Result.regimeCode).toBe('A11');
    expect(tier1Result.llmComplianceNotes?.[0]).toContain('Cần kiểm tra Thông tư/Nghị định');

    const deepRequests: GenerateJsonRequest[] = [];
    const lowConfLlm: LLMProvider = {
      async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
        deepRequests.push(req);
        if (deepRequests.length === 1) {
          return {
            standardDescriptionVi: 'Cụm bơm HPLC',
            selectedHs8: '84135090',
            top3Hs: [{ hs8: '84135090', confidence: 0.55, reason: 'Uncertain P/N' }],
            regimeCode: 'A11',
            confidenceScore: 0.55,
            evidenceSource: 'shared_tariff',
            llmComplianceNotes: [],
          } as T;
        }
        return {
          standardDescriptionVi: 'Bơm piston bậc bốn cho máy sắc ký lỏng Agilent 1260',
          selectedHs8: '84135090',
          top3Hs: [
            { hs8: '84135090', confidence: 0.88, reason: 'GRI 1/6 walk for G1311-60004' },
          ],
          regimeCode: 'A12',
          confidenceScore: 0.88,
          evidenceSource: 'deep_search',
          hsHierarchy: { hs2: '84', hs4: '8413', hs6: '841350', hs8: '84135090' },
          llmComplianceNotes: ['Kiểm tra danh mục hàng hóa phải kiểm tra chuyên ngành'],
        } as T;
      },
      async embed() {
        return [];
      },
    };

    const tier2Result = await classifyLineItem(
      {
        lineNo: 2,
        partNumber: 'G1311-60004',
        rawDescription: 'Quaternary pump assembly',
        quantity: 1,
        unit: 'SET',
        unitPrice: 3500,
        invoiceValue: 3500,
      },
      'IMPORT',
      emptyRetrieval,
      lowConfLlm,
    );

    expect(deepRequests).toHaveLength(2);
    expect(deepRequests[0].tier).toBe('fast');
    expect(deepRequests[1].tier).toBe('deep');
    expect(deepRequests[1].prompt).toContain('G1311-60004');
    expect(deepRequests[1].prompt).toContain('GRI');
    expect(tier2Result.tierUsed).toBe('TIER_2_DEEP');
    expect(tier2Result.regimeCode).toBe('A12');
    expect(tier2Result.confidenceScore).toBe(0.88);
    expect(tier2Result.llmComplianceNotes?.[0]).toContain('Cần kiểm tra Thông tư/Nghị định');
  });

  it('analyzeShipment persists validated lines, allocated 1C26TYY local charges, rules warnings, and falls back to FTS when embed throws ProviderConfigError', async () => {
    const storage = new InMemoryObjectStorage();
    const enc = new TextEncoder();
    await storage.put('tenants/tenant-a/shipments/ship-1/inv.pdf', enc.encode('pdf-inv').buffer as ArrayBuffer, 'application/pdf');
    await storage.put('tenants/tenant-a/shipments/ship-1/1C26TYY.pdf', enc.encode('pdf-vat').buffer as ArrayBuffer, 'application/pdf');

    const insertedLineItems: unknown[][] = [];
    const insertedWarnings: unknown[][] = [];
    const statusUpdates: Array<{ status: string; progress: number; headerData: unknown }> = [];
    const executedQueries: Array<{ sql: string; params: unknown[] }> = [];

    const db: QueryExecutor = {
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
        executedQueries.push({ sql, params });
        const norm = sql.replace(/\s+/g, ' ').trim().toLowerCase();

        if (norm.includes('from shipments.shipments where id = $1 and tenant_id = $2')) {
          const [id, tenantId] = params as [string, string];
          if (id === 'ship-1' && tenantId === TENANT_A) {
            return [
              {
                id: 'ship-1',
                tenant_id: TENANT_A,
                client_id: 'client-a1',
                reference_no: 'REF-001',
                direction: 'IMPORT',
                regime_code: 'A11',
                status: 'UPLOADED',
                incoterms: 'FOB',
                currency: 'USD',
                exchange_rate: 25000,
                header_data: {},
                progress_pct: 10,
              },
            ] as T[];
          }
          return [] as T[];
        }

        if (norm.includes('from shipments.documents where shipment_id = $1 and tenant_id = $2')) {
          return [
            {
              id: 'doc-1',
              tenant_id: TENANT_A,
              shipment_id: 'ship-1',
              file_name: 'INV-001.pdf',
              r2_key: 'tenants/tenant-a/shipments/ship-1/inv.pdf',
              content_type: 'application/pdf',
              doc_group: 'CARGO_DOC',
              doc_type: 'Invoice',
            },
            {
              id: 'doc-2',
              tenant_id: TENANT_A,
              shipment_id: 'ship-1',
              file_name: '1C26TYY_local_charge.pdf',
              r2_key: 'tenants/tenant-a/shipments/ship-1/1C26TYY.pdf',
              content_type: 'application/pdf',
              doc_group: 'LOCAL_CHARGE_VAT',
              doc_type: 'VatInvoice1C',
            },
          ] as T[];
        }

        if (norm.startsWith('update shipments.shipments')) {
          const statusMatch = sql.match(/status\s*=\s*'([^']+)'/i);
          statusUpdates.push({
            status: statusMatch ? statusMatch[1] : String(params[0]),
            progress: Number(params.find((p) => typeof p === 'number') ?? 0),
            headerData: params,
          });
          return [] as T[];
        }

        if (norm.includes('from tenant_memory.entries')) {
          return [] as T[];
        }

        if (norm.includes('from shared.tariff_items')) {
          return [
            {
              hs8: '84818099',
              description_vi: 'Van khác',
              description_en: 'Other valves',
              unit: 'PCE',
              mfn_rate: 5,
              vat_rate: 10,
              fta_rates: { VKFTA: 0 },
              version_year: 2022,
            },
          ] as T[];
        }

        if (norm.includes('from shared.compliance_rules')) {
          return [
            {
              id: 'rule-1',
              hs_prefix: '8481',
              rule_type: 'LABELING',
              authority: 'Bộ KHCN',
              legal_basis: 'NĐ 43/2017/NĐ-CP',
              title_vi: 'Ghi nhãn hàng hóa',
              requirement_vi: 'Kiểm tra nhãn gốc khi nhập khẩu',
              severity: 'WARNING',
              keywords: [],
              active: true,
            },
          ] as T[];
        }

        if (norm.startsWith('insert into shipments.line_items')) {
          insertedLineItems.push(params);
          return [] as T[];
        }

        if (norm.startsWith('insert into shipments.warnings')) {
          insertedWarnings.push(params);
          return [] as T[];
        }

        return [] as T[];
      },
    };

    const embedMock = vi.fn(async () => {
      throw new ProviderConfigError('Embedding not configured for Claude-only');
    });

    const llm: LLMProvider = {
      async generateJson<T>(req: GenerateJsonRequest): Promise<T> {
        if (req.prompt.includes('LOCAL_CHARGE_VAT')) {
          return {
            items: [{ invoiceNo: '1C26TYY', description: 'THC + D/O', amountVnd: 2500000, vatVnd: 200000 }],
          } as T;
        }
        if (req.prompt.includes('CARGO_DOC')) {
          return {
            header: {
              invoiceNo: 'INV-001',
              currency: 'USD',
              exchangeRate: 25000,
              incoterms: 'FOB',
              invoiceTotal: 1000,
            },
            lines: [
              {
                lineNo: 1,
                rawDescription: 'Solenoid Valve A',
                quantity: 10,
                unit: 'PCE',
                unitPrice: 60,
                invoiceValue: 600,
                originCountry: 'JP',
              },
              {
                lineNo: 2,
                rawDescription: 'Solenoid Valve B',
                quantity: 4,
                unit: 'PCE',
                unitPrice: 100,
                invoiceValue: 400,
                originCountry: 'JP',
              },
            ],
          } as T;
        }
        return {
          standardDescriptionVi: 'Van điện từ công nghiệp',
          selectedHs8: '84818099',
          top3Hs: [{ hs8: '84818099', confidence: 0.9, reason: 'Matched tariff' }],
          regimeCode: 'A11',
          confidenceScore: 0.9,
          evidenceSource: 'shared_tariff',
          llmComplianceNotes: ['Lưu ý kiểm tra xuất xứ'],
        } as T;
      },
      embed: embedMock,
    };

    const summary = await analyzeShipment({ db, storage, llm }, TENANT_A, 'ship-1');

    expect(embedMock).toHaveBeenCalledTimes(1);
    expect(summary.embeddingFallbackUsed).toBe(true);
    expect(summary.lineCount).toBe(2);
    expect(summary.totalLocalChargeVnd).toBe(2500000);
    expect(summary.status).toBe('READY_FOR_REVIEW');

    // Batched multi-row insert: 1 INSERT query for 2 line items, not 2 separate queries
    expect(insertedLineItems).toHaveLength(1);
    expect(insertedWarnings).toHaveLength(1);

    // Verify local charge allocation (600/1000 * 2.5M = 1.5M, 400/1000 * 2.5M = 1.0M)
    expect(insertedLineItems[0]).toContain(1500000);
    expect(insertedLineItems[0]).toContain(1000000);

    // Verify status transition to READY_FOR_REVIEW
    expect(statusUpdates.some((u) => u.status === 'PROCESSING')).toBe(true);
    expect(statusUpdates[statusUpdates.length - 1].status).toBe('READY_FOR_REVIEW');

    // Route test: cross-tenant POST /api/shipments/:id/analyze returns 404
    const app = createApp({ db, storage, llm, jwtSecret: JWT_SECRET });
    const otherToken = await signJwt(
      { userId: 'user-b', tenantId: TENANT_B, role: 'Declarant', email: 'b@test.com' },
      JWT_SECRET,
    );
    const res = await app.request('/api/shipments/ship-1/analyze', {
      method: 'POST',
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(res.status).toBe(404);
  });

  it('does not build hs8 LIKE 24% prefix for "Solenoid valve 24V" and uses FTS ts_rank for shared.tariff_items', async () => {
    const tariffCalls: Array<{ sql: string; params: unknown[] }> = [];
    const mockDb: QueryExecutor = {
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
        if (sql.toLowerCase().includes('shared.tariff_items')) {
          tariffCalls.push({ sql, params });
        }
        return [] as T[];
      },
    };

    await hybridRetrieve(mockDb, TENANT_A, 'Solenoid valve 24V', null, 5);
    expect(tariffCalls).toHaveLength(1);
    expect(tariffCalls[0].sql.toLowerCase()).toContain('plainto_tsquery');
    expect(tariffCalls[0].sql.toLowerCase()).toContain('ts_rank');
    expect(tariffCalls[0].sql.toLowerCase()).not.toContain('hs8 like');
    expect(tariffCalls[0].params).not.toContain('24%');

    // Standalone 4-8 digit HS prefix IS allowed
    await hybridRetrieve(mockDb, TENANT_A, '8481 valve', null, 5);
    expect(tariffCalls).toHaveLength(2);
    expect(tariffCalls[1].sql.toLowerCase()).toContain('hs8 like');
    expect(tariffCalls[1].params).toContain('8481%');
  });

  it('coerces numeric selectedHs8/top3Hs and single-string llmComplianceNotes without throwing', async () => {
    const llm: LLMProvider = {
      async generateJson<T>(): Promise<T> {
        return {
          standardDescriptionVi: 'Van điện từ 24V',
          selectedHs8: 84818099,
          top3Hs: [{ hs8: 84818099, confidence: 0.92, reason: 'Numeric HS8 from LLM' }],
          regimeCode: 'A11',
          confidenceScore: 0.92,
          evidenceSource: 'shared_tariff',
          llmComplianceNotes: 'Kiểm tra nhãn gốc theo Nghị định 43/2017',
        } as T;
      },
      async embed() {
        return [];
      },
    };

    const result = await classifyLineItem(
      {
        lineNo: 1,
        rawDescription: 'Solenoid valve 24V',
        quantity: 2,
        unit: 'PCE',
        unitPrice: 30,
        invoiceValue: 60,
      },
      'IMPORT',
      { memoryMatches: [], tariffCandidates: [] },
      llm,
    );

    expect(result.selectedHs8).toBe('84818099');
    expect(result.top3Hs[0].hs8).toBe('84818099');
    expect(result.llmComplianceNotes).toEqual([
      'Kiểm tra nhãn gốc theo Nghị định 43/2017 — Cần kiểm tra Thông tư/Nghị định',
    ]);
  });
});
