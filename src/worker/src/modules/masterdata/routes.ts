import { Hono, type Context } from 'hono';
import type { QueryExecutor } from '../../db/client';
import type { AppVariables, Env } from '../../env';
import { authMiddleware } from '../identity/middleware';
import { importEcusQdtqExcel } from './ecusQdtqImporter';
import { findMatchingComplianceRules } from './seedPolicies';
import { importTariffExcel, normalizeHs8 } from './tariffImporter';
import {
  WorkbookImportError,
  type ComplianceRule,
  type Direction,
  type MemorySourceType,
} from './types';

interface TariffRow {
  hs8: string;
  description_vi: string;
  description_en: string | null;
  unit: string | null;
  mfn_rate: number | string | null;
  vat_rate: number | string | null;
  fta_rates: Record<string, number> | string;
  version_year: number;
  updated_at: string;
}

interface ComplianceRuleRow {
  id: string;
  hs_prefix: string;
  rule_type: string;
  authority: string | null;
  legal_basis: string;
  title_vi: string;
  requirement_vi: string;
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  keywords: string[] | string;
  active: boolean;
}

interface TenantMemoryRow {
  id: string;
  tenant_id: string;
  client_id: string | null;
  source_type: MemorySourceType;
  declaration_no: string | null;
  direction: Direction | null;
  regime_code: string | null;
  product_description: string;
  normalized_text: string | null;
  hs8: string;
  origin_country: string | null;
  unit: string | null;
  unit_price: number | string | null;
  currency: string | null;
  metadata: Record<string, unknown> | string;
  created_at: string;
}

function toNullableNumber(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseJsonField<T>(val: T | string, fallback: T): T {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val ?? fallback;
}

function mapComplianceRule(row: ComplianceRuleRow): ComplianceRule {
  return {
    id: row.id,
    hsPrefix: row.hs_prefix,
    ruleType: row.rule_type,
    authority: row.authority,
    legalBasis: row.legal_basis,
    titleVi: row.title_vi,
    requirementVi: row.requirement_vi,
    severity: row.severity,
    keywords: parseJsonField<string[]>(row.keywords, []),
    active: row.active,
  };
}

async function extractUploadedExcel(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
): Promise<{ buffer: ArrayBuffer; clientId?: string } | null> {
  const contentType = c.req.header('Content-Type') ?? '';
  if (contentType.includes('multipart/form-data')) {
    const formData = await c.req.formData().catch(() => null);
    if (!formData) return null;
    const file = formData.get('file') as unknown;
    if (!file || typeof file === 'string' || typeof (file as Blob).arrayBuffer !== 'function') {
      return null;
    }
    const clientIdField = formData.get('clientId');
    const clientId = typeof clientIdField === 'string' && clientIdField.trim() ? clientIdField.trim() : undefined;
    return { buffer: await (file as Blob).arrayBuffer(), clientId };
  }

  const buffer = await c.req.arrayBuffer().catch(() => null);
  if (!buffer || buffer.byteLength === 0) {
    return null;
  }
  return { buffer };
}

export interface MasterdataRoutesDeps {
  db: QueryExecutor;
  jwtSecret?: string;
}

export function createMasterdataRoutes(deps: MasterdataRoutesDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use('*', authMiddleware(deps.jwtSecret));

  app.post('/tariff/import', async (c) => {
    const tenant = c.get('tenant');
    if (tenant.role !== 'Admin') {
      return c.json({ error: 'Forbidden: Admin role required' }, 403);
    }

    const uploaded = await extractUploadedExcel(c);
    if (!uploaded) {
      return c.json({ error: 'Missing Excel file in request body or multipart form field "file"' }, 400);
    }

    const rawYear = c.req.query('versionYear');
    const versionYear = rawYear ? Number(rawYear) : new Date().getFullYear();
    if (!Number.isInteger(versionYear) || versionYear < 2000 || versionYear > 2100) {
      return c.json({ error: 'Invalid versionYear query parameter' }, 400);
    }

    try {
      const result = await importTariffExcel(deps.db, uploaded.buffer, versionYear);
      return c.json({ ...result, versionYear });
    } catch (err) {
      if (err instanceof WorkbookImportError) {
        return c.json({ error: err.message }, 400);
      }
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/tariff/:hs8', async (c) => {
    const hs8 = normalizeHs8(c.req.param('hs8'));
    if (!hs8) {
      return c.json({ error: 'Invalid HS8 code' }, 400);
    }

    const rows = await deps.db.query<TariffRow>(
      `SELECT hs8, description_vi, description_en, unit, mfn_rate, vat_rate, fta_rates, version_year, updated_at
       FROM shared.tariff_items WHERE hs8 = $1 LIMIT 1`,
      [hs8],
    );

    if (rows.length === 0) {
      return c.json({ error: 'Tariff item not found' }, 404);
    }

    const row = rows[0];
    const dbRules = await deps.db.query<ComplianceRuleRow>(
      `SELECT id, hs_prefix, rule_type, authority, legal_basis, title_vi, requirement_vi, severity, keywords, active
       FROM shared.compliance_rules
       WHERE active = TRUE AND ($1 LIKE hs_prefix || '%' OR hs_prefix = '' OR hs_prefix = '*')`,
      [hs8],
    );

    const complianceRules =
      dbRules.length > 0 ? dbRules.map(mapComplianceRule) : findMatchingComplianceRules(hs8);

    return c.json({
      item: {
        hs8: row.hs8,
        descriptionVi: row.description_vi,
        descriptionEn: row.description_en,
        unit: row.unit,
        mfnRate: toNullableNumber(row.mfn_rate),
        vatRate: toNullableNumber(row.vat_rate),
        ftaRates: parseJsonField<Record<string, number>>(row.fta_rates, {}),
        versionYear: row.version_year,
        updatedAt: row.updated_at,
      },
      complianceRules,
    });
  });

  app.post('/memory/import-ecus', async (c) => {
    const tenant = c.get('tenant');
    const uploaded = await extractUploadedExcel(c);
    if (!uploaded) {
      return c.json({ error: 'Missing ECUS Excel file in request body or multipart form field "file"' }, 400);
    }

    const queryClientId = c.req.query('clientId')?.trim() || undefined;
    const clientId = uploaded.clientId ?? queryClientId;

    if (clientId) {
      const owned = await deps.db.query<{ id: string }>(
        'SELECT id FROM identity.clients WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [clientId, tenant.tenantId],
      );
      if (owned.length === 0) {
        return c.json({ error: 'Client not found for this tenant' }, 404);
      }
    }

    try {
      const result = await importEcusQdtqExcel(deps.db, uploaded.buffer, tenant.tenantId, clientId);
      return c.json(result);
    } catch (err) {
      if (err instanceof WorkbookImportError) {
        return c.json({ error: err.message }, 400);
      }
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/memory', async (c) => {
    const tenant = c.get('tenant');
    const q = c.req.query('q')?.trim();

    let rows: TenantMemoryRow[];
    if (q) {
      const likePattern = `%${q}%`;
      rows = await deps.db.query<TenantMemoryRow>(
        `SELECT id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
                product_description, normalized_text, hs8, origin_country, unit, unit_price, currency, metadata, created_at
         FROM tenant_memory.entries
         WHERE tenant_id = $1
           AND (product_description ILIKE $2 OR normalized_text ILIKE $2 OR hs8 LIKE $2)
         ORDER BY created_at DESC
         LIMIT 100`,
        [tenant.tenantId, likePattern],
      );
    } else {
      rows = await deps.db.query<TenantMemoryRow>(
        `SELECT id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
                product_description, normalized_text, hs8, origin_country, unit, unit_price, currency, metadata, created_at
         FROM tenant_memory.entries
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [tenant.tenantId],
      );
    }

    return c.json({
      items: rows.map((row) => ({
        id: row.id,
        tenantId: row.tenant_id,
        clientId: row.client_id,
        sourceType: row.source_type,
        declarationNo: row.declaration_no,
        direction: row.direction,
        regimeCode: row.regime_code,
        productDescription: row.product_description,
        normalizedText: row.normalized_text,
        hs8: row.hs8,
        originCountry: row.origin_country,
        unit: row.unit,
        unitPrice: toNullableNumber(row.unit_price),
        currency: row.currency,
        metadata: parseJsonField<Record<string, unknown>>(row.metadata, {}),
        createdAt: row.created_at,
      })),
    });
  });

  return app;
}
