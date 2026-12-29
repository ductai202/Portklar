import { describe, expect, it } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import {
  allocateLocalCharges,
  evaluateShipmentRules,
  validateTariffAndPolicies,
  verifyCrossDocuments,
  type ExtractedHeader,
  type ExtractedLine,
  type ProposedLine,
} from '../src/modules/rules';

describe('Deterministic Rules & Compliance Engine', () => {
  it('flags WEIGHT_NET_GT_GROSS, INVOICE_TOTAL_MISMATCH, PACKAGE_COUNT_MISMATCH, and ORIGIN_CO_INVOICE_MISMATCH', () => {
    const header: ExtractedHeader = {
      invoiceNo: 'INV-2026-001',
      invoiceTotal: 1000,
      grossWeight: 50,
      netWeight: 60, // net > gross
      blPackages: 10,
      pklPackages: 12, // mismatch
      invoiceOrigin: 'CN',
      coOrigin: 'VN', // mismatch
    };

    const lines: ExtractedLine[] = [
      {
        lineNo: 1,
        rawDescription: 'LED Highbay Light 100W',
        quantity: 10,
        unit: 'PCE',
        unitPrice: 80,
        invoiceValue: 800,
      },
      {
        lineNo: 2,
        rawDescription: 'Mounting Bracket',
        quantity: 10,
        unit: 'PCE',
        unitPrice: 10,
        invoiceValue: 100, // sum = 900 != 1000
      },
    ];

    const warnings = verifyCrossDocuments(header, lines);
    const byCode = new Map(warnings.map((w) => [w.code, w]));

    expect(byCode.get('WEIGHT_NET_GT_GROSS')?.severity).toBe('ERROR');
    expect(byCode.get('INVOICE_TOTAL_MISMATCH')?.severity).toBe('ERROR');
    expect(byCode.get('PACKAGE_COUNT_MISMATCH')?.severity).toBe('WARNING');
    expect(byCode.get('ORIGIN_CO_INVOICE_MISMATCH')?.severity).toBe('ERROR');
  });

  it('allocates 1C26TYY fees proportionally and falls back cleanly on zero-value and zero-quantity FOC lines without NaN', () => {
    // Case A: Standard proportional allocation by invoiceValue
    // 1,000,000 VND / 25,000 = 40 USD across [100, 300] -> [10, 30]
    const caseA = allocateLocalCharges(
      [
        { lineNo: 1, invoiceValue: 100, quantity: 10 },
        { lineNo: 2, invoiceValue: 300, quantity: 30 },
      ],
      1_000_000,
      25_000,
    );
    expect(caseA.warnings).toHaveLength(0);
    expect(caseA.lines.map((l) => l.allocatedChargeInvoiceCurrency)).toEqual([10, 30]);
    expect(caseA.lines.map((l) => l.taxableValue)).toEqual([110, 330]);

    // Case B: Zero-value FOC lines, non-zero quantities [2, 2] -> [20, 20] + ALLOCATION_FALLBACK_EQUAL
    const caseB = allocateLocalCharges(
      [
        { lineNo: 1, invoiceValue: 0, quantity: 2 },
        { lineNo: 2, invoiceValue: 0, quantity: 2 },
      ],
      1_000_000,
      25_000,
    );
    expect(caseB.lines.map((l) => l.allocatedChargeInvoiceCurrency)).toEqual([20, 20]);
    expect(caseB.warnings.some((w) => w.code === 'ALLOCATION_FALLBACK_EQUAL')).toBe(true);
    for (const line of caseB.lines) {
      expect(Number.isFinite(line.taxableUnitPrice)).toBe(true);
    }

    // Case C: Zero-value AND zero-quantity FOC lines [0, 0] -> [20, 20] + ALLOCATION_FALLBACK_EQUAL, zero NaN/Infinity
    const caseC = allocateLocalCharges(
      [
        { lineNo: 1, invoiceValue: 0, quantity: 0 },
        { lineNo: 2, invoiceValue: 0, quantity: 0 },
      ],
      1_000_000,
      25_000,
    );
    expect(caseC.lines.map((l) => l.allocatedChargeInvoiceCurrency)).toEqual([20, 20]);
    expect(caseC.warnings.some((w) => w.code === 'ALLOCATION_FALLBACK_EQUAL')).toBe(true);
    for (const line of caseC.lines) {
      expect(Number.isNaN(line.allocatedChargeVnd)).toBe(false);
      expect(Number.isNaN(line.allocatedChargeInvoiceCurrency)).toBe(false);
      expect(Number.isNaN(line.taxableValue)).toBe(false);
      expect(Number.isNaN(line.taxableUnitPrice)).toBe(false);
      expect(Number.isFinite(line.taxableUnitPrice)).toBe(true);
    }
  });

  it('rejects hallucinated HS8 (HS_NOT_FOUND), flags SHARED_POLICY_CONFLICT, attaches KTCN LED rule, and runs single batched tariff query', async () => {
    let tariffQueryCount = 0;

    const mockDb: QueryExecutor = {
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
        if (sql.includes('shared.tariff_items')) {
          tariffQueryCount += 1;
          expect(sql).toContain('ANY($1)');
          expect(Array.isArray(params[0])).toBe(true);
          return [
            {
              hs8: '94051191',
              mfn_rate: 0.15,
              vat_rate: 0.1,
              fta_rates: { ACFTA: 0 },
            },
          ] as T[];
        }
        return [] as T[];
      },
    };

    const lines: ProposedLine[] = [
      {
        lineNo: 1,
        rawDescription: 'Unknown experimental module',
        standardDescriptionVi: 'Mô-đun thử nghiệm',
        quantity: 1,
        unit: 'PCE',
        unitPrice: 100,
        invoiceValue: 100,
        selectedHs8: '99999999', // Hallucinated / not in shared.tariff_items
        top3Hs: [{ hs8: '99999999', confidence: 0.4 }],
        confidenceScore: 0.4,
        evidenceSource: 'deep_search',
      },
      {
        lineNo: 2,
        rawDescription: 'LED Panel Light 40W',
        standardDescriptionVi: 'Đèn LED tấm 40W',
        quantity: 10,
        unit: 'PCE',
        unitPrice: 20,
        invoiceValue: 200,
        selectedHs8: '94051191',
        top3Hs: [{ hs8: '94051191', confidence: 0.96 }],
        confidenceScore: 0.96,
        evidenceSource: 'tenant_memory',
        memoryTariffRate: 0.1, // Outdated rate vs shared 0.15
        llmComplianceNotes: ['Kiểm tra công suất danh định theo QCVN 19'],
      },
    ];

    const validation = await validateTariffAndPolicies(mockDb, lines);

    expect(tariffQueryCount).toBe(1);

    const line1Warnings = validation.warnings.filter((w) => w.lineNo === 1);
    expect(line1Warnings.some((w) => w.code === 'HS_NOT_FOUND' && w.severity === 'ERROR')).toBe(
      true,
    );

    const line2Warnings = validation.warnings.filter((w) => w.lineNo === 2);
    expect(line2Warnings.some((w) => w.code === 'KTCN_LED_REQUIRED')).toBe(true);
    expect(
      line2Warnings.some((w) => w.code === 'SHARED_POLICY_CONFLICT' && w.severity === 'WARNING'),
    ).toBe(true);

    const line2Result = validation.lines.find((l) => l.lineNo === 2);
    expect(line2Result?.llmComplianceNotes[0]).toContain('Cần kiểm tra Thông tư/Nghị định');

    // Also verify end-to-end orchestrator evaluateShipmentRules
    tariffQueryCount = 0;
    const evalResult = await evaluateShipmentRules(mockDb, {
      header: {
        invoiceTotal: 300,
        grossWeight: 15,
        netWeight: 12,
        exchangeRate: 25_000,
      },
      lines,
      totalLocalChargeVnd: 750_000,
    });
    expect(tariffQueryCount).toBe(1);
    expect(evalResult.hasErrors).toBe(true);
    expect(evalResult.allocation.totalAllocatedInvoiceCurrency).toBe(30);
  });

  it('emits INVALID_EXCHANGE_RATE when totalLocalChargeVnd > 0 and non-VND exchangeRate is omitted, but not when charge is 0', async () => {
    const mockDb: QueryExecutor = {
      async query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
        if (sql.includes('shared.tariff_items')) {
          return [
            {
              hs8: '94051191',
              mfn_rate: 0.15,
              vat_rate: 0.1,
              fta_rates: {},
            },
          ] as T[];
        }
        return [] as T[];
      },
    };

    const lines: ProposedLine[] = [
      {
        lineNo: 1,
        rawDescription: 'LED Panel Light',
        standardDescriptionVi: 'Đèn LED tấm',
        quantity: 10,
        unit: 'PCE',
        unitPrice: 20,
        invoiceValue: 200,
        selectedHs8: '94051191',
        top3Hs: [{ hs8: '94051191', confidence: 0.95 }],
        confidenceScore: 0.95,
        evidenceSource: 'shared_tariff',
      },
    ];

    const withChargeNoRate = await evaluateShipmentRules(mockDb, {
      header: { currency: 'USD', invoiceTotal: 200 },
      lines,
      totalLocalChargeVnd: 500_000,
    });
    expect(withChargeNoRate.warnings.some((w) => w.code === 'INVALID_EXCHANGE_RATE')).toBe(true);

    const noChargeNoRate = await evaluateShipmentRules(mockDb, {
      header: { currency: 'USD', invoiceTotal: 200 },
      lines,
    });
    expect(noChargeNoRate.warnings.some((w) => w.code === 'INVALID_EXCHANGE_RATE')).toBe(false);
  });

  it('suppresses seeded MVP_COMPLIANCE_RULES when shared.compliance_rules overrides with active = false', async () => {
    const mockDb: QueryExecutor = {
      async query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
        if (sql.includes('shared.tariff_items')) {
          return [
            {
              hs8: '94051191',
              mfn_rate: 0.15,
              vat_rate: 0.1,
              fta_rates: {},
            },
          ] as T[];
        }
        if (sql.includes('shared.compliance_rules')) {
          return [
            {
              id: 'rule-led-qcvn19',
              hs_prefix: '9405',
              rule_type: 'QUALITY_INSPECTION',
              authority: 'BKHCN',
              legal_basis: 'QCVN 19:2019/BKHCN',
              title_vi: 'Disabled LED rule',
              requirement_vi: 'Disabled',
              severity: 'WARNING',
              keywords: ['led'],
              active: false,
            },
          ] as T[];
        }
        return [] as T[];
      },
    };

    const validation = await validateTariffAndPolicies(mockDb, [
      {
        lineNo: 1,
        rawDescription: 'LED Panel Light',
        standardDescriptionVi: 'Đèn LED tấm',
        quantity: 10,
        unit: 'PCE',
        unitPrice: 20,
        invoiceValue: 200,
        selectedHs8: '94051191',
        top3Hs: [{ hs8: '94051191', confidence: 0.95 }],
        confidenceScore: 0.95,
        evidenceSource: 'shared_tariff',
      },
    ]);

    expect(validation.warnings.some((w) => w.code === 'KTCN_LED_REQUIRED')).toBe(false);
    expect(validation.lines[0]?.matchedRuleIds).not.toContain('rule-led-qcvn19');
  });
});
