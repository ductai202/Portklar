import { describe, expect, it } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import { createApp } from '../src/index';
import { signJwt } from '../src/modules/identity/jwt';
import { classifyDocument } from '../src/modules/shipments/docClassifier';
import { InMemoryObjectStorage } from '../src/modules/shipments/storage';

const JWT_SECRET = 'test-jwt-secret-shipments';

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

interface DocumentRow {
  id: string;
  tenant_id: string;
  shipment_id: string;
  file_name: string;
  r2_key: string;
  content_type: string;
  size_bytes: number;
  doc_group: 'CARGO_DOC' | 'LOCAL_CHARGE_VAT' | 'POST_CLEARANCE_NOISE';
  doc_type: string;
  parsed_data: Record<string, unknown> | null;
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

function createInMemoryShipmentsDb(): QueryExecutor & {
  clients: ClientRow[];
  shipments: ShipmentRow[];
  documents: DocumentRow[];
  lineItems: LineItemRow[];
  warnings: WarningRow[];
} {
  const clients: ClientRow[] = [];
  const shipments: ShipmentRow[] = [];
  const documents: DocumentRow[] = [];
  const lineItems: LineItemRow[] = [];
  const warnings: WarningRow[] = [];

  return {
    clients,
    shipments,
    documents,
    lineItems,
    warnings,
    async query<T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();

      if (normalized.includes('from identity.clients where id = $1 and tenant_id = $2')) {
        const [clientId, tenantId] = params as [string, string];
        return clients.filter((c) => c.id === clientId && c.tenant_id === tenantId) as T[];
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
          incoterms: incoterms ?? null,
          currency,
          exchange_rate: null,
          header_data: {},
          progress_pct: progressPct,
          created_by: createdBy ?? null,
          approved_by: null,
          approved_at: null,
          created_at: now,
          updated_at: now,
        };
        shipments.push(row);
        return [row] as T[];
      }

      if (
        normalized.startsWith('select id from shipments.shipments where id = $1 and tenant_id = $2')
      ) {
        const [id, tenantId] = params as [string, string];
        return shipments
          .filter((s) => s.id === id && s.tenant_id === tenantId)
          .map((s) => ({ id: s.id })) as T[];
      }

      if (
        normalized.startsWith('select id, status, progress_pct') &&
        normalized.includes('from shipments.shipments where id = $1 and tenant_id = $2')
      ) {
        const [id, tenantId] = params as [string, string];
        return shipments
          .filter((s) => s.id === id && s.tenant_id === tenantId)
          .map((s) => ({
            id: s.id,
            status: s.status,
            progress_pct: s.progress_pct,
            updated_at: s.updated_at,
          })) as T[];
      }

      if (
        normalized.includes('from shipments.shipments') &&
        normalized.includes('where id = $1 and tenant_id = $2')
      ) {
        const [id, tenantId] = params as [string, string];
        return shipments.filter((s) => s.id === id && s.tenant_id === tenantId) as T[];
      }

      if (
        normalized.includes('from shipments.shipments') &&
        normalized.includes('where tenant_id = $1')
      ) {
        const [tenantId] = params as [string];
        return shipments
          .filter((s) => s.tenant_id === tenantId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at)) as T[];
      }

      if (normalized.startsWith('insert into shipments.documents')) {
        const [
          id,
          tenantId,
          shipmentId,
          fileName,
          r2Key,
          contentType,
          sizeBytes,
          docGroup,
          docType,
        ] = params as [
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          DocumentRow['doc_group'],
          string,
        ];
        const row: DocumentRow = {
          id,
          tenant_id: tenantId,
          shipment_id: shipmentId,
          file_name: fileName,
          r2_key: r2Key,
          content_type: contentType,
          size_bytes: sizeBytes,
          doc_group: docGroup,
          doc_type: docType,
          parsed_data: null,
          created_at: new Date().toISOString(),
        };
        documents.push(row);
        return [row] as T[];
      }

      if (
        normalized.includes('from shipments.documents') &&
        normalized.includes('where shipment_id = $1 and tenant_id = $2')
      ) {
        const [shipmentId, tenantId] = params as [string, string];
        return documents.filter(
          (d) => d.shipment_id === shipmentId && d.tenant_id === tenantId,
        ) as T[];
      }

      if (
        normalized.includes('from shipments.line_items') &&
        normalized.includes('where shipment_id = $1 and tenant_id = $2')
      ) {
        const [shipmentId, tenantId] = params as [string, string];
        return lineItems
          .filter((l) => l.shipment_id === shipmentId && l.tenant_id === tenantId)
          .sort((a, b) => a.line_no - b.line_no) as T[];
      }

      if (
        normalized.includes('from shipments.warnings') &&
        normalized.includes('where shipment_id = $1 and tenant_id = $2')
      ) {
        const [shipmentId, tenantId] = params as [string, string];
        return warnings.filter(
          (w) => w.shipment_id === shipmentId && w.tenant_id === tenantId,
        ) as T[];
      }

      if (normalized.startsWith('update shipments.line_items set')) {
        // Last 3 params are lineId, shipmentId, tenantId
        const lineId = params[params.length - 3] as string;
        const shipmentId = params[params.length - 2] as string;
        const tenantId = params[params.length - 1] as string;
        const item = lineItems.find(
          (l) => l.id === lineId && l.shipment_id === shipmentId && l.tenant_id === tenantId,
        );
        if (!item) return [];

        const setClause = normalized.split(' set ')[1].split(' where ')[0];
        const assignments = setClause.split(',').map((s) => s.trim());
        for (const assign of assignments) {
          const match = assign.match(/^([a-z0-9_]+)\s*=\s*\$(\d+)$/);
          if (!match) continue;
          const [, col, idxStr] = match;
          const val = params[Number(idxStr) - 1];
          if (col === 'description_vi') item.description_vi = val as string | null;
          if (col === 'hs8_final') item.hs8_final = val as string | null;
          if (col === 'origin_country') item.origin_country = val as string | null;
          if (col === 'quantity') item.quantity = Number(val);
          if (col === 'unit_price') item.unit_price = Number(val);
        }
        if (setClause.includes('invoice_value =')) {
          item.invoice_value = Number((item.quantity * item.unit_price).toFixed(4));
        }
        item.updated_at = new Date().toISOString();
        return [item] as T[];
      }

      throw new Error(`Unhandled SQL in test mock: ${sql}`);
    },
  };
}

describe('shipments module', () => {
  it('classifies 1C26TYY VAT invoice, post-clearance noise, and cargo docs into 3 groups', () => {
    expect(classifyDocument('1C26TYY_00123.pdf')).toEqual({
      docGroup: 'LOCAL_CHARGE_VAT',
      docType: 'VatInvoice1C',
    });
    expect(classifyDocument('1C25TAA_99881.pdf')).toEqual({
      docGroup: 'LOCAL_CHARGE_VAT',
      docType: 'VatInvoice1C',
    });
    expect(classifyDocument('cuoc_local_charge_2026.pdf')).toEqual({
      docGroup: 'LOCAL_CHARGE_VAT',
      docType: 'VatInvoice1C',
    });

    expect(classifyDocument('ToKhaiHQ7N_QDTQ_308.xlsx')).toEqual({
      docGroup: 'POST_CLEARANCE_NOISE',
      docType: 'PostClearance',
    });
    expect(classifyDocument('MV.pdf')).toEqual({
      docGroup: 'POST_CLEARANCE_NOISE',
      docType: 'PostClearance',
    });
    expect(classifyDocument('thong_quan_ma_vach.pdf')).toEqual({
      docGroup: 'POST_CLEARANCE_NOISE',
      docType: 'PostClearance',
    });

    expect(classifyDocument('INV-2026.pdf')).toEqual({
      docGroup: 'CARGO_DOC',
      docType: 'Invoice',
    });
    expect(classifyDocument('PKL_Batch01.xlsx')).toEqual({
      docGroup: 'CARGO_DOC',
      docType: 'PackingList',
    });
    expect(classifyDocument('HBL_VN2026.pdf')).toEqual({
      docGroup: 'CARGO_DOC',
      docType: 'BillOfLading',
    });
    expect(classifyDocument('CO_FormE.pdf')).toEqual({
      docGroup: 'CARGO_DOC',
      docType: 'CO',
    });
    expect(classifyDocument('Arrival_Notice_01.pdf')).toEqual({
      docGroup: 'CARGO_DOC',
      docType: 'ArrivalNotice',
    });
    expect(classifyDocument('misc_notes.pdf')).toEqual({
      docGroup: 'CARGO_DOC',
      docType: 'Other',
    });
  });

  it('stores uploaded documents in ObjectStorage and blocks cross-tenant GET /api/shipments/:id with 404', async () => {
    const db = createInMemoryShipmentsDb();
    db.clients.push({ id: 'client-a', tenant_id: 'tenant-a' });
    db.clients.push({ id: 'client-b', tenant_id: 'tenant-b' });

    const storage = new InMemoryObjectStorage();
    const app = createApp({ db, storage, jwtSecret: JWT_SECRET });

    const tokenA = await signJwt(
      {
        tenantId: 'tenant-a',
        userId: 'user-a',
        email: 'a@portklar.test',
        role: 'Declarant',
      },
      JWT_SECRET,
    );
    const tokenB = await signJwt(
      {
        tenantId: 'tenant-b',
        userId: 'user-b',
        email: 'b@portklar.test',
        role: 'Declarant',
      },
      JWT_SECRET,
    );

    // Cross-tenant clientId rejected with 404
    const crossClientRes = await app.request('/api/shipments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        clientId: 'client-b',
        referenceNo: 'REF-BAD',
        direction: 'IMPORT',
      }),
    });
    expect(crossClientRes.status).toBe(404);

    // Create shipment for tenant A
    const createRes = await app.request('/api/shipments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        clientId: 'client-a',
        referenceNo: 'PK-IMP-2026-001',
        direction: 'IMPORT',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      tenantId: string;
      clientId: string;
      status: string;
      regimeCode: string;
    };
    expect(created.tenantId).toBe('tenant-a');
    expect(created.clientId).toBe('client-a');
    expect(created.status).toBe('UPLOADED');
    expect(created.regimeCode).toBe('A11');

    // Upload multiple documents (cargo + VAT + post-clearance)
    const formData = new FormData();
    formData.append(
      'files',
      new File([new Uint8Array([1, 2, 3, 4])], 'INV-2026.pdf', { type: 'application/pdf' }),
    );
    formData.append(
      'files',
      new File([new Uint8Array([5, 6, 7])], '1C26TYY_00123.pdf', { type: 'application/pdf' }),
    );
    formData.append(
      'files',
      new File([new Uint8Array([8, 9])], 'MV.pdf', { type: 'application/pdf' }),
    );

    const uploadRes = await app.request(`/api/shipments/${created.id}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formData,
    });
    expect(uploadRes.status).toBe(201);
    const uploadedBody = (await uploadRes.json()) as {
      documents: Array<{
        id: string;
        fileName: string;
        r2Key: string;
        docGroup: string;
        docType: string;
        sizeBytes: number;
      }>;
    };
    expect(uploadedBody.documents).toHaveLength(3);

    const invDoc = uploadedBody.documents.find((d) => d.fileName === 'INV-2026.pdf')!;
    expect(invDoc.docGroup).toBe('CARGO_DOC');
    expect(invDoc.docType).toBe('Invoice');
    expect(invDoc.r2Key).toContain(`tenants/tenant-a/shipments/${created.id}/`);
    expect(invDoc.sizeBytes).toBe(4);

    const storedBytes = await storage.get(invDoc.r2Key);
    expect(storedBytes).not.toBeNull();
    expect(Array.from(new Uint8Array(storedBytes!))).toEqual([1, 2, 3, 4]);

    const vatDoc = uploadedBody.documents.find((d) => d.fileName === '1C26TYY_00123.pdf')!;
    expect(vatDoc.docGroup).toBe('LOCAL_CHARGE_VAT');
    expect(vatDoc.docType).toBe('VatInvoice1C');

    const mvDoc = uploadedBody.documents.find((d) => d.fileName === 'MV.pdf')!;
    expect(mvDoc.docGroup).toBe('POST_CLEARANCE_NOISE');
    expect(mvDoc.docType).toBe('PostClearance');

    // Seed a line item for PATCH test
    db.lineItems.push({
      id: 'line-1',
      tenant_id: 'tenant-a',
      shipment_id: created.id,
      line_no: 1,
      description_raw: 'Steel bolt M8x40',
      description_vi: 'Bu lông thép',
      origin_country: 'CN',
      quantity: 100,
      unit: 'PCE',
      unit_price: 0.5,
      invoice_value: 50,
      currency: 'USD',
      allocated_charge_vnd: 0,
      hs8_proposed: '73181500',
      hs8_final: null,
      mfn_rate: 0.12,
      vat_rate: 0.08,
      fta_code: null,
      classification_tier: 'MEMORY',
      confidence: 0.9,
      rationale: 'Matched history',
      metadata: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Tenant A lists shipments
    const listResA = await app.request('/api/shipments', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(listResA.status).toBe(200);
    const listA = (await listResA.json()) as { items: Array<{ id: string }> };
    expect(listA.items.map((s) => s.id)).toEqual([created.id]);

    // Tenant B sees empty list
    const listResB = await app.request('/api/shipments', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(listResB.status).toBe(200);
    const listB = (await listResB.json()) as { items: Array<{ id: string }> };
    expect(listB.items).toHaveLength(0);

    // Tenant A gets detail
    const detailResA = await app.request(`/api/shipments/${created.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(detailResA.status).toBe(200);
    const detailA = (await detailResA.json()) as {
      shipment: { id: string };
      documents: unknown[];
      lineItems: unknown[];
      warnings: unknown[];
    };
    expect(detailA.shipment.id).toBe(created.id);
    expect(detailA.documents).toHaveLength(3);
    expect(detailA.lineItems).toHaveLength(1);
    expect(detailA.warnings).toHaveLength(0);

    // Tenant B blocked from GET detail, GET status, POST documents, PATCH line
    const detailResB = await app.request(`/api/shipments/${created.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(detailResB.status).toBe(404);

    const statusResB = await app.request(`/api/shipments/${created.id}/status`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(statusResB.status).toBe(404);

    const patchResB = await app.request(`/api/shipments/${created.id}/lines/line-1`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ selectedHs8: '73181590' }),
    });
    expect(patchResB.status).toBe(404);

    // Tenant A gets status
    const statusResA = await app.request(`/api/shipments/${created.id}/status`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(statusResA.status).toBe(200);
    const statusA = (await statusResA.json()) as {
      id: string;
      status: string;
      stage: string;
      percent: number;
      message: string;
    };
    expect(statusA.id).toBe(created.id);
    expect(statusA.status).toBe('UPLOADED');
    expect(statusA.percent).toBe(10);
    expect(typeof statusA.stage).toBe('string');
    expect(typeof statusA.message).toBe('string');

    // Tenant A edits line item
    const patchResA = await app.request(`/api/shipments/${created.id}/lines/line-1`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        standardDescriptionVi: 'Bu lông thép không gỉ M8x40',
        selectedHs8: '73181590',
        originCountry: 'JP',
        quantity: 200,
        unitPrice: 0.75,
      }),
    });
    expect(patchResA.status).toBe(200);
    const patched = (await patchResA.json()) as {
      lineItem: {
        standardDescriptionVi: string;
        selectedHs8: string;
        originCountry: string;
        quantity: number;
        unitPrice: number;
        invoiceValue: number;
      };
    };
    expect(patched.lineItem.standardDescriptionVi).toBe('Bu lông thép không gỉ M8x40');
    expect(patched.lineItem.selectedHs8).toBe('73181590');
    expect(patched.lineItem.originCountry).toBe('JP');
    expect(patched.lineItem.quantity).toBe(200);
    expect(patched.lineItem.unitPrice).toBe(0.75);
    expect(patched.lineItem.invoiceValue).toBe(150);
  });
});
