import { Hono } from 'hono';
import type { QueryExecutor } from '../../db/client';
import type { AppVariables, Env } from '../../env';
import { authMiddleware } from '../identity/middleware';
import type { Direction, RegimeCode, ShipmentStatus, WarningSeverity } from '../shipments/types';
import { approveShipmentAndLearn, ShipmentNotFoundError } from './approvalService';
import {
  exportEcusExportXlsx,
  exportEcusImportXlsx,
  type ExportLineItem,
  type ExportLocalCharge,
  type ExportWarning,
  type FullShipmentExport,
} from './ecusExcelExporter';
import { parsePortklarXml, PortklarXmlError, serializePortklarXml } from './portklarXml';

const BATCH_SIZE = 250;

interface ShipmentRow {
  id: string;
  tenant_id: string;
  client_id: string;
  reference_no: string;
  direction: Direction;
  regime_code: RegimeCode;
  status: ShipmentStatus;
  incoterms: string | null;
  currency: string;
  exchange_rate: number | string | null;
  header_data: Record<string, unknown> | string;
}

interface LineItemRow {
  id: string;
  line_no: number;
  description_raw: string;
  description_vi: string | null;
  origin_country: string | null;
  quantity: number | string;
  unit: string | null;
  unit_price: number | string;
  invoice_value: number | string;
  currency: string | null;
  allocated_charge_vnd: number | string;
  hs8_proposed: string | null;
  hs8_final: string | null;
  mfn_rate: number | string | null;
  vat_rate: number | string | null;
  metadata: Record<string, unknown> | string;
}

interface WarningRow {
  line_item_id: string | null;
  code: string;
  severity: WarningSeverity;
  message_vi: string;
  legal_basis: string | null;
  resolved: boolean;
}

function toNumber(val: number | string | null | undefined, fallback = 0): number {
  if (val === null || val === undefined) return fallback;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNumber(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseJson<T>(val: T | string | null | undefined, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val;
}

function safeDownloadSlug(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'shipment';
}

async function loadFullShipmentForExport(
  db: QueryExecutor,
  tenantId: string,
  shipmentId: string,
): Promise<{ row: ShipmentRow; payload: FullShipmentExport } | null> {
  const shipmentRows = await db.query<ShipmentRow>(
    `SELECT id, tenant_id, client_id, reference_no, direction, regime_code,
            status, incoterms, currency, exchange_rate, header_data
     FROM shipments.shipments
     WHERE id = $1 AND tenant_id = $2
     LIMIT 1`,
    [shipmentId, tenantId],
  );

  if (shipmentRows.length === 0) {
    return null;
  }

  const row = shipmentRows[0];
  const [lineRows, warningRows] = await Promise.all([
    db.query<LineItemRow>(
      `SELECT id, line_no, description_raw, description_vi, origin_country,
              quantity, unit, unit_price, invoice_value, currency,
              allocated_charge_vnd, hs8_proposed, hs8_final, mfn_rate, vat_rate, metadata
       FROM shipments.line_items
       WHERE shipment_id = $1 AND tenant_id = $2
       ORDER BY line_no ASC`,
      [shipmentId, tenantId],
    ),
    db.query<WarningRow>(
      `SELECT line_item_id, code, severity, message_vi, legal_basis, resolved
       FROM shipments.warnings
       WHERE shipment_id = $1 AND tenant_id = $2
       ORDER BY created_at ASC`,
      [shipmentId, tenantId],
    ),
  ]);

  const headerData = parseJson<Record<string, unknown>>(row.header_data, {});
  const localCharges = Array.isArray(headerData.localCharges)
    ? (headerData.localCharges as ExportLocalCharge[])
    : [];

  const lines: ExportLineItem[] = lineRows.map((l) => {
    const meta = parseJson<Record<string, unknown>>(l.metadata, {});
    return {
      lineNo: l.line_no,
      itemCode: typeof meta.itemCode === 'string' ? meta.itemCode : null,
      descriptionRaw: l.description_raw,
      standardDescriptionVi: l.description_vi,
      hs8Proposed: l.hs8_proposed,
      selectedHs8: l.hs8_final,
      originCountry: l.origin_country,
      quantity: toNumber(l.quantity, 0),
      unit: l.unit,
      quantity2: toNullableNumber(meta.quantity2 as number | string | null | undefined),
      unit2: typeof meta.unit2 === 'string' ? meta.unit2 : null,
      unitPrice: toNumber(l.unit_price, 0),
      invoiceValue: toNumber(l.invoice_value, 0),
      currency: l.currency,
      taxableUnitPrice: toNullableNumber(
        meta.taxableUnitPrice as number | string | null | undefined,
      ),
      taxableValue: toNullableNumber(meta.taxableValue as number | string | null | undefined),
      allocatedChargeVnd: toNumber(l.allocated_charge_vnd, 0),
      importTariffCode:
        typeof meta.importTariffCode === 'string' ? meta.importTariffCode : null,
      mfnRate: toNullableNumber(l.mfn_rate),
      importDutyAmount: toNullableNumber(
        meta.importDutyAmount as number | string | null | undefined,
      ),
      exciseTariffCode:
        typeof meta.exciseTariffCode === 'string' ? meta.exciseTariffCode : null,
      exciseRate: toNullableNumber(meta.exciseRate as number | string | null | undefined),
      exciseAmount: toNullableNumber(meta.exciseAmount as number | string | null | undefined),
      envTariffCode: typeof meta.envTariffCode === 'string' ? meta.envTariffCode : null,
      envRate: toNullableNumber(meta.envRate as number | string | null | undefined),
      envAmount: toNullableNumber(meta.envAmount as number | string | null | undefined),
      vatTariffCode: typeof meta.vatTariffCode === 'string' ? meta.vatTariffCode : null,
      vatRate: toNullableNumber(l.vat_rate),
      vatAmount: toNullableNumber(meta.vatAmount as number | string | null | undefined),
      exportRate: toNullableNumber(meta.exportRate as number | string | null | undefined),
      exportDutyAmount: toNullableNumber(
        meta.exportDutyAmount as number | string | null | undefined,
      ),
    };
  });

  const lineNoById = new Map<string, number>();
  for (const l of lineRows) {
    lineNoById.set(l.id, l.line_no);
  }

  const warnings: ExportWarning[] = warningRows.map((w) => ({
    code: w.code,
    severity: w.severity,
    messageVi: w.message_vi,
    legalBasis: w.legal_basis,
    lineNo: w.line_item_id ? (lineNoById.get(w.line_item_id) ?? null) : null,
    resolved: w.resolved,
  }));

  return {
    row,
    payload: {
      header: {
        id: row.id,
        referenceNo: row.reference_no,
        direction: row.direction,
        regimeCode: row.regime_code,
        status: row.status,
        incoterms: row.incoterms,
        currency: row.currency,
        exchangeRate: toNullableNumber(row.exchange_rate),
        customsOffice:
          typeof headerData.customsOffice === 'string' ? headerData.customsOffice : null,
        importerExporterName:
          typeof headerData.importerExporterName === 'string'
            ? headerData.importerExporterName
            : null,
        taxCode: typeof headerData.taxCode === 'string' ? headerData.taxCode : null,
      },
      localCharges,
      lines,
      warnings,
    },
  };
}

export interface ExportRoutesDeps {
  db: QueryExecutor;
  jwtSecret?: string;
}

export function createExportRoutes(deps: ExportRoutesDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use('*', authMiddleware(deps.jwtSecret));

  // Register static path before /:id/... routes
  app.post('/import/portklar-xml', async (c) => {
    const tenant = c.get('tenant');
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();

    let clientId = '';
    let xml = '';

    if (contentType.includes('application/json')) {
      const body = (await c.req.json().catch(() => null)) as {
        clientId?: unknown;
        xml?: unknown;
      } | null;
      if (!body || typeof body.clientId !== 'string' || typeof body.xml !== 'string') {
        return c.json({ error: 'JSON body must include string fields "clientId" and "xml"' }, 400);
      }
      clientId = body.clientId.trim();
      xml = body.xml;
    } else {
      clientId = (c.req.query('clientId') ?? c.req.header('x-client-id') ?? '').trim();
      xml = await c.req.text();
    }

    if (!clientId) {
      return c.json({ error: 'clientId is required' }, 400);
    }

    try {
      const ownedClients = await deps.db.query<{ id: string }>(
        'SELECT id FROM identity.clients WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [clientId, tenant.tenantId],
      );
      if (ownedClients.length === 0) {
        return c.json({ error: 'Client not found for this tenant' }, 404);
      }

      const dto = parsePortklarXml(xml);

      if (dto.header.direction === 'EXPORT' && dto.header.regimeCode !== 'B11') {
        return c.json({ error: 'Export shipments only support regime code B11 in MVP' }, 400);
      }
      if (dto.header.direction === 'IMPORT' && dto.header.regimeCode === 'B11') {
        return c.json({ error: 'Import shipments only support regime codes A11 or A12 in MVP' }, 400);
      }

      const shipmentId = crypto.randomUUID();
      const headerData = {
        customsOffice: dto.header.customsOffice ?? null,
        importerExporterName: dto.header.importerExporterName ?? null,
        taxCode: dto.header.taxCode ?? null,
        localCharges: dto.localCharges,
      };

      await deps.db.query(
        `INSERT INTO shipments.shipments (
           id, tenant_id, client_id, reference_no, direction, regime_code,
           status, incoterms, currency, exchange_rate, header_data, progress_pct, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
        [
          shipmentId,
          tenant.tenantId,
          clientId,
          dto.header.referenceNo,
          dto.header.direction,
          dto.header.regimeCode,
          'DRAFT',
          dto.header.incoterms ?? null,
          dto.header.currency || 'USD',
          dto.header.exchangeRate ?? null,
          JSON.stringify(headerData),
          0,
          tenant.userId,
        ],
      );

      const lineIdByLineNo = new Map<number, string>();

      for (let offset = 0; offset < dto.lines.length; offset += BATCH_SIZE) {
        const chunk = dto.lines.slice(offset, offset + BATCH_SIZE);
        const params: unknown[] = [];
        const tuples: string[] = [];

        for (let i = 0; i < chunk.length; i++) {
          const line = chunk[i];
          const lineId = crypto.randomUUID();
          lineIdByLineNo.set(line.lineNo, lineId);
          const base = i * 18;
          tuples.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}, $${base + 15}, $${base + 16}, $${base + 17}, $${base + 18}::jsonb)`,
          );
          params.push(
            lineId,
            tenant.tenantId,
            shipmentId,
            line.lineNo,
            line.descriptionRaw || line.standardDescriptionVi || '',
            line.standardDescriptionVi ?? null,
            line.originCountry ?? null,
            line.quantity,
            line.unit ?? null,
            line.unitPrice,
            line.invoiceValue,
            line.currency ?? dto.header.currency ?? 'USD',
            line.allocatedChargeVnd ?? 0,
            line.hs8Proposed ?? null,
            line.selectedHs8 ?? null,
            line.mfnRate ?? null,
            line.vatRate ?? null,
            JSON.stringify({
              itemCode: line.itemCode ?? null,
              quantity2: line.quantity2 ?? null,
              unit2: line.unit2 ?? null,
              taxableUnitPrice: line.taxableUnitPrice ?? null,
              taxableValue: line.taxableValue ?? null,
              importTariffCode: line.importTariffCode ?? null,
              importDutyAmount: line.importDutyAmount ?? null,
              exciseTariffCode: line.exciseTariffCode ?? null,
              exciseRate: line.exciseRate ?? null,
              exciseAmount: line.exciseAmount ?? null,
              envTariffCode: line.envTariffCode ?? null,
              envRate: line.envRate ?? null,
              envAmount: line.envAmount ?? null,
              vatTariffCode: line.vatTariffCode ?? null,
              vatAmount: line.vatAmount ?? null,
              exportRate: line.exportRate ?? null,
              exportDutyAmount: line.exportDutyAmount ?? null,
            }),
          );
        }

        await deps.db.query(
          `INSERT INTO shipments.line_items (
             id, tenant_id, shipment_id, line_no, description_raw, description_vi,
             origin_country, quantity, unit, unit_price, invoice_value, currency,
             allocated_charge_vnd, hs8_proposed, hs8_final, mfn_rate, vat_rate, metadata
           ) VALUES ${tuples.join(', ')}`,
          params,
        );
      }

      for (let offset = 0; offset < dto.warnings.length; offset += BATCH_SIZE) {
        const chunk = dto.warnings.slice(offset, offset + BATCH_SIZE);
        const params: unknown[] = [];
        const tuples: string[] = [];

        for (let i = 0; i < chunk.length; i++) {
          const w = chunk[i];
          const base = i * 9;
          const lineItemId =
            w.lineNo !== null && w.lineNo !== undefined
              ? (lineIdByLineNo.get(w.lineNo) ?? null)
              : null;
          tuples.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`,
          );
          params.push(
            crypto.randomUUID(),
            tenant.tenantId,
            shipmentId,
            lineItemId,
            w.code,
            w.severity,
            w.messageVi,
            w.legalBasis ?? null,
            w.resolved ?? false,
          );
        }

        await deps.db.query(
          `INSERT INTO shipments.warnings (
             id, tenant_id, shipment_id, line_item_id, code, severity, message_vi, legal_basis, resolved
           ) VALUES ${tuples.join(', ')}`,
          params,
        );
      }

      return c.json(
        {
          shipmentId,
          status: 'DRAFT',
          lineCount: dto.lines.length,
          warningCount: dto.warnings.length,
        },
        201,
      );
    } catch (err) {
      if (err instanceof PortklarXmlError) {
        return c.json({ error: err.message }, 400);
      }
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.post('/:id/approve', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    try {
      const result = await approveShipmentAndLearn(
        deps.db,
        tenant.tenantId,
        shipmentId,
        tenant.userId,
      );
      return c.json({
        shipmentId,
        status: 'APPROVED',
        learnedCount: result.learnedCount,
        alreadyApproved: result.alreadyApproved,
      });
    } catch (err) {
      if (err instanceof ShipmentNotFoundError) {
        return c.json({ error: 'Shipment not found' }, 404);
      }
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/:id/export/ecus-excel', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    try {
      const loaded = await loadFullShipmentForExport(deps.db, tenant.tenantId, shipmentId);
      if (!loaded) {
        return c.json({ error: 'Shipment not found' }, 404);
      }

      const bytes =
        loaded.row.direction === 'EXPORT'
          ? await exportEcusExportXlsx(loaded.payload)
          : await exportEcusImportXlsx(loaded.payload);

      if (loaded.row.status === 'APPROVED') {
        await deps.db.query(
          `UPDATE shipments.shipments
           SET status = 'EXPORTED', updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2 AND status = 'APPROVED'`,
          [shipmentId, tenant.tenantId],
        );
      }

      const fileName = `ecus-${loaded.row.direction.toLowerCase()}-${safeDownloadSlug(loaded.row.reference_no)}.xlsx`;
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${fileName}"`,
        },
      });
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/:id/export/portklar-xml', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    try {
      const loaded = await loadFullShipmentForExport(deps.db, tenant.tenantId, shipmentId);
      if (!loaded) {
        return c.json({ error: 'Shipment not found' }, 404);
      }

      const xml = serializePortklarXml(loaded.payload);
      const fileName = `portklar-${safeDownloadSlug(loaded.row.reference_no)}.xml`;
      return new Response(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="${fileName}"`,
        },
      });
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  return app;
}
