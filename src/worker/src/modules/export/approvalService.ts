import type { QueryExecutor } from '../../db/client';
import type { Direction, RegimeCode, ShipmentStatus } from '../shipments/types';

const BATCH_SIZE = 250;
const HS8_REGEX = /^\d{8}$/;

export class ShipmentNotFoundError extends Error {
  constructor(shipmentId: string) {
    super(`Shipment not found: ${shipmentId}`);
    this.name = 'ShipmentNotFoundError';
  }
}

interface ShipmentApprovalRow {
  id: string;
  tenant_id: string;
  client_id: string;
  reference_no: string;
  direction: Direction;
  regime_code: RegimeCode;
  status: ShipmentStatus;
  currency: string | null;
}

interface ApprovalLineRow {
  id: string;
  line_no: number;
  description_raw: string;
  description_vi: string | null;
  origin_country: string | null;
  unit: string | null;
  unit_price: number | string | null;
  currency: string | null;
  hs8_proposed: string | null;
  hs8_final: string | null;
}

function normalizeForSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function toNullableNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Verifies shipment ownership, sets status to 'APPROVED', and batch-inserts
 * approved line items into tenant_memory.entries scoped to tenant_id + client_id.
 */
export async function approveShipmentAndLearn(
  db: QueryExecutor,
  tenantId: string,
  shipmentId: string,
  approvedBy?: string | null,
): Promise<{ learnedCount: number; alreadyApproved: boolean }> {
  const shipments = await db.query<ShipmentApprovalRow>(
    `SELECT id, tenant_id, client_id, reference_no, direction, regime_code, status, currency
     FROM shipments.shipments
     WHERE id = $1 AND tenant_id = $2
     LIMIT 1`,
    [shipmentId, tenantId],
  );

  if (shipments.length === 0) {
    throw new ShipmentNotFoundError(shipmentId);
  }

  const shipment = shipments[0];

  if (shipment.status === 'APPROVED' || shipment.status === 'EXPORTED') {
    return { learnedCount: 0, alreadyApproved: true };
  }

  await db.query(
    `UPDATE shipments.shipments
     SET status = 'APPROVED', approved_by = $1, approved_at = NOW(), updated_at = NOW()
     WHERE id = $2 AND tenant_id = $3`,
    [approvedBy ?? null, shipmentId, tenantId],
  );

  const lines = await db.query<ApprovalLineRow>(
    `SELECT id, line_no, description_raw, description_vi, origin_country,
            unit, unit_price, currency, hs8_proposed, hs8_final
     FROM shipments.line_items
     WHERE shipment_id = $1 AND tenant_id = $2
     ORDER BY line_no ASC`,
    [shipmentId, tenantId],
  );

  const learnable = lines
    .map((line) => {
      const hs8 = (line.hs8_final ?? line.hs8_proposed ?? '').trim();
      const description = (line.description_vi ?? '').trim() || line.description_raw.trim();
      if (!HS8_REGEX.test(hs8) || !description) {
        return null;
      }
      return {
        id: crypto.randomUUID(),
        declarationNo: shipment.reference_no,
        direction: shipment.direction,
        regimeCode: shipment.regime_code,
        description,
        normalizedText: normalizeForSearch(description),
        hs8,
        originCountry: line.origin_country ?? null,
        unit: line.unit ?? null,
        unitPrice: toNullableNumber(line.unit_price),
        currency: line.currency ?? shipment.currency ?? null,
        metadataJson: JSON.stringify({
          shipmentId: shipment.id,
          lineItemId: line.id,
          lineNo: line.line_no,
        }),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  for (let offset = 0; offset < learnable.length; offset += BATCH_SIZE) {
    const chunk = learnable.slice(offset, offset + BATCH_SIZE);
    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (let i = 0; i < chunk.length; i++) {
      const item = chunk[i];
      const base = i * 14;
      valueTuples.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, 'APPROVED_DRAFT', $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}::jsonb)`,
      );
      params.push(
        item.id,
        tenantId,
        shipment.client_id,
        item.declarationNo,
        item.direction,
        item.regimeCode,
        item.description,
        item.normalizedText,
        item.hs8,
        item.originCountry,
        item.unit,
        item.unitPrice,
        item.currency,
        item.metadataJson,
      );
    }

    await db.query(
      `INSERT INTO tenant_memory.entries (
         id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
         product_description, normalized_text, hs8, origin_country, unit, unit_price, currency, metadata
       ) VALUES ${valueTuples.join(', ')}`,
      params,
    );
  }

  return { learnedCount: learnable.length, alreadyApproved: false };
}
