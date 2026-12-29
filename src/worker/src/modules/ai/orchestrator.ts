import type { QueryExecutor } from '../../db/client';
import { ShipmentNotFoundError } from '../export/approvalService';
import { evaluateShipmentRules, type RuleWarning } from '../rules/index';
import type { ObjectStorage } from '../shipments/storage';
import type { Direction, RegimeCode, ShipmentStatus, WarningSeverity } from '../shipments/types';
import { classifyLineItem, type LineAdvisory } from './classifier';
import { extractShipmentDocuments, type StoredDocInput } from './extractor';
import { ProviderConfigError, type LLMProvider } from './providers/types';
import { hybridRetrieve } from './retriever';

const INSERT_BATCH_SIZE = 200;

export interface AnalyzeShipmentDeps {
  db: QueryExecutor;
  storage: ObjectStorage;
  llm: LLMProvider;
}

export interface AnalyzeSummary {
  shipmentId: string;
  status: ShipmentStatus;
  regimeCode: RegimeCode;
  lineCount: number;
  warningCount: number;
  hasErrors: boolean;
  totalLocalChargeVnd: number;
  skippedFiles: string[];
  embeddingFallbackUsed: boolean;
}

interface ShipmentRow {
  id: string;
  tenant_id: string;
  client_id: string;
  reference_no: string;
  direction: Direction;
  regime_code: RegimeCode;
  status: ShipmentStatus;
  incoterms: string | null;
  currency: string | null;
  exchange_rate: number | string | null;
  header_data: Record<string, unknown> | string | null;
}

interface DocumentRow {
  id: string;
  file_name: string;
  r2_key: string;
  content_type: string;
  doc_group: 'CARGO_DOC' | 'LOCAL_CHARGE_VAT' | 'POST_CLEARANCE_NOISE';
  doc_type: string;
}

function parseHeaderData(val: Record<string, unknown> | string | null): Record<string, unknown> {
  if (!val) return {};
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return val;
}

function mapWarningSeverity(severity: RuleWarning['severity']): WarningSeverity {
  if (severity === 'ERROR') return 'BLOCKER';
  if (severity === 'WARNING') return 'WARNING';
  return 'INFO';
}

function resolveRegimeCode(
  direction: Direction,
  current: RegimeCode,
  advisories: LineAdvisory[],
): RegimeCode {
  if (direction === 'EXPORT') return 'B11';
  if (advisories.some((a) => a.regimeCode === 'A12')) return 'A12';
  return current === 'A12' ? 'A12' : 'A11';
}

/**
 * Orchestrates the full AI pre-declaration analysis pipeline for a shipment:
 * 1. Verifies shipment ownership by tenant_id & loads documents.
 * 2. Transitions status to 'PROCESSING' (stage: PARSING -> ANALYZING).
 * 3. Extracts documents, optionally embeds line queries (FTS fallback if embed throws ProviderConfigError).
 * 4. Runs hybridRetrieve -> classifyLineItem (Tier 1 / Tier 2) -> evaluateShipmentRules.
 * 5. Batch-inserts validated line_items & warnings and transitions status to 'READY_FOR_REVIEW'.
 */
export async function analyzeShipment(
  deps: AnalyzeShipmentDeps,
  tenantId: string,
  shipmentId: string,
): Promise<AnalyzeSummary> {
  const shipmentRows = await deps.db.query<ShipmentRow>(
    `SELECT id, tenant_id, client_id, reference_no, direction, regime_code,
            status, incoterms, currency, exchange_rate, header_data
     FROM shipments.shipments
     WHERE id = $1 AND tenant_id = $2
     LIMIT 1`,
    [shipmentId, tenantId],
  );

  if (shipmentRows.length === 0) {
    throw new ShipmentNotFoundError(shipmentId);
  }

  const shipment = shipmentRows[0];
  const baseHeaderData = parseHeaderData(shipment.header_data);

  const docRows = await deps.db.query<DocumentRow>(
    `SELECT id, file_name, r2_key, content_type, doc_group, doc_type
     FROM shipments.documents
     WHERE shipment_id = $1 AND tenant_id = $2
     ORDER BY created_at ASC`,
    [shipmentId, tenantId],
  );

  // Transition to PROCESSING (parsing stage)
  await deps.db.query(
    `UPDATE shipments.shipments
     SET status = 'PROCESSING', progress_pct = $1, header_data = $2::jsonb, updated_at = NOW()
     WHERE id = $3 AND tenant_id = $4`,
    [
      20,
      JSON.stringify({ ...baseHeaderData, analysisStage: 'PARSING' }),
      shipmentId,
      tenantId,
    ],
  );

  try {
    const storedDocs: StoredDocInput[] = docRows.map((d) => ({
      fileName: d.file_name,
      storagePath: d.r2_key,
      docGroup: d.doc_group,
      docType: d.doc_type,
      contentType: d.content_type,
    }));

    const extracted = await extractShipmentDocuments(storedDocs, deps.storage, deps.llm);

    // Advance progress to analyzing stage
    await deps.db.query(
      `UPDATE shipments.shipments
       SET status = 'PROCESSING', progress_pct = $1, header_data = $2::jsonb, updated_at = NOW()
       WHERE id = $3 AND tenant_id = $4`,
      [
        50,
        JSON.stringify({ ...baseHeaderData, analysisStage: 'ANALYZING' }),
        shipmentId,
        tenantId,
      ],
    );

    const queryTexts = extracted.lines.map((line) =>
      [line.partNumber, line.rawDescription].filter(Boolean).join(' '),
    );

    let queryVectors: Array<number[] | null> = queryTexts.map(() => null);
    let embeddingFallbackUsed = false;

    if (queryTexts.length > 0) {
      try {
        const embedded = await deps.llm.embed(queryTexts);
        queryVectors = queryTexts.map((_, i) => embedded[i] ?? null);
      } catch (err) {
        if (err instanceof ProviderConfigError) {
          embeddingFallbackUsed = true;
          queryVectors = queryTexts.map(() => null);
        } else {
          throw err;
        }
      }
    }

    const advisories: LineAdvisory[] = [];
    for (let i = 0; i < extracted.lines.length; i++) {
      const line = extracted.lines[i];
      const retrieval = await hybridRetrieve(
        deps.db,
        tenantId,
        queryTexts[i] ?? line.rawDescription,
        queryVectors[i] ?? null,
      );
      const advisory = await classifyLineItem(line, shipment.direction, retrieval, deps.llm);
      advisories.push(advisory);
    }

    const currency = extracted.header.currency ?? shipment.currency ?? 'USD';
    const exchangeRate =
      extracted.header.exchangeRate ??
      (shipment.exchange_rate !== null ? Number(shipment.exchange_rate) : undefined);

    const rulesResult = await evaluateShipmentRules(deps.db, {
      header: {
        ...extracted.header,
        currency,
        ...(exchangeRate !== undefined && Number.isFinite(exchangeRate) ? { exchangeRate } : {}),
      },
      lines: advisories,
      totalLocalChargeVnd: extracted.totalLocalChargeVnd,
    });

    const allocationByLineNo = new Map(rulesResult.allocation.lines.map((a) => [a.lineNo, a]));
    const validationByLineNo = new Map(rulesResult.validation.lines.map((v) => [v.lineNo, v]));

    // Clear previous AI rows before batch-inserting fresh results
    await deps.db.query(
      'DELETE FROM shipments.warnings WHERE shipment_id = $1 AND tenant_id = $2',
      [shipmentId, tenantId],
    );
    await deps.db.query(
      'DELETE FROM shipments.line_items WHERE shipment_id = $1 AND tenant_id = $2',
      [shipmentId, tenantId],
    );

    const lineIdByLineNo = new Map<number, string>();

    // Batch multi-row INSERT for shipments.line_items
    for (let offset = 0; offset < advisories.length; offset += INSERT_BATCH_SIZE) {
      const batch = advisories.slice(offset, offset + INSERT_BATCH_SIZE);
      const placeholders: string[] = [];
      const params: unknown[] = [];
      let p = 1;

      for (const advisory of batch) {
        const lineId = crypto.randomUUID();
        lineIdByLineNo.set(advisory.lineNo, lineId);

        const alloc = allocationByLineNo.get(advisory.lineNo);
        const valid = validationByLineNo.get(advisory.lineNo);
        const hs8 = valid?.normalizedHs8 ?? (advisory.selectedHs8 || null);

        placeholders.push(
          `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}::jsonb)`,
        );
        params.push(
          lineId,
          tenantId,
          shipmentId,
          advisory.lineNo,
          advisory.rawDescription,
          advisory.standardDescriptionVi,
          advisory.originCountry ?? null,
          advisory.quantity,
          advisory.unit,
          advisory.unitPrice,
          advisory.invoiceValue,
          currency,
          alloc?.allocatedChargeVnd ?? 0,
          advisory.selectedHs8 || null,
          hs8,
          valid?.tariff?.mfnRate ?? null,
          valid?.tariff?.vatRate ?? null,
          advisory.tierUsed,
          advisory.confidenceScore,
          advisory.rationale ?? null,
          JSON.stringify({
            partNumber: advisory.partNumber,
            provenance: advisory.provenance,
            top3Hs: advisory.top3Hs,
            evidenceSource: advisory.evidenceSource,
            regimeCode: advisory.regimeCode,
            hsHierarchy: advisory.hsHierarchy,
            llmComplianceNotes: advisory.llmComplianceNotes,
            matchedRuleIds: valid?.matchedRuleIds ?? [],
            allocatedChargeInvoiceCurrency: alloc?.allocatedChargeInvoiceCurrency ?? 0,
            taxableValue: alloc?.taxableValue ?? advisory.invoiceValue,
            taxableUnitPrice: alloc?.taxableUnitPrice ?? advisory.unitPrice,
          }),
        );
      }

      await deps.db.query(
        `INSERT INTO shipments.line_items (
           id, tenant_id, shipment_id, line_no, description_raw, description_vi,
           origin_country, quantity, unit, unit_price, invoice_value, currency,
           allocated_charge_vnd, hs8_proposed, hs8_final, mfn_rate, vat_rate,
           classification_tier, confidence, rationale, metadata
         )
         VALUES ${placeholders.join(', ')}`,
        params,
      );
    }

    // Batch multi-row INSERT for shipments.warnings
    for (let offset = 0; offset < rulesResult.warnings.length; offset += INSERT_BATCH_SIZE) {
      const batch = rulesResult.warnings.slice(offset, offset + INSERT_BATCH_SIZE);
      const placeholders: string[] = [];
      const params: unknown[] = [];
      let p = 1;

      for (const warning of batch) {
        const lineItemId =
          warning.lineNo !== undefined ? (lineIdByLineNo.get(warning.lineNo) ?? null) : null;
        placeholders.push(
          `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++})`,
        );
        params.push(
          crypto.randomUUID(),
          tenantId,
          shipmentId,
          lineItemId,
          warning.code,
          mapWarningSeverity(warning.severity),
          warning.messageVi,
          warning.legalRef ?? null,
        );
      }

      await deps.db.query(
        `INSERT INTO shipments.warnings (
           id, tenant_id, shipment_id, line_item_id, code, severity, message_vi, legal_basis
         )
         VALUES ${placeholders.join(', ')}`,
        params,
      );
    }

    const regimeCode = resolveRegimeCode(shipment.direction, shipment.regime_code, advisories);
    const mergedHeaderData = {
      ...baseHeaderData,
      ...extracted.header,
      localCharges: extracted.localCharges,
      totalLocalChargeVnd: extracted.totalLocalChargeVnd,
      skippedFiles: extracted.skippedFiles,
      analysisStage: 'COMPLETED',
      embeddingFallbackUsed,
    };

    await deps.db.query(
      `UPDATE shipments.shipments
       SET status = 'READY_FOR_REVIEW',
           progress_pct = $1,
           regime_code = $2,
           incoterms = $3,
           currency = $4,
           exchange_rate = $5,
           header_data = $6::jsonb,
           updated_at = NOW()
       WHERE id = $7 AND tenant_id = $8`,
      [
        100,
        regimeCode,
        extracted.header.incoterms ?? shipment.incoterms ?? null,
        currency,
        exchangeRate ?? null,
        JSON.stringify(mergedHeaderData),
        shipmentId,
        tenantId,
      ],
    );

    return {
      shipmentId,
      status: 'READY_FOR_REVIEW',
      regimeCode,
      lineCount: advisories.length,
      warningCount: rulesResult.warnings.length,
      hasErrors: rulesResult.hasErrors,
      totalLocalChargeVnd: extracted.totalLocalChargeVnd,
      skippedFiles: extracted.skippedFiles,
      embeddingFallbackUsed,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Analysis failed';
    await deps.db.query(
      `UPDATE shipments.shipments
       SET status = 'UPLOADED',
           progress_pct = $1,
           header_data = $2::jsonb,
           updated_at = NOW()
       WHERE id = $3 AND tenant_id = $4`,
      [
        10,
        JSON.stringify({
          ...baseHeaderData,
          analysisStage: 'FAILED',
          analysisError: message,
        }),
        shipmentId,
        tenantId,
      ],
    );
    throw err;
  }
}
