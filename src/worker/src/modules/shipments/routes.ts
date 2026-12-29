import { Hono } from 'hono';
import { z } from 'zod';
import type { QueryExecutor } from '../../db/client';
import type { AppVariables, Env } from '../../env';
import { analyzeShipment } from '../ai/orchestrator';
import { createLLMProvider } from '../ai/providers/factory';
import { ProviderConfigError, type LLMProvider } from '../ai/providers/types';
import { ShipmentNotFoundError } from '../export/approvalService';
import { authMiddleware } from '../identity/middleware';
import { classifyDocument } from './docClassifier';
import { R2ObjectStorage, type ObjectStorage } from './storage';
import type {
  Direction,
  DocGroup,
  DocType,
  RegimeCode,
  Shipment,
  ShipmentDocument,
  ShipmentLineItem,
  ShipmentStatus,
  ShipmentWarning,
  WarningSeverity,
} from './types';

const createShipmentSchema = z.object({
  clientId: z.string().trim().min(1).max(100),
  referenceNo: z.string().trim().min(1).max(100),
  direction: z.enum(['IMPORT', 'EXPORT']),
  regimeCode: z.enum(['A11', 'A12', 'B11']).optional(),
  incoterms: z.string().trim().max(20).optional(),
  currency: z.string().trim().min(3).max(10).optional(),
});

const patchLineItemSchema = z
  .object({
    standardDescriptionVi: z.string().trim().min(1).max(1000).optional(),
    selectedHs8: z
      .string()
      .trim()
      .regex(/^\d{8}$/, 'selectedHs8 must be exactly 8 digits')
      .optional(),
    originCountry: z.string().trim().max(10).nullable().optional(),
    quantity: z.number().finite().min(0).optional(),
    unitPrice: z.number().finite().min(0).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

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
  progress_pct: number;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentRow {
  id: string;
  tenant_id: string;
  shipment_id: string;
  file_name: string;
  r2_key: string;
  content_type: string;
  size_bytes: number;
  doc_group: DocGroup;
  doc_type: DocType;
  parsed_data: Record<string, unknown> | string | null;
  created_at: string;
}

interface LineItemRow {
  id: string;
  tenant_id: string;
  shipment_id: string;
  line_no: number;
  description_raw: string;
  description_vi: string | null;
  origin_country: string | null;
  quantity: number | string;
  unit: string | null;
  unit_price: number | string;
  invoice_value: number | string;
  currency: string;
  allocated_charge_vnd: number | string;
  hs8_proposed: string | null;
  hs8_final: string | null;
  mfn_rate: number | string | null;
  vat_rate: number | string | null;
  fta_code: string | null;
  classification_tier: string | null;
  confidence: number | string | null;
  rationale: string | null;
  metadata: Record<string, unknown> | string;
  created_at: string;
  updated_at: string;
}

interface WarningRow {
  id: string;
  tenant_id: string;
  shipment_id: string;
  line_item_id: string | null;
  code: string;
  severity: WarningSeverity;
  message_vi: string;
  legal_basis: string | null;
  resolved: boolean;
  created_at: string;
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

function sanitizeFileName(fileName: string): string {
  const parts = fileName.replace(/\\/g, '/').split('/');
  const base = (parts[parts.length - 1] ?? '').trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'document';
}

function mapShipment(row: ShipmentRow): Shipment {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    clientId: row.client_id,
    referenceNo: row.reference_no,
    direction: row.direction,
    regimeCode: row.regime_code,
    status: row.status,
    incoterms: row.incoterms,
    currency: row.currency,
    exchangeRate: toNullableNumber(row.exchange_rate),
    headerData: parseJson<Record<string, unknown>>(row.header_data, {}),
    progressPct: toNumber(row.progress_pct, 0),
    createdBy: row.created_by,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDocument(row: DocumentRow): ShipmentDocument {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    shipmentId: row.shipment_id,
    fileName: row.file_name,
    r2Key: row.r2_key,
    contentType: row.content_type,
    sizeBytes: toNumber(row.size_bytes, 0),
    docGroup: row.doc_group,
    docType: row.doc_type,
    parsedData: row.parsed_data
      ? parseJson<Record<string, unknown> | null>(row.parsed_data, null)
      : null,
    createdAt: row.created_at,
  };
}

function mapLineItem(row: LineItemRow): ShipmentLineItem {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    shipmentId: row.shipment_id,
    lineNo: row.line_no,
    descriptionRaw: row.description_raw,
    standardDescriptionVi: row.description_vi,
    originCountry: row.origin_country,
    quantity: toNumber(row.quantity, 0),
    unit: row.unit,
    unitPrice: toNumber(row.unit_price, 0),
    invoiceValue: toNumber(row.invoice_value, 0),
    currency: row.currency,
    allocatedChargeVnd: toNumber(row.allocated_charge_vnd, 0),
    hs8Proposed: row.hs8_proposed,
    selectedHs8: row.hs8_final,
    mfnRate: toNullableNumber(row.mfn_rate),
    vatRate: toNullableNumber(row.vat_rate),
    ftaCode: row.fta_code,
    classificationTier: row.classification_tier,
    confidence: toNullableNumber(row.confidence),
    rationale: row.rationale,
    metadata: parseJson<Record<string, unknown>>(row.metadata, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWarning(row: WarningRow): ShipmentWarning {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    shipmentId: row.shipment_id,
    lineItemId: row.line_item_id,
    code: row.code,
    severity: row.severity,
    messageVi: row.message_vi,
    legalBasis: row.legal_basis,
    resolved: row.resolved,
    createdAt: row.created_at,
  };
}

function describeStatus(status: ShipmentStatus): { stage: string; message: string } {
  switch (status) {
    case 'DRAFT':
      return { stage: 'draft', message: 'Shipment created' };
    case 'UPLOADED':
      return { stage: 'uploaded', message: 'Documents uploaded and ready for processing' };
    case 'PROCESSING':
      return { stage: 'processing', message: 'Analyzing documents and classifying goods' };
    case 'READY_FOR_REVIEW':
      return { stage: 'review', message: 'Pre-declaration ready for review' };
    case 'APPROVED':
      return { stage: 'approved', message: 'Pre-declaration approved' };
    case 'EXPORTED':
      return { stage: 'exported', message: 'Exported to ECUS format' };
  }
}

interface UploadedFile {
  name?: string;
  type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function isFileLike(entry: unknown): entry is UploadedFile {
  return (
    Boolean(entry) &&
    typeof entry !== 'string' &&
    typeof (entry as UploadedFile).arrayBuffer === 'function'
  );
}

export interface ShipmentRoutesDeps {
  db: QueryExecutor;
  storage?: ObjectStorage;
  llm?: LLMProvider;
  jwtSecret?: string;
}

export function createShipmentRoutes(deps: ShipmentRoutesDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use('*', authMiddleware(deps.jwtSecret));

  app.post('/', async (c) => {
    const tenant = c.get('tenant');
    const rawBody = await c.req.json().catch(() => null);
    const parsed = createShipmentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid request body', details: parsed.error.flatten() }, 400);
    }

    const { clientId, referenceNo, direction, incoterms } = parsed.data;
    const currency = parsed.data.currency ?? 'USD';
    const regimeCode: RegimeCode =
      parsed.data.regimeCode ?? (direction === 'IMPORT' ? 'A11' : 'B11');

    if (direction === 'EXPORT' && regimeCode !== 'B11') {
      return c.json({ error: 'Export shipments only support regime code B11 in MVP' }, 400);
    }
    if (direction === 'IMPORT' && regimeCode === 'B11') {
      return c.json({ error: 'Import shipments only support regime codes A11 or A12 in MVP' }, 400);
    }

    try {
      const ownedClients = await deps.db.query<{ id: string }>(
        'SELECT id FROM identity.clients WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [clientId, tenant.tenantId],
      );
      if (ownedClients.length === 0) {
        return c.json({ error: 'Client not found for this tenant' }, 404);
      }

      const id = crypto.randomUUID();
      const rows = await deps.db.query<ShipmentRow>(
        `INSERT INTO shipments.shipments (
           id, tenant_id, client_id, reference_no, direction, regime_code,
           status, incoterms, currency, progress_pct, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, tenant_id, client_id, reference_no, direction, regime_code,
                   status, incoterms, currency, exchange_rate, header_data,
                   progress_pct, created_by, approved_by, approved_at, created_at, updated_at`,
        [
          id,
          tenant.tenantId,
          clientId,
          referenceNo,
          direction,
          regimeCode,
          'UPLOADED',
          incoterms ?? null,
          currency,
          10,
          tenant.userId,
        ],
      );

      return c.json(mapShipment(rows[0]), 201);
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.post('/:id/documents', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    const storage =
      deps.storage ?? (c.env?.R2_BUCKET ? new R2ObjectStorage(c.env.R2_BUCKET) : undefined);
    if (!storage) {
      return c.json({ error: 'Object storage is not configured' }, 500);
    }

    try {
      const owned = await deps.db.query<{ id: string }>(
        'SELECT id FROM shipments.shipments WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [shipmentId, tenant.tenantId],
      );
      if (owned.length === 0) {
        return c.json({ error: 'Shipment not found' }, 404);
      }

      const formData = await c.req.formData().catch(() => null);
      if (!formData) {
        return c.json({ error: 'Expected multipart/form-data request' }, 400);
      }

      const rawEntries: unknown[] = [...formData.getAll('files'), ...formData.getAll('file')];
      const entries = rawEntries.filter(isFileLike);
      if (entries.length === 0) {
        return c.json({ error: 'No files provided in form field "files" or "file"' }, 400);
      }

      const createdDocs: ShipmentDocument[] = [];
      for (const file of entries) {
        const docId = crypto.randomUUID();
        const fileName =
          typeof file.name === 'string' && file.name.trim() ? file.name.trim() : 'document';
        const safeName = sanitizeFileName(fileName);
        const r2Key = `tenants/${tenant.tenantId}/shipments/${shipmentId}/${docId}_${safeName}`;
        const buffer = await file.arrayBuffer();
        const contentType = file.type?.trim() || 'application/octet-stream';
        const { docGroup, docType } = classifyDocument(fileName);

        await storage.put(r2Key, buffer, contentType);

        const rows = await deps.db.query<DocumentRow>(
          `INSERT INTO shipments.documents (
             id, tenant_id, shipment_id, file_name, r2_key,
             content_type, size_bytes, doc_group, doc_type
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, tenant_id, shipment_id, file_name, r2_key,
                     content_type, size_bytes, doc_group, doc_type, parsed_data, created_at`,
          [
            docId,
            tenant.tenantId,
            shipmentId,
            fileName,
            r2Key,
            contentType,
            buffer.byteLength,
            docGroup,
            docType,
          ],
        );

        createdDocs.push(mapDocument(rows[0]));
      }

      return c.json({ documents: createdDocs }, 201);
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/', async (c) => {
    const tenant = c.get('tenant');
    try {
      const rows = await deps.db.query<ShipmentRow>(
        `SELECT id, tenant_id, client_id, reference_no, direction, regime_code,
                status, incoterms, currency, exchange_rate, header_data,
                progress_pct, created_by, approved_by, approved_at, created_at, updated_at
         FROM shipments.shipments
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [tenant.tenantId],
      );

      return c.json({ items: rows.map(mapShipment) });
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.post('/:id/analyze', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    const storage =
      deps.storage ?? (c.env?.R2_BUCKET ? new R2ObjectStorage(c.env.R2_BUCKET) : undefined);
    if (!storage) {
      return c.json({ error: 'Object storage is not configured' }, 500);
    }

    try {
      const owned = await deps.db.query<{ id: string }>(
        'SELECT id FROM shipments.shipments WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [shipmentId, tenant.tenantId],
      );
      if (owned.length === 0) {
        return c.json({ error: 'Shipment not found' }, 404);
      }

      let llm = deps.llm;
      if (!llm) {
        let activeProviderOverride: string | undefined;
        try {
          const rows = await deps.db.query<{ value: string }>(
            `SELECT value FROM shared.system_settings WHERE key = 'active_ai_provider' LIMIT 1`,
          );
          const v = rows[0]?.value?.trim().toLowerCase();
          const hasKey =
            (v === 'openai' && Boolean(c.env?.OPENAI_API_KEY)) ||
            (v === 'anthropic' && Boolean(c.env?.ANTHROPIC_API_KEY)) ||
            (v === 'gemini' && Boolean(c.env?.GEMINI_API_KEY));
          if (hasKey) {
            activeProviderOverride = v;
          }
        } catch {
          // Fall back to env.AI_PROVIDER if system_settings is absent
        }
        llm = createLLMProvider({
          AI_PROVIDER: activeProviderOverride ?? c.env?.AI_PROVIDER,
          GEMINI_API_KEY: c.env?.GEMINI_API_KEY,
          OPENAI_API_KEY: c.env?.OPENAI_API_KEY,
          ANTHROPIC_API_KEY: c.env?.ANTHROPIC_API_KEY,
        });
      }
      const summary = await analyzeShipment(
        { db: deps.db, storage, llm },
        tenant.tenantId,
        shipmentId,
      );
      return c.json(summary, 200);
    } catch (err) {
      if (err instanceof ShipmentNotFoundError) {
        return c.json({ error: 'Shipment not found' }, 404);
      }
      if (err instanceof ProviderConfigError) {
        return c.json({ error: err.message }, 500);
      }
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/:id', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    try {
      const shipmentRows = await deps.db.query<ShipmentRow>(
        `SELECT id, tenant_id, client_id, reference_no, direction, regime_code,
                status, incoterms, currency, exchange_rate, header_data,
                progress_pct, created_by, approved_by, approved_at, created_at, updated_at
         FROM shipments.shipments
         WHERE id = $1 AND tenant_id = $2
         LIMIT 1`,
        [shipmentId, tenant.tenantId],
      );

      if (shipmentRows.length === 0) {
        return c.json({ error: 'Shipment not found' }, 404);
      }

      const [documentRows, lineItemRows, warningRows] = await Promise.all([
        deps.db.query<DocumentRow>(
          `SELECT id, tenant_id, shipment_id, file_name, r2_key,
                  content_type, size_bytes, doc_group, doc_type, parsed_data, created_at
           FROM shipments.documents
           WHERE shipment_id = $1 AND tenant_id = $2
           ORDER BY created_at ASC`,
          [shipmentId, tenant.tenantId],
        ),
        deps.db.query<LineItemRow>(
          `SELECT id, tenant_id, shipment_id, line_no, description_raw, description_vi,
                  origin_country, quantity, unit, unit_price, invoice_value, currency,
                  allocated_charge_vnd, hs8_proposed, hs8_final, mfn_rate, vat_rate,
                  fta_code, classification_tier, confidence, rationale, metadata,
                  created_at, updated_at
           FROM shipments.line_items
           WHERE shipment_id = $1 AND tenant_id = $2
           ORDER BY line_no ASC`,
          [shipmentId, tenant.tenantId],
        ),
        deps.db.query<WarningRow>(
          `SELECT id, tenant_id, shipment_id, line_item_id, code,
                  severity, message_vi, legal_basis, resolved, created_at
           FROM shipments.warnings
           WHERE shipment_id = $1 AND tenant_id = $2
           ORDER BY created_at ASC`,
          [shipmentId, tenant.tenantId],
        ),
      ]);

      return c.json({
        shipment: mapShipment(shipmentRows[0]),
        documents: documentRows.map(mapDocument),
        lineItems: lineItemRows.map(mapLineItem),
        warnings: warningRows.map(mapWarning),
      });
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/:id/status', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');

    try {
      const rows = await deps.db.query<{
        id: string;
        status: ShipmentStatus;
        progress_pct: number;
        updated_at: string;
      }>(
        `SELECT id, status, progress_pct, updated_at
         FROM shipments.shipments
         WHERE id = $1 AND tenant_id = $2
         LIMIT 1`,
        [shipmentId, tenant.tenantId],
      );

      if (rows.length === 0) {
        return c.json({ error: 'Shipment not found' }, 404);
      }

      const row = rows[0];
      const { stage, message } = describeStatus(row.status);
      return c.json({
        id: row.id,
        status: row.status,
        stage,
        percent: toNumber(row.progress_pct, 0),
        message,
      });
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.patch('/:id/lines/:lineId', async (c) => {
    const tenant = c.get('tenant');
    const shipmentId = c.req.param('id');
    const lineId = c.req.param('lineId');

    const rawBody = await c.req.json().catch(() => null);
    const parsed = patchLineItemSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid request body', details: parsed.error.flatten() }, 400);
    }

    const setClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (parsed.data.standardDescriptionVi !== undefined) {
      setClauses.push(`description_vi = $${paramIndex++}`);
      params.push(parsed.data.standardDescriptionVi);
    }
    if (parsed.data.selectedHs8 !== undefined) {
      setClauses.push(`hs8_final = $${paramIndex++}`);
      params.push(parsed.data.selectedHs8);
    }
    if (parsed.data.originCountry !== undefined) {
      setClauses.push(`origin_country = $${paramIndex++}`);
      params.push(parsed.data.originCountry);
    }
    if (parsed.data.quantity !== undefined) {
      setClauses.push(`quantity = $${paramIndex++}`);
      params.push(parsed.data.quantity);
    }
    if (parsed.data.unitPrice !== undefined) {
      setClauses.push(`unit_price = $${paramIndex++}`);
      params.push(parsed.data.unitPrice);
    }

    if (parsed.data.quantity !== undefined || parsed.data.unitPrice !== undefined) {
      const qtyExpr =
        parsed.data.quantity !== undefined
          ? `$${setClauses.find((s) => s.startsWith('quantity = '))!.split('$')[1]}`
          : 'quantity';
      const priceExpr =
        parsed.data.unitPrice !== undefined
          ? `$${setClauses.find((s) => s.startsWith('unit_price = '))!.split('$')[1]}`
          : 'unit_price';
      setClauses.push(`invoice_value = ${qtyExpr} * ${priceExpr}`);
    }

    setClauses.push('updated_at = NOW()');

    const lineIdParam = `$${paramIndex++}`;
    const shipmentIdParam = `$${paramIndex++}`;
    const tenantIdParam = `$${paramIndex++}`;
    params.push(lineId, shipmentId, tenant.tenantId);

    try {
      const rows = await deps.db.query<LineItemRow>(
        `UPDATE shipments.line_items
         SET ${setClauses.join(', ')}
         WHERE id = ${lineIdParam} AND shipment_id = ${shipmentIdParam} AND tenant_id = ${tenantIdParam}
         RETURNING id, tenant_id, shipment_id, line_no, description_raw, description_vi,
                   origin_country, quantity, unit, unit_price, invoice_value, currency,
                   allocated_charge_vnd, hs8_proposed, hs8_final, mfn_rate, vat_rate,
                   fta_code, classification_tier, confidence, rationale, metadata,
                   created_at, updated_at`,
        params,
      );

      if (rows.length === 0) {
        return c.json({ error: 'Line item not found' }, 404);
      }

      return c.json({ lineItem: mapLineItem(rows[0]) });
    } catch {
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  return app;
}
