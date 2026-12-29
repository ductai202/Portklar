import type { QueryExecutor } from '../../db/client';
import {
  MVP_COMPLIANCE_RULES,
  findMatchingComplianceRules,
} from '../masterdata/seedPolicies';
import { normalizeHs8 } from '../masterdata/tariffImporter';
import type { ComplianceRule, ComplianceSeverity } from '../masterdata/types';
import type {
  MatchedTariffInfo,
  ProposedLine,
  RuleWarning,
  ValidatedLine,
  ValidationOutput,
} from './types';

const LLM_REGULATORY_TAG = 'Cần kiểm tra Thông tư/Nghị định';

const RULE_CODE_BY_ID: Record<string, string> = {
  'rule-led-qcvn19': 'KTCN_LED_REQUIRED',
  'rule-lamp-8539': 'KTCN_LAMP_ENERGY_REQUIRED',
  'rule-power-8504': 'KTCN_POWER_SAFETY_CHECK',
  'rule-measuring-9027': 'KTCN_METROLOGY_9027',
  'rule-measuring-9030': 'KTCN_METROLOGY_9030',
  'rule-measuring-9031': 'KTCN_METROLOGY_9031',
  'rule-used-machinery-qd18': 'USED_MACHINERY_QD18',
  'rule-labeling-nd43': 'LABELING_ND43_INFO',
};

interface TariffRow {
  hs8: string;
  mfn_rate: number | string | null;
  vat_rate: number | string | null;
  fta_rates: Record<string, number> | string | null;
}

interface ComplianceRuleRow {
  id: string;
  hs_prefix: string;
  rule_type: string;
  authority: string | null;
  legal_basis: string;
  title_vi: string;
  requirement_vi: string;
  severity: ComplianceSeverity;
  keywords: string[] | string | null;
  active: boolean;
}

function toNullableNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function parseJsonRecord(value: Record<string, number> | string | null): Record<string, number> {
  if (!value) {
    return {};
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as Record<string, number>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return value;
}

function parseKeywords(value: string[] | string | null): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapComplianceSeverity(severity: ComplianceSeverity): RuleWarning['severity'] {
  if (severity === 'BLOCKER') {
    return 'ERROR';
  }
  return severity;
}

function resolveRuleCode(rule: ComplianceRule): string {
  return RULE_CODE_BY_ID[rule.id] ?? `COMPLIANCE_${rule.ruleType.toUpperCase()}`;
}

function formatLlmComplianceNote(note: string): string {
  const trimmed = note.trim();
  if (!trimmed) {
    return LLM_REGULATORY_TAG;
  }
  if (trimmed.includes(LLM_REGULATORY_TAG)) {
    return trimmed;
  }
  return `${LLM_REGULATORY_TAG}: ${trimmed}`;
}

async function loadEffectiveComplianceRules(db: QueryExecutor): Promise<ComplianceRule[]> {
  const rows = await db.query<ComplianceRuleRow>(
    `SELECT id, hs_prefix, rule_type, authority, legal_basis, title_vi, requirement_vi, severity, keywords, active
     FROM shared.compliance_rules
     WHERE active = TRUE`,
  );

  const byId = new Map<string, ComplianceRule>();
  for (const rule of MVP_COMPLIANCE_RULES) {
    byId.set(rule.id, rule);
  }

  if (Array.isArray(rows)) {
    for (const row of rows) {
      byId.set(row.id, {
        id: row.id,
        hsPrefix: row.hs_prefix,
        ruleType: row.rule_type,
        authority: row.authority,
        legalBasis: row.legal_basis,
        titleVi: row.title_vi,
        requirementVi: row.requirement_vi,
        severity: row.severity,
        keywords: parseKeywords(row.keywords),
        active: row.active,
      });
    }
  }

  return Array.from(byId.values());
}

/**
 * Validates proposed HS8 codes in a single batched SQL query against shared.tariff_items,
 * flags stale tenant_memory rate conflicts, attaches KTCN compliance rules, and tags LLM notes.
 */
export async function validateTariffAndPolicies(
  db: QueryExecutor,
  lines: ProposedLine[],
): Promise<ValidationOutput> {
  if (lines.length === 0) {
    return { lines: [], warnings: [] };
  }

  const normalizedByLine = lines.map((line) => normalizeHs8(line.selectedHs8));
  const uniqueHs8 = Array.from(
    new Set(normalizedByLine.filter((hs8): hs8 is string => hs8 !== null)),
  );

  const tariffMap = new Map<string, MatchedTariffInfo>();
  if (uniqueHs8.length > 0) {
    const tariffRows = await db.query<TariffRow>(
      `SELECT hs8, mfn_rate, vat_rate, fta_rates
       FROM shared.tariff_items
       WHERE hs8 = ANY($1)`,
      [uniqueHs8],
    );

    if (Array.isArray(tariffRows)) {
      for (const row of tariffRows) {
        tariffMap.set(row.hs8, {
          hs8: row.hs8,
          mfnRate: toNullableNumber(row.mfn_rate),
          vatRate: toNullableNumber(row.vat_rate),
          ftaRates: parseJsonRecord(row.fta_rates),
        });
      }
    }
  }

  const effectiveRules = await loadEffectiveComplianceRules(db);
  const warnings: RuleWarning[] = [];
  const validatedLines: ValidatedLine[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hs8 = normalizedByLine[i];
    const tariff = hs8 ? tariffMap.get(hs8) ?? null : null;

    if (!hs8 || !tariff) {
      warnings.push({
        code: 'HS_NOT_FOUND',
        severity: 'ERROR',
        category: 'TARIFF',
        lineNo: line.lineNo,
        messageVi: `Mã HS "${line.selectedHs8}" không tồn tại trong biểu thuế AHTN (shared.tariff_items).`,
      });
    } else if (
      line.evidenceSource === 'tenant_memory' &&
      line.memoryTariffRate !== undefined &&
      tariff.mfnRate !== null &&
      Math.abs(line.memoryTariffRate - tariff.mfnRate) > 1e-6
    ) {
      warnings.push({
        code: 'SHARED_POLICY_CONFLICT',
        severity: 'WARNING',
        category: 'TARIFF',
        lineNo: line.lineNo,
        messageVi: `Thuế suất MFN từ tenant_memory (${line.memoryTariffRate}) khác với biểu thuế hiện hành (${tariff.mfnRate}) cho mã HS ${hs8}. Áp dụng mức thuế suất từ shared.tariff_items.`,
      });
    }

    const matchedRules = hs8 ? findMatchingComplianceRules(hs8, effectiveRules) : [];
    for (const rule of matchedRules) {
      warnings.push({
        code: resolveRuleCode(rule),
        severity: mapComplianceSeverity(rule.severity),
        category: 'COMPLIANCE',
        lineNo: line.lineNo,
        messageVi: `${rule.titleVi}: ${rule.requirementVi}`,
        legalRef: rule.legalBasis,
      });
    }

    const taggedNotes = (line.llmComplianceNotes ?? [])
      .filter((note) => note.trim().length > 0)
      .map(formatLlmComplianceNote);

    for (const note of taggedNotes) {
      warnings.push({
        code: 'LLM_COMPLIANCE_NOTE',
        severity: 'INFO',
        category: 'COMPLIANCE',
        lineNo: line.lineNo,
        messageVi: note,
      });
    }

    validatedLines.push({
      lineNo: line.lineNo,
      selectedHs8: line.selectedHs8,
      normalizedHs8: hs8,
      hsExists: tariff !== null,
      tariff,
      matchedRuleIds: matchedRules.map((r) => r.id),
      llmComplianceNotes: taggedNotes,
    });
  }

  return {
    lines: validatedLines,
    warnings,
  };
}
