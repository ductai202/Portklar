import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import { createApp } from '../src/index';
import { signJwt } from '../src/modules/identity/jwt';
import { importEcusQdtqExcel } from '../src/modules/masterdata/ecusQdtqImporter';
import { MVP_COMPLIANCE_RULES, MVP_REGIMES } from '../src/modules/masterdata/seedPolicies';
import { importTariffExcel, normalizeHs8 } from '../src/modules/masterdata/tariffImporter';

interface TariffRow {
  hs8: string;
  description_vi: string;
  description_en: string | null;
  unit: string | null;
  mfn_rate: number | null;
  vat_rate: number | null;
  fta_rates: Record<string, number>;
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
  keywords: string[];
  active: boolean;
}

interface TenantMemoryRow {
  id: string;
  tenant_id: string;
  client_id: string | null;
  source_type: 'ECUS_QDTQ' | 'APPROVED_DRAFT' | 'MANUAL';
  declaration_no: string | null;
  direction: 'IMPORT' | 'EXPORT' | null;
  regime_code: string | null;
  product_description: string;
  normalized_text: string | null;
  hs8: string;
  origin_country: string | null;
  unit: string | null;
  unit_price: number | null;
  currency: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface ClientRow {
  id: string;
  tenant_id: string;
}

function createInMemoryMasterdataDb(): QueryExecutor & {
  clients: ClientRow[];
  tariffItems: TariffRow[];
  complianceRules: ComplianceRuleRow[];
  tenantMemory: TenantMemoryRow[];
  queryCount: number;
} {
  const clients: ClientRow[] = [];
  const tariffItems: TariffRow[] = [];
  const complianceRules: ComplianceRuleRow[] = [];
  const tenantMemory: TenantMemoryRow[] = [];

  const db = {
    clients,
    tariffItems,
    complianceRules,
    tenantMemory,
    queryCount: 0,
    async query<T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      db.queryCount++;
      const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();

      if (normalized.includes('from identity.clients where id = $1 and tenant_id = $2')) {
        const [clientId, tenantId] = params as [string, string];
        return clients.filter((c) => c.id === clientId && c.tenant_id === tenantId) as T[];
      }

      if (normalized.startsWith('insert into shared.tariff_items')) {
        const inserted: TariffRow[] = [];
        for (let i = 0; i < params.length; i += 8) {
          const [
            hs8,
            descriptionVi,
            descriptionEn,
            unit,
            mfnRate,
            vatRate,
            ftaRatesRaw,
            versionYear,
          ] = params.slice(i, i + 8) as [
            string,
            string,
            string | null,
            string | null,
            number | null,
            number | null,
            string | Record<string, number>,
            number,
          ];
          const ftaRates =
            typeof ftaRatesRaw === 'string' ? JSON.parse(ftaRatesRaw) : (ftaRatesRaw ?? {});
          const row: TariffRow = {
            hs8,
            description_vi: descriptionVi,
            description_en: descriptionEn ?? null,
            unit: unit ?? null,
            mfn_rate: mfnRate ?? null,
            vat_rate: vatRate ?? null,
            fta_rates: ftaRates,
            version_year: versionYear,
            updated_at: new Date().toISOString(),
          };
          const idx = tariffItems.findIndex((t) => t.hs8 === hs8);
          if (idx >= 0) {
            tariffItems[idx] = row;
          } else {
            tariffItems.push(row);
          }
          inserted.push(row);
        }
        return inserted as T[];
      }

      if (normalized.includes('from shared.tariff_items where hs8 =')) {
        const hs8 = String(params[0]);
        return tariffItems.filter((t) => t.hs8 === hs8) as T[];
      }

      if (normalized.includes('from shared.compliance_rules')) {
        const hs8 = String(params[0] ?? '');
        return complianceRules.filter(
          (r) =>
            r.active &&
            (r.hs_prefix === '' || r.hs_prefix === '*' || hs8.startsWith(r.hs_prefix)),
        ) as T[];
      }

      if (normalized.startsWith('insert into tenant_memory.entries')) {
        const inserted: TenantMemoryRow[] = [];
        for (let i = 0; i < params.length; i += 14) {
          const [
            id,
            tenantId,
            clientId,
            declarationNo,
            direction,
            regimeCode,
            productDescription,
            normalizedText,
            hs8,
            originCountry,
            unit,
            unitPrice,
            currency,
            metadataRaw,
          ] = params.slice(i, i + 14) as [
            string,
            string,
            string | null,
            string | null,
            TenantMemoryRow['direction'],
            string | null,
            string,
            string | null,
            string,
            string | null,
            string | null,
            number | null,
            string | null,
            string | Record<string, unknown>,
          ];
          const metadata =
            typeof metadataRaw === 'string' ? JSON.parse(metadataRaw) : (metadataRaw ?? {});
          const row: TenantMemoryRow = {
            id,
            tenant_id: tenantId,
            client_id: clientId ?? null,
            source_type: 'ECUS_QDTQ',
            declaration_no: declarationNo ?? null,
            direction: direction ?? null,
            regime_code: regimeCode ?? null,
            product_description: productDescription,
            normalized_text: normalizedText ?? null,
            hs8,
            origin_country: originCountry ?? null,
            unit: unit ?? null,
            unit_price: unitPrice ?? null,
            currency: currency ?? null,
            metadata,
            created_at: new Date().toISOString(),
          };
          tenantMemory.push(row);
          inserted.push(row);
        }
        return inserted as T[];
      }

      if (normalized.includes('from tenant_memory.entries') && normalized.includes('where tenant_id =')) {
        const tenantId = String(params[0]);
        let rows = tenantMemory.filter((m) => m.tenant_id === tenantId);
        if (params.length > 1 && params[1] !== undefined && params[1] !== null) {
          const pattern = String(params[1]).replace(/%/g, '').toLowerCase();
          rows = rows.filter(
            (m) =>
              m.product_description.toLowerCase().includes(pattern) ||
              (m.normalized_text ?? '').toLowerCase().includes(pattern) ||
              m.hs8.includes(pattern),
          );
        }
        return rows as T[];
      }

      throw new Error(`Unhandled SQL in mock DB: ${sql}`);
    },
  };
  return db;
}

async function buildTariffWorkbookBuffer(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('AHTN');
  ws.addRow(['Mã HS', 'Mô tả', 'English Description', 'ĐVT', 'MFN', 'VAT']);
  ws.addRow(['9405.11.91', 'Đèn LED chiếu sáng', 'LED luminaires', 'Cái', '10%', '8%']);
  ws.addRow(['8504.40.90', 'Bộ nguồn chuyển mạch', 'Static converters', 'Cái', 10, 0.1]);
  ws.addRow(['9027 50 00', 'Máy quang phổ UV-Vis', 'Spectrometers', 'Cái', '0.00', '10%']);
  ws.addRow(['INVALID', 'Dòng lỗi thiếu HS8', 'Invalid', 'Cái', '5%', '8%']);
  ws.addRow(['9405.11', 'HS6 không hợp lệ', 'Too short', 'Cái', '5%', '8%']);
  const out = await wb.xlsx.writeBuffer();
  return out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;
}

async function buildEcusWorkbookBuffer(sheetType: 'TKN' | 'TKX'): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const headerSheet = wb.addWorksheet(sheetType);
  headerSheet.addRow(['Số tờ khai', 'Mã loại hình', 'Ngày đăng ký']);
  headerSheet.addRow([
    sheetType === 'TKN' ? '105999888777' : '305999888777',
    sheetType === 'TKN' ? 'A11' : 'B11',
    '2026-03-15',
  ]);

  const hangSheet = wb.addWorksheet('HANG');
  hangSheet.addRow(['Mã HS', 'Tên hàng', 'Xuất xứ', 'ĐVT', 'Đơn giá', 'Mã tiền tệ']);
  if (sheetType === 'TKN') {
    hangSheet.addRow([
      '9405.11.91',
      'Đèn LED nhà xưởng 100W model PL-100',
      'CN',
      'PCE',
      24.5,
      'USD',
    ]);
    hangSheet.addRow(['85044090', 'Nguồn driver LED 100W IP65', 'CN', 'PCE', 8.2, 'USD']);
  } else {
    hangSheet.addRow([
      '9405.42.90',
      'Đèn đường LED xuất khẩu 150W',
      'VN',
      'PCE',
      45.0,
      'USD',
    ]);
  }
  const out = await wb.xlsx.writeBuffer();
  return out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;
}

describe('MasterData & Knowledge Module', () => {
  const JWT_SECRET = 'test-masterdata-secret-32-chars!!';

  it('normalizes dotted/spaced HS8 codes and rejects invalid inputs', () => {
    expect(normalizeHs8('9405.11.91')).toBe('94051191');
    expect(normalizeHs8(' 9405 11-91 ')).toBe('94051191');
    expect(normalizeHs8('94051191')).toBe('94051191');
    expect(normalizeHs8('9405.11')).toBeNull();
    expect(normalizeHs8('9405119100')).toBeNull();
    expect(normalizeHs8('9405119A')).toBeNull();
    expect(normalizeHs8('')).toBeNull();
  });

  it('normalizes dotted HS codes during tariff Excel import and skips invalid rows', async () => {
    const db = createInMemoryMasterdataDb();
    const buffer = await buildTariffWorkbookBuffer();

    const result = await importTariffExcel(db, buffer, 2026);
    expect(result).toEqual({ imported: 3, skipped: 2 });
    expect(db.tariffItems).toHaveLength(3);

    const led = db.tariffItems.find((t) => t.hs8 === '94051191');
    expect(led).toBeDefined();
    expect(led?.mfn_rate).toBe(0.1);
    expect(led?.vat_rate).toBe(0.08);
    expect(led?.version_year).toBe(2026);

    const power = db.tariffItems.find((t) => t.hs8 === '85044090');
    expect(power?.mfn_rate).toBe(0.1);
    expect(power?.vat_rate).toBe(0.1);

    const spectro = db.tariffItems.find((t) => t.hs8 === '90275000');
    expect(spectro?.mfn_rate).toBe(0);
    expect(spectro?.vat_rate).toBe(0.1);
  });

  it('parses ECUS ToKhaiHQ7N_QDTQ (TKN + HANG) and ToKhaiHQ7X_QDTQ (TKX + HANG) into tenant_memory scoped to tenantId', async () => {
    const db = createInMemoryMasterdataDb();

    const importBuf = await buildEcusWorkbookBuffer('TKN');
    const importRes = await importEcusQdtqExcel(db, importBuf, 'tenant-a', 'client-1');
    expect(importRes).toEqual({
      imported: 2,
      direction: 'IMPORT',
      declarationNo: '105999888777',
    });

    const exportBuf = await buildEcusWorkbookBuffer('TKX');
    const exportRes = await importEcusQdtqExcel(db, exportBuf, 'tenant-a');
    expect(exportRes).toEqual({
      imported: 1,
      direction: 'EXPORT',
      declarationNo: '305999888777',
    });

    expect(db.tenantMemory).toHaveLength(3);
    expect(db.tenantMemory[0]).toMatchObject({
      tenant_id: 'tenant-a',
      client_id: 'client-1',
      source_type: 'ECUS_QDTQ',
      declaration_no: '105999888777',
      direction: 'IMPORT',
      regime_code: 'A11',
      hs8: '94051191',
      origin_country: 'CN',
      unit: 'PCE',
      unit_price: 24.5,
      currency: 'USD',
    });
    expect(db.tenantMemory[2]).toMatchObject({
      tenant_id: 'tenant-a',
      client_id: null,
      direction: 'EXPORT',
      regime_code: 'B11',
      hs8: '94054290',
    });
  });

  it('never leaks tenant_memory rows across tenants on GET /api/masterdata/memory', async () => {
    const db = createInMemoryMasterdataDb();
    db.tenantMemory.push(
      {
        id: 'mem-a',
        tenant_id: 'tenant-a',
        client_id: null,
        source_type: 'ECUS_QDTQ',
        declaration_no: '100001',
        direction: 'IMPORT',
        regime_code: 'A11',
        product_description: 'Đèn LED nhà xưởng 100W',
        normalized_text: 'den led nha xuong 100w',
        hs8: '94051191',
        origin_country: 'CN',
        unit: 'PCE',
        unit_price: 20,
        currency: 'USD',
        metadata: {},
        created_at: new Date().toISOString(),
      },
      {
        id: 'mem-b',
        tenant_id: 'tenant-b',
        client_id: null,
        source_type: 'ECUS_QDTQ',
        declaration_no: '100002',
        direction: 'IMPORT',
        regime_code: 'A11',
        product_description: 'Đèn LED nhà xưởng 100W',
        normalized_text: 'den led nha xuong 100w',
        hs8: '94051199',
        origin_country: 'CN',
        unit: 'PCE',
        unit_price: 21,
        currency: 'USD',
        metadata: {},
        created_at: new Date().toISOString(),
      },
    );

    const app = createApp({ db, jwtSecret: JWT_SECRET });
    const tokenB = await signJwt(
      {
        tenantId: 'tenant-b',
        userId: 'user-b',
        email: 'b@example.com',
        role: 'Declarant',
      },
      JWT_SECRET,
    );

    const res = await app.request('/api/masterdata/memory?q=LED', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ hs8: string; tenantId: string }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0].hs8).toBe('94051199');
    expect(body.items[0].tenantId).toBe('tenant-b');
  });

  it('imports tariff & ECUS via HTTP routes and returns tariff with compliance rules', async () => {
    const db = createInMemoryMasterdataDb();
    db.clients.push({ id: 'cli-99', tenant_id: 'tenant-1' });
    const app = createApp({ db, jwtSecret: JWT_SECRET });
    const token = await signJwt(
      {
        tenantId: 'tenant-1',
        userId: 'user-1',
        email: 'ops@example.com',
        role: 'Admin',
      },
      JWT_SECRET,
    );

    // Unauthenticated check
    const unauth = await app.request('/api/masterdata/tariff/94051191');
    expect(unauth.status).toBe(401);

    // Import tariff via multipart form-data
    const tariffBuf = await buildTariffWorkbookBuffer();
    const tariffForm = new FormData();
    tariffForm.append(
      'file',
      new Blob([tariffBuf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'ahtn-2026.xlsx',
    );
    const tariffRes = await app.request('/api/masterdata/tariff/import?versionYear=2026', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: tariffForm,
    });
    expect(tariffRes.status).toBe(200);
    const tariffJson = (await tariffRes.json()) as { imported: number; skipped: number };
    expect(tariffJson.imported).toBe(3);

    // Query HS8 tariff + compliance rules
    const getRes = await app.request('/api/masterdata/tariff/9405.11.91', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      item: { hs8: string; mfnRate: number };
      complianceRules: Array<{ hsPrefix: string; legalBasis: string }>;
    };
    expect(getJson.item.hs8).toBe('94051191');
    expect(getJson.item.mfnRate).toBe(0.1);
    expect(getJson.complianceRules.length).toBeGreaterThan(0);

    // Import ECUS via multipart form-data
    const ecusBuf = await buildEcusWorkbookBuffer('TKN');
    const ecusForm = new FormData();
    ecusForm.append(
      'file',
      new Blob([ecusBuf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'ToKhaiHQ7N_QDTQ_2026.xlsx',
    );
    const ecusRes = await app.request('/api/masterdata/memory/import-ecus?clientId=cli-99', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: ecusForm,
    });
    expect(ecusRes.status).toBe(200);
    const ecusJson = (await ecusRes.json()) as {
      imported: number;
      direction: string;
      declarationNo: string;
    };
    expect(ecusJson).toEqual({
      imported: 2,
      direction: 'IMPORT',
      declarationNo: '105999888777',
    });

    // Verify MVP policies exported
    expect(MVP_REGIMES.map((r) => r.code)).toEqual(['A11', 'A12', 'B11']);
    expect(MVP_COMPLIANCE_RULES.some((r) => r.hsPrefix === '9405')).toBe(true);
    expect(MVP_COMPLIANCE_RULES.some((r) => r.hsPrefix === '9027')).toBe(true);
    expect(MVP_COMPLIANCE_RULES.some((r) => r.legalBasis.includes('18/2019'))).toBe(true);
    expect(MVP_COMPLIANCE_RULES.some((r) => r.legalBasis.includes('43/2017'))).toBe(true);
  });

  it('batches SQL inserts and deduplicates duplicate HS8 rows in tariff import (last row wins)', async () => {
    const db = createInMemoryMasterdataDb();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('AHTN');
    ws.addRow(['Mã HS', 'Mô tả', 'MFN']);
    ws.addRow(['9405.11.91', 'Đèn LED cũ', '15%']);
    ws.addRow(['9405.11.91', 'Đèn LED mới nhất', '10%']);
    ws.addRow(['8504.40.90', 'Bộ nguồn', '5%']);
    const out = await wb.xlsx.writeBuffer();
    const buf = out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;

    const result = await importTariffExcel(db, buf, 2026);
    expect(result).toEqual({ imported: 2, skipped: 0 });
    expect(db.queryCount).toBe(1);
    const led = db.tariffItems.find((t) => t.hs8 === '94051191');
    expect(led?.description_vi).toBe('Đèn LED mới nhất');
    expect(led?.mfn_rate).toBe(0.1);
  });

  it('parses ECUS vertical key-value TKN layout without grabbing next row label', async () => {
    const db = createInMemoryMasterdataDb();
    const wb = new ExcelJS.Workbook();
    const tkn = wb.addWorksheet('TKN');
    tkn.addRow(['Số tờ khai', '105999888777']);
    tkn.addRow(['Mã loại hình', 'A12']);

    const hang = wb.addWorksheet('HANG');
    hang.addRow(['Mã HS', 'Tên hàng', 'ĐVT', 'Đơn giá', 'Mã tiền tệ']);
    hang.addRow(['9405.11.91', 'Đèn LED sản xuất', 'PCE', 12.5, 'USD']);

    const out = await wb.xlsx.writeBuffer();
    const buf = out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;

    const res = await importEcusQdtqExcel(db, buf, 'tenant-kv');
    expect(res).toEqual({
      imported: 1,
      direction: 'IMPORT',
      declarationNo: '105999888777',
    });
    expect(db.queryCount).toBe(1);
    expect(db.tenantMemory[0].regime_code).toBe('A12');
    expect(db.tenantMemory[0].declaration_no).toBe('105999888777');
  });

  it('rejects cross-tenant clientId with 404 on POST /api/masterdata/memory/import-ecus', async () => {
    const db = createInMemoryMasterdataDb();
    db.clients.push({ id: 'cli-a', tenant_id: 'tenant-a' });
    const app = createApp({ db, jwtSecret: JWT_SECRET });

    const tokenB = await signJwt(
      {
        tenantId: 'tenant-b',
        userId: 'user-b',
        email: 'b@example.com',
        role: 'Admin',
      },
      JWT_SECRET,
    );

    const ecusBuf = await buildEcusWorkbookBuffer('TKN');
    const form = new FormData();
    form.append(
      'file',
      new Blob([ecusBuf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'ToKhaiHQ7N_QDTQ.xlsx',
    );

    const res = await app.request('/api/masterdata/memory/import-ecus?clientId=cli-a', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: form,
    });
    expect(res.status).toBe(404);
    expect(db.tenantMemory).toHaveLength(0);
  });

  it('enforces Admin role on POST /api/masterdata/tariff/import and returns 400 vs 500 cleanly', async () => {
    const db = createInMemoryMasterdataDb();
    const app = createApp({ db, jwtSecret: JWT_SECRET });

    const declarantToken = await signJwt(
      {
        tenantId: 'tenant-1',
        userId: 'user-decl',
        email: 'decl@example.com',
        role: 'Declarant',
      },
      JWT_SECRET,
    );
    const adminToken = await signJwt(
      {
        tenantId: 'tenant-1',
        userId: 'user-admin',
        email: 'admin@example.com',
        role: 'Admin',
      },
      JWT_SECRET,
    );

    const tariffBuf = await buildTariffWorkbookBuffer();

    // Non-admin -> 403
    const forbiddenRes = await app.request('/api/masterdata/tariff/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${declarantToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: tariffBuf,
    });
    expect(forbiddenRes.status).toBe(403);

    // Malformed workbook -> 400
    const badRes = await app.request('/api/masterdata/tariff/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array([1, 2, 3, 4]).buffer,
    });
    expect(badRes.status).toBe(400);

    // Unexpected DB failure -> generic 500 without leaking DB error details
    const failingDb: QueryExecutor = {
      async query() {
        throw new Error('PG_SECRET_CONNECTION_STRING_LEAK');
      },
    };
    const failingApp = createApp({ db: failingDb, jwtSecret: JWT_SECRET });
    const errRes = await failingApp.request('/api/masterdata/tariff/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: tariffBuf,
    });
    expect(errRes.status).toBe(500);
    const errJson = (await errRes.json()) as { error: string };
    expect(errJson.error).toBe('Internal server error');
    expect(JSON.stringify(errJson)).not.toContain('PG_SECRET_CONNECTION_STRING_LEAK');
  });
});
