import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import { createApp } from '../src/index';
import {
  approveShipmentAndLearn,
  ShipmentNotFoundError,
} from '../src/modules/export/approvalService';
import {
  ECUS_EXPORT_HEADERS,
  ECUS_IMPORT_HEADERS,
  exportEcusExportXlsx,
  exportEcusImportXlsx,
  type FullShipmentExport,
} from '../src/modules/export/ecusExcelExporter';
import {
  parsePortklarXml,
  PortklarXmlError,
  serializePortklarXml,
} from '../src/modules/export/portklarXml';
import { signJwt } from '../src/modules/identity/jwt';

const JWT_SECRET = 'test-jwt-secret-export';

interface ClientRow {
  id: string;
  tenant_id: string;
}

interface ShipmentRow {
  id: string;
  tenant_id: string;
  client_id: string;
  reference_no: string;
  direction: 'IMPORT' | 'EXPORT';
  regime_code: 'A11' | 'A12' | 'B11';
  status: 'DRAFT' | 'UPLOADED' | 'PROCESSING' | 'READY_FOR_REVIEW' | 'APPROVED' | 'EXPORTED';
  incoterms: string | null;
  currency: string;
  exchange_rate: number | null;
  header_data: Record<string, unknown>;
  progress_pct: number;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LineItemRow {
  id: string;
  tenant_id: string;
  shipment_id: string;
  line_no: number;
  description_raw: string;
  description_vi: string | null;
  origin_country: string | null;
  quantity: number;
  unit: string | null;
  unit_price: number;
  invoice_value: number;
  currency: string;
  allocated_charge_vnd: number;
  hs8_proposed: string | null;
  hs8_final: string | null;
  mfn_rate: number | null;
  vat_rate: number | null;
  fta_code: string | null;
  classification_tier: string | null;
  confidence: number | null;
  rationale: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface WarningRow {
  id: string;
  tenant_id: string;
  shipment_id: string;
  line_item_id: string | null;
  code: string;
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  message_vi: string;
  legal_basis: string | null;
  resolved: boolean;
  created_at: string;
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
}

function createInMemoryExportDb(): QueryExecutor & {
  clients: ClientRow[];
  shipments: ShipmentRow[];
  lineItems: LineItemRow[];
  warnings: WarningRow[];
  tenantMemory: TenantMemoryRow[];
  queries: Array<{ sql: string; params: unknown[] }>;
} {
  const clients: ClientRow[] = [];
  const shipments: ShipmentRow[] = [];
  const lineItems: LineItemRow[] = [];
  const warnings: WarningRow[] = [];
  const tenantMemory: TenantMemoryRow[] = [];
  const queries: Array<{ sql: string; params: unknown[] }> = [];

  return {
    clients,
    shipments,
    lineItems,
    warnings,
    tenantMemory,
    queries,
    async query<T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      queries.push({ sql, params });
      const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();

      if (normalized.includes('from identity.clients where id = $1 and tenant_id = $2')) {
        const [clientId, tenantId] = params as [string, string];
        return clients.filter((c) => c.id === clientId && c.tenant_id === tenantId) as T[];
      }

      if (normalized.includes('from shipments.shipments where id = $1 and tenant_id = $2')) {
        const [shipmentId, tenantId] = params as [string, string];
        return shipments.filter((s) => s.id === shipmentId && s.tenant_id === tenantId) as T[];
      }

      if (normalized.startsWith('update shipments.shipments set status = \'approved\'')) {
        const [approvedBy, shipmentId, tenantId] = params as [string | null, string, string];
        const row = shipments.find((s) => s.id === shipmentId && s.tenant_id === tenantId);
        if (!row) return [] as T[];
        row.status = 'APPROVED';
        row.approved_by = approvedBy;
        row.approved_at = new Date().toISOString();
        row.updated_at = row.approved_at;
        return [row] as T[];
      }

      if (normalized.startsWith('update shipments.shipments set status = \'exported\'')) {
        const [shipmentId, tenantId] = params as [string, string];
        const row = shipments.find(
          (s) => s.id === shipmentId && s.tenant_id === tenantId && s.status === 'APPROVED',
        );
        if (!row) return [] as T[];
        row.status = 'EXPORTED';
        row.updated_at = new Date().toISOString();
        return [row] as T[];
      }

      if (normalized.startsWith('insert into shipments.shipments')) {
        const [
          id,
          tenantId,
          clientId,
          referenceNo,
          direction,
          regimeCode,
          status,
          incoterms,
          currency,
          exchangeRate,
          headerDataJson,
          progressPct,
          createdBy,
        ] = params as [
          string,
          string,
          string,
          string,
          'IMPORT' | 'EXPORT',
          'A11' | 'A12' | 'B11',
          ShipmentRow['status'],
          string | null,
          string,
          number | null,
          string,
          number,
          string | null,
        ];
        const now = new Date().toISOString();
        const row: ShipmentRow = {
          id,
          tenant_id: tenantId,
          client_id: clientId,
          reference_no: referenceNo,
          direction,
          regime_code: regimeCode,
          status,
          incoterms,
          currency,
          exchange_rate: exchangeRate,
          header_data: JSON.parse(headerDataJson) as Record<string, unknown>,
          progress_pct: progressPct,
          created_by: createdBy,
          approved_by: null,
          approved_at: null,
          created_at: now,
          updated_at: now,
        };
        shipments.push(row);
        return [row] as T[];
      }

      if (
        normalized.includes(
          'from shipments.line_items where shipment_id = $1 and tenant_id = $2',
        )
      ) {
        const [shipmentId, tenantId] = params as [string, string];
        return lineItems
          .filter((l) => l.shipment_id === shipmentId && l.tenant_id === tenantId)
          .sort((a, b) => a.line_no - b.line_no) as T[];
      }

      if (normalized.startsWith('insert into shipments.line_items')) {
        const colsPerRow = 18;
        const rowCount = Math.floor(params.length / colsPerRow);
        const inserted: LineItemRow[] = [];
        const now = new Date().toISOString();
        for (let i = 0; i < rowCount; i++) {
          const base = i * colsPerRow;
          const row: LineItemRow = {
            id: params[base] as string,
            tenant_id: params[base + 1] as string,
            shipment_id: params[base + 2] as string,
            line_no: params[base + 3] as number,
            description_raw: params[base + 4] as string,
            description_vi: params[base + 5] as string | null,
            origin_country: params[base + 6] as string | null,
            quantity: params[base + 7] as number,
            unit: params[base + 8] as string | null,
            unit_price: params[base + 9] as number,
            invoice_value: params[base + 10] as number,
            currency: params[base + 11] as string,
            allocated_charge_vnd: params[base + 12] as number,
            hs8_proposed: params[base + 13] as string | null,
            hs8_final: params[base + 14] as string | null,
            mfn_rate: params[base + 15] as number | null,
            vat_rate: params[base + 16] as number | null,
            fta_code: null,
            classification_tier: null,
            confidence: null,
            rationale: null,
            metadata: JSON.parse(params[base + 17] as string) as Record<string, unknown>,
            created_at: now,
            updated_at: now,
          };
          lineItems.push(row);
          inserted.push(row);
        }
        return inserted as T[];
      }

      if (
        normalized.includes(
          'from shipments.warnings where shipment_id = $1 and tenant_id = $2',
        )
      ) {
        const [shipmentId, tenantId] = params as [string, string];
        return warnings.filter(
          (w) => w.shipment_id === shipmentId && w.tenant_id === tenantId,
        ) as T[];
      }

      if (normalized.startsWith('insert into shipments.warnings')) {
        const colsPerRow = 9;
        const rowCount = Math.floor(params.length / colsPerRow);
        const inserted: WarningRow[] = [];
        const now = new Date().toISOString();
        for (let i = 0; i < rowCount; i++) {
          const base = i * colsPerRow;
          const row: WarningRow = {
            id: params[base] as string,
            tenant_id: params[base + 1] as string,
            shipment_id: params[base + 2] as string,
            line_item_id: params[base + 3] as string | null,
            code: params[base + 4] as string,
            severity: params[base + 5] as WarningRow['severity'],
            message_vi: params[base + 6] as string,
            legal_basis: params[base + 7] as string | null,
            resolved: Boolean(params[base + 8]),
            created_at: now,
          };
          warnings.push(row);
          inserted.push(row);
        }
        return inserted as T[];
      }

      if (normalized.startsWith('insert into tenant_memory.entries')) {
        const colsPerRow = 14;
        const rowCount = Math.floor(params.length / colsPerRow);
        const inserted: TenantMemoryRow[] = [];
        for (let i = 0; i < rowCount; i++) {
          const base = i * colsPerRow;
          const row: TenantMemoryRow = {
            id: params[base] as string,
            tenant_id: params[base + 1] as string,
            client_id: params[base + 2] as string | null,
            source_type: 'APPROVED_DRAFT',
            declaration_no: params[base + 3] as string | null,
            direction: params[base + 4] as 'IMPORT' | 'EXPORT' | null,
            regime_code: params[base + 5] as string | null,
            product_description: params[base + 6] as string,
            normalized_text: params[base + 7] as string | null,
            hs8: params[base + 8] as string,
            origin_country: params[base + 9] as string | null,
            unit: params[base + 10] as string | null,
            unit_price: params[base + 11] as number | null,
            currency: params[base + 12] as string | null,
            metadata: JSON.parse(params[base + 13] as string) as Record<string, unknown>,
          };
          tenantMemory.push(row);
          inserted.push(row);
        }
        return inserted as T[];
      }

      throw new Error(`Unexpected SQL in test mock: ${sql}`);
    },
  };
}

function makeSampleShipment(
  direction: 'IMPORT' | 'EXPORT',
  lineCount: number,
): FullShipmentExport {
  const lines = Array.from({ length: lineCount }, (_, idx) => {
    const lineNo = idx + 1;
    const qty = 10 + idx;
    const unitPrice = 12.34;
    return {
      lineNo,
      itemCode: `SKU-${lineNo}`,
      descriptionRaw: `Valve stainless steel #${lineNo} & gasket <A>`,
      standardDescriptionVi: `Van thép không gỉ #${lineNo} & gioăng cao su <loại A>`,
      selectedHs8: '84818099',
      originCountry: 'CN',
      quantity: qty,
      unit: 'PCE',
      quantity2: qty,
      unit2: 'PCE',
      unitPrice,
      invoiceValue: Number((qty * unitPrice).toFixed(4)),
      currency: 'USD',
      taxableUnitPrice: unitPrice,
      taxableValue: Number((qty * unitPrice).toFixed(4)),
      allocatedChargeVnd: 500000,
      importTariffCode: 'B01',
      mfnRate: 5,
      importDutyAmount: 100000,
      exciseTariffCode: '',
      exciseRate: 0,
      exciseAmount: 0,
      envTariffCode: '',
      envRate: 0,
      envAmount: 0,
      vatTariffCode: 'VB200',
      vatRate: 10,
      vatAmount: 210000,
      exportRate: direction === 'EXPORT' ? 0 : undefined,
      exportDutyAmount: direction === 'EXPORT' ? 0 : undefined,
    };
  });

  return {
    header: {
      id: 'ship-1',
      referenceNo: 'REF-2026-001',
      direction,
      regimeCode: direction === 'IMPORT' ? 'A11' : 'B11',
      status: 'APPROVED',
      incoterms: 'CIF',
      currency: 'USD',
      exchangeRate: 25450.5,
      customsOffice: '02CI',
      importerExporterName: 'Công ty TNHH Thương mại & Xuất nhập khẩu <Portklar>',
      taxCode: '0312345678',
    },
    localCharges: [
      {
        invoiceSeries: '1C26TYY',
        invoiceNo: '00001234',
        description: 'Phí THC & D/O cảng Cát Lái',
        amountVnd: 3500000,
        currency: 'VND',
        includedInCustomsValue: true,
      },
    ],
    lines,
    warnings: [
      {
        code: 'HS_POLICY_CHECK',
        severity: 'WARNING',
        messageVi: 'Kiểm tra nhãn hàng hóa & chứng từ C/O mẫu <E>',
        legalBasis: 'Nghị định 43/2017/NĐ-CP',
        lineNo: 1,
      },
    ],
  };
}

async function makeToken(
  tenantId: string,
  userId = 'user-1',
  role: 'Admin' | 'Declarant' = 'Declarant',
) {
  return signJwt({ tenantId, userId, email: `${userId}@${tenantId}.local`, role }, JWT_SECRET);
}

describe('Task 5: Export & Integration Module', () => {
  it('exports 69-line Import workbook in 1 sheet with exact 25 ECUS headers A..Y (including Q1 "Mã biếu thuế TTĐB")', async () => {
    const shipment = makeSampleShipment('IMPORT', 69);
    const bytes = await exportEcusImportXlsx(shipment);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );

    expect(workbook.worksheets.length).toBe(1);
    const sheet = workbook.worksheets[0];
    const headerRow = sheet.getRow(1);
    const headers: string[] = [];
    for (let col = 1; col <= 25; col++) {
      headers.push(String(headerRow.getCell(col).value ?? ''));
    }

    expect(headers).toEqual(ECUS_IMPORT_HEADERS);
    expect(headers.length).toBe(25);
    expect(sheet.getCell('Q1').value).toBe('Mã biếu thuế TTĐB');
    expect(sheet.rowCount).toBe(70); // 1 header + 69 lines (NO 50-line splitting!)
    expect(sheet.getCell('A2').value).toBe(1);
    expect(sheet.getCell('A70').value).toBe(69);
    expect(sheet.getCell('D70').value).toBe('84818099');
  });

  it('exports Export workbook with exact 15 ECUS headers A..O', async () => {
    const shipment = makeSampleShipment('EXPORT', 12);
    const bytes = await exportEcusExportXlsx(shipment);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );

    expect(workbook.worksheets.length).toBe(1);
    const sheet = workbook.worksheets[0];
    const headers: string[] = [];
    for (let col = 1; col <= 15; col++) {
      headers.push(String(sheet.getRow(1).getCell(col).value ?? ''));
    }

    expect(headers).toEqual(ECUS_EXPORT_HEADERS);
    expect(headers.length).toBe(15);
    expect(sheet.getCell('O1').value).toBe('Đơn giá tính thuế');
    expect(sheet.rowCount).toBe(13); // 1 header + 12 lines
  });

  it('round-trips Portklar Open XML preserving Vietnamese diacritics, XML special chars (& < >), decimals, and warnings', () => {
    const original = makeSampleShipment('IMPORT', 2);
    const xml = serializePortklarXml(original);

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<PortklarDeclaration version="1.0">');
    expect(xml).toContain('&amp;');
    expect(xml).toContain('&lt;loại A&gt;');

    const parsed = parsePortklarXml(xml);
    expect(parsed.header.referenceNo).toBe('REF-2026-001');
    expect(parsed.header.direction).toBe('IMPORT');
    expect(parsed.header.regimeCode).toBe('A11');
    expect(parsed.header.exchangeRate).toBeCloseTo(25450.5, 4);
    expect(parsed.header.importerExporterName).toBe(
      'Công ty TNHH Thương mại & Xuất nhập khẩu <Portklar>',
    );

    expect(parsed.localCharges).toHaveLength(1);
    expect(parsed.localCharges[0].description).toBe('Phí THC & D/O cảng Cát Lái');
    expect(parsed.localCharges[0].amountVnd).toBe(3500000);
    expect(parsed.localCharges[0].includedInCustomsValue).toBe(true);

    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].standardDescriptionVi).toBe(
      'Van thép không gỉ #1 & gioăng cao su <loại A>',
    );
    expect(parsed.lines[0].unitPrice).toBeCloseTo(12.34, 4);
    expect(parsed.lines[0].selectedHs8).toBe('84818099');

    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0].messageVi).toBe(
      'Kiểm tra nhãn hàng hóa & chứng từ C/O mẫu <E>',
    );
    expect(parsed.warnings[0].legalBasis).toBe('Nghị định 43/2017/NĐ-CP');

    // Invalid XML throws PortklarXmlError
    expect(() => parsePortklarXml('<Broken><Tag></Broken>')).toThrow(PortklarXmlError);
    expect(() => parsePortklarXml('')).toThrow(PortklarXmlError);
  });

  it('approves shipment and batch-inserts approved lines into tenant_memory scoped to tenantId (and rejects cross-tenant approve with 404)', async () => {
    const db = createInMemoryExportDb();
    db.clients.push({ id: 'client-a', tenant_id: 'tenant-a' });
    db.shipments.push({
      id: 'ship-a1',
      tenant_id: 'tenant-a',
      client_id: 'client-a',
      reference_no: 'TK-2026-A1',
      direction: 'IMPORT',
      regime_code: 'A11',
      status: 'READY_FOR_REVIEW',
      incoterms: 'CIF',
      currency: 'USD',
      exchange_rate: 25400,
      header_data: {},
      progress_pct: 90,
      created_by: 'user-a',
      approved_by: null,
      approved_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    for (let i = 1; i <= 3; i++) {
      db.lineItems.push({
        id: `line-${i}`,
        tenant_id: 'tenant-a',
        shipment_id: 'ship-a1',
        line_no: i,
        description_raw: `Bearing ${i}`,
        description_vi: `Vòng bi thép #${i}`,
        origin_country: 'JP',
        quantity: 10 * i,
        unit: 'PCE',
        unit_price: 5.5,
        invoice_value: 55 * i,
        currency: 'USD',
        allocated_charge_vnd: 0,
        hs8_proposed: '84821000',
        hs8_final: '84821000',
        mfn_rate: 0,
        vat_rate: 10,
        fta_code: null,
        classification_tier: 'T1_MEMORY',
        confidence: 0.95,
        rationale: null,
        metadata: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }

    // Direct service cross-tenant rejection
    await expect(
      approveShipmentAndLearn(db, 'tenant-b', 'ship-a1'),
    ).rejects.toThrow(ShipmentNotFoundError);

    const app = createApp({ db, jwtSecret: JWT_SECRET });
    const tokenTenantB = await makeToken('tenant-b', 'user-b');
    const crossRes = await app.request('/api/shipments/ship-a1/approve', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenTenantB}` },
    });
    expect(crossRes.status).toBe(404);

    // Tenant A approves
    db.queries.length = 0;
    const tokenTenantA = await makeToken('tenant-a', 'user-a');
    const okRes = await app.request('/api/shipments/ship-a1/approve', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenTenantA}` },
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { learnedCount: number; status: string };
    expect(okBody.learnedCount).toBe(3);
    expect(okBody.status).toBe('APPROVED');
    expect(db.shipments[0].status).toBe('APPROVED');

    // Verify batch insert (single INSERT into tenant_memory.entries for all 3 lines)
    const memoryInserts = db.queries.filter((q) =>
      q.sql.toLowerCase().includes('insert into tenant_memory.entries'),
    );
    expect(memoryInserts).toHaveLength(1);
    expect(db.tenantMemory).toHaveLength(3);
    expect(db.tenantMemory.every((m) => m.tenant_id === 'tenant-a' && m.client_id === 'client-a')).toBe(true);

    // Export ECUS Excel transitions APPROVED -> EXPORTED
    const xlsxRes = await app.request('/api/shipments/ship-a1/export/ecus-excel', {
      headers: { Authorization: `Bearer ${tokenTenantA}` },
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(db.shipments[0].status).toBe('EXPORTED');

    // Export Portklar XML returns UTF-8 XML
    const xmlRes = await app.request('/api/shipments/ship-a1/export/portklar-xml', {
      headers: { Authorization: `Bearer ${tokenTenantA}` },
    });
    expect(xmlRes.status).toBe(200);
    expect(xmlRes.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    const xmlText = await xmlRes.text();
    expect(xmlText).toContain('<PortklarDeclaration version="1.0">');

    // Import Portklar XML: reject cross-tenant clientId with 404
    const crossImportRes = await app.request('/api/shipments/import/portklar-xml', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenTenantB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'client-a', xml: xmlText }),
    });
    expect(crossImportRes.status).toBe(404);

    // Import Portklar XML: reject malformed XML with 400
    const badXmlRes = await app.request('/api/shipments/import/portklar-xml', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenTenantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'client-a', xml: '<Invalid/>' }),
    });
    expect(badXmlRes.status).toBe(400);

    // Import Portklar XML: valid import creates DRAFT shipment + lines + warnings
    const goodImportRes = await app.request('/api/shipments/import/portklar-xml', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenTenantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'client-a', xml: xmlText }),
    });
    expect(goodImportRes.status).toBe(201);
    const importBody = (await goodImportRes.json()) as {
      shipmentId: string;
      status: string;
      lineCount: number;
    };
    expect(importBody.status).toBe('DRAFT');
    expect(importBody.lineCount).toBe(3);
  });

  it('preserves warning lineNo and resolved across API XML export/import', async () => {
    const db = createInMemoryExportDb();
    db.clients.push({ id: 'client-w', tenant_id: 'tenant-w' });
    db.shipments.push({
      id: 'ship-w1',
      tenant_id: 'tenant-w',
      client_id: 'client-w',
      reference_no: 'TK-WARN-1',
      direction: 'IMPORT',
      regime_code: 'A11',
      status: 'APPROVED',
      incoterms: 'CIF',
      currency: 'USD',
      exchange_rate: 25400,
      header_data: {},
      progress_pct: 90,
      created_by: 'user-w',
      approved_by: 'user-w',
      approved_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    db.lineItems.push(
      {
        id: 'orig-line-1',
        tenant_id: 'tenant-w',
        shipment_id: 'ship-w1',
        line_no: 1,
        description_raw: 'Line 1',
        description_vi: 'Hàng 1',
        origin_country: 'CN',
        quantity: 5,
        unit: 'PCE',
        unit_price: 10,
        invoice_value: 50,
        currency: 'USD',
        allocated_charge_vnd: 0,
        hs8_proposed: '84818099',
        hs8_final: '84818099',
        mfn_rate: 5,
        vat_rate: 10,
        fta_code: null,
        classification_tier: null,
        confidence: null,
        rationale: null,
        metadata: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: 'orig-line-2',
        tenant_id: 'tenant-w',
        shipment_id: 'ship-w1',
        line_no: 2,
        description_raw: 'Line 2',
        description_vi: 'Hàng 2',
        origin_country: 'JP',
        quantity: 2,
        unit: 'PCE',
        unit_price: 20,
        invoice_value: 40,
        currency: 'USD',
        allocated_charge_vnd: 0,
        hs8_proposed: '84821000',
        hs8_final: '84821000',
        mfn_rate: 0,
        vat_rate: 10,
        fta_code: null,
        classification_tier: null,
        confidence: null,
        rationale: null,
        metadata: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    );
    db.warnings.push({
      id: 'orig-warn-1',
      tenant_id: 'tenant-w',
      shipment_id: 'ship-w1',
      line_item_id: 'orig-line-2',
      code: 'LABEL_CHECK',
      severity: 'WARNING',
      message_vi: 'Đã kiểm tra nhãn dòng 2',
      legal_basis: 'NĐ 43/2017/NĐ-CP',
      resolved: true,
      created_at: new Date().toISOString(),
    });

    const app = createApp({ db, jwtSecret: JWT_SECRET });
    const token = await makeToken('tenant-w', 'user-w');

    const exportRes = await app.request('/api/shipments/ship-w1/export/portklar-xml', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(exportRes.status).toBe(200);
    const exportedXml = await exportRes.text();
    expect(exportedXml).toContain('<LineNo>2</LineNo>');
    expect(exportedXml).toContain('<Resolved>true</Resolved>');

    const importRes = await app.request('/api/shipments/import/portklar-xml', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'client-w', xml: exportedXml }),
    });
    expect(importRes.status).toBe(201);
    const { shipmentId } = (await importRes.json()) as { shipmentId: string };

    const importedLine2 = db.lineItems.find(
      (l) => l.shipment_id === shipmentId && l.line_no === 2,
    );
    const importedWarn = db.warnings.find((w) => w.shipment_id === shipmentId);
    expect(importedLine2).toBeDefined();
    expect(importedWarn).toBeDefined();
    expect(importedWarn!.line_item_id).toBe(importedLine2!.id);
    expect(importedWarn!.resolved).toBe(true);
  });

  it('keeps approveShipmentAndLearn idempotent without downgrading EXPORTED or duplicating memory', async () => {
    const db = createInMemoryExportDb();
    db.clients.push({ id: 'client-i', tenant_id: 'tenant-i' });
    db.shipments.push({
      id: 'ship-i1',
      tenant_id: 'tenant-i',
      client_id: 'client-i',
      reference_no: 'TK-IDEM-1',
      direction: 'IMPORT',
      regime_code: 'A11',
      status: 'READY_FOR_REVIEW',
      incoterms: 'CIF',
      currency: 'USD',
      exchange_rate: 25400,
      header_data: {},
      progress_pct: 90,
      created_by: 'user-i',
      approved_by: null,
      approved_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    db.lineItems.push({
      id: 'line-i1',
      tenant_id: 'tenant-i',
      shipment_id: 'ship-i1',
      line_no: 1,
      description_raw: 'Gearbox',
      description_vi: 'Hộp số công nghiệp',
      origin_country: 'DE',
      quantity: 1,
      unit: 'PCE',
      unit_price: 500,
      invoice_value: 500,
      currency: 'USD',
      allocated_charge_vnd: 0,
      hs8_proposed: '84834090',
      hs8_final: '84834090',
      mfn_rate: 0,
      vat_rate: 10,
      fta_code: null,
      classification_tier: null,
      confidence: null,
      rationale: null,
      metadata: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const first = await approveShipmentAndLearn(db, 'tenant-i', 'ship-i1', 'user-i');
    expect(first).toEqual({ learnedCount: 1, alreadyApproved: false });
    expect(db.tenantMemory).toHaveLength(1);

    // Transition to EXPORTED, then re-approve
    db.shipments[0].status = 'EXPORTED';
    const second = await approveShipmentAndLearn(db, 'tenant-i', 'ship-i1', 'user-i');
    expect(second).toEqual({ learnedCount: 0, alreadyApproved: true });
    expect(db.shipments[0].status).toBe('EXPORTED');
    expect(db.tenantMemory).toHaveLength(1);
  });

  it('rejects invalid numeric XML entities, comments/trailing junk, and bad lineNo with PortklarXmlError (400)', async () => {
    const baseXml = serializePortklarXml(makeSampleShipment('IMPORT', 1));

    // Invalid numeric entity (> 0x10ffff) throws PortklarXmlError instead of RangeError
    const badEntityXml = baseXml.replace('REF-2026-001', 'REF-&#x999999;');
    expect(() => parsePortklarXml(badEntityXml)).toThrow(PortklarXmlError);

    // Trailing content after </PortklarDeclaration>
    expect(() => parsePortklarXml(`${baseXml}\n<Extra/>`)).toThrow(PortklarXmlError);

    // Invalid non-integer / zero lineNo
    expect(() => parsePortklarXml(baseXml.replace('<LineNo>1</LineNo>', '<LineNo>0</LineNo>'))).toThrow(
      PortklarXmlError,
    );
    expect(() => parsePortklarXml(baseXml.replace('<LineNo>1</LineNo>', '<LineNo>1.5</LineNo>'))).toThrow(
      PortklarXmlError,
    );

    // Comments are stripped cleanly before parsing
    const withComment = baseXml.replace(
      '<Header>',
      '<!-- Header comment --><Header><!-- inner -->',
    );
    expect(parsePortklarXml(withComment).header.referenceNo).toBe('REF-2026-001');

    // API returns 400 on invalid numeric entity
    const db = createInMemoryExportDb();
    db.clients.push({ id: 'client-x', tenant_id: 'tenant-x' });
    const app = createApp({ db, jwtSecret: JWT_SECRET });
    const token = await makeToken('tenant-x', 'user-x');

    const res = await app.request('/api/shipments/import/portklar-xml', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'client-x', xml: badEntityXml }),
    });
    expect(res.status).toBe(400);
  });
});
