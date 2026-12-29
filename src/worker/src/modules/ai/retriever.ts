import type { QueryExecutor } from '../../db/client';

const RRF_K = 60;
const DEFAULT_TOP_K = 5;

export interface MemoryMatch {
  id: string;
  tenantId: string;
  clientId: string | null;
  sourceType: 'ECUS_QDTQ' | 'APPROVED_DRAFT' | 'MANUAL';
  declarationNo: string | null;
  direction: 'IMPORT' | 'EXPORT' | null;
  regimeCode: string | null;
  productDescription: string;
  hs8: string;
  originCountry: string | null;
  unit: string | null;
  unitPrice: number | null;
  currency: string | null;
  metadata: Record<string, unknown>;
  vectorScore?: number;
  ftsScore?: number;
  rrfScore: number;
}

export interface TariffCandidate {
  hs8: string;
  descriptionVi: string;
  descriptionEn: string | null;
  unit: string | null;
  mfnRate: number | null;
  vatRate: number | null;
  ftaRates: Record<string, number>;
  versionYear: number;
}

export interface RetrievalBundle {
  memoryMatches: MemoryMatch[];
  tariffCandidates: TariffCandidate[];
}

interface RawMemoryRow {
  id: string;
  tenant_id: string;
  client_id: string | null;
  source_type: 'ECUS_QDTQ' | 'APPROVED_DRAFT' | 'MANUAL';
  declaration_no: string | null;
  direction: 'IMPORT' | 'EXPORT' | null;
  regime_code: string | null;
  product_description: string;
  hs8: string;
  origin_country: string | null;
  unit: string | null;
  unit_price: number | string | null;
  currency: string | null;
  metadata: Record<string, unknown> | string | null;
  score: number | string | null;
}

interface RawTariffRow {
  hs8: string;
  description_vi: string;
  description_en: string | null;
  unit: string | null;
  mfn_rate: number | string | null;
  vat_rate: number | string | null;
  fta_rates: Record<string, number> | string | null;
  version_year: number | string;
}

function toNullableNumber(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseJsonObject<T extends Record<string, unknown>>(
  val: T | string | null | undefined,
): T {
  if (!val) return {} as T;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return {} as T;
    }
  }
  return val;
}

function formatVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}

function mapMemoryBase(row: RawMemoryRow): Omit<MemoryMatch, 'rrfScore' | 'vectorScore' | 'ftsScore'> {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    clientId: row.client_id,
    sourceType: row.source_type,
    declarationNo: row.declaration_no,
    direction: row.direction,
    regimeCode: row.regime_code,
    productDescription: row.product_description,
    hs8: row.hs8,
    originCountry: row.origin_country,
    unit: row.unit,
    unitPrice: toNullableNumber(row.unit_price),
    currency: row.currency,
    metadata: parseJsonObject<Record<string, unknown>>(row.metadata),
  };
}

function extractHsPrefix(queryText: string): string | null {
  const tokens = queryText
    .replace(/[.,;:/()\[\]{}]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (const token of tokens) {
    if (/^\d{4,8}$/.test(token)) {
      return token;
    }
  }
  return null;
}

/**
 * Performs tenant-scoped hybrid retrieval over `tenant_memory.entries` using
 * pgvector cosine distance (when queryVec is available) + PostgreSQL FTS/ILIKE
 * fused via Reciprocal Rank Fusion (RRF), plus separate lookup against
 * `shared.tariff_items` for AHTN 8-digit candidates.
 *
 * SECURITY: Every `tenant_memory.entries` query MUST bind `WHERE tenant_id = $1`.
 */
export async function hybridRetrieve(
  db: QueryExecutor,
  tenantId: string,
  queryText: string,
  queryVec: number[] | null,
  topK: number = DEFAULT_TOP_K,
): Promise<RetrievalBundle> {
  const limit = Math.max(1, Math.floor(topK));
  const candidateLimit = Math.max(limit * 2, 10);
  const trimmedQuery = queryText.trim();
  const ilikePattern = `%${trimmedQuery}%`;
  const hsPrefix = extractHsPrefix(trimmedQuery);

  const vectorQueryPromise: Promise<RawMemoryRow[]> =
    queryVec && queryVec.length > 0
      ? db.query<RawMemoryRow>(
          `SELECT id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
                  product_description, hs8, origin_country, unit, unit_price, currency, metadata,
                  1 - (embedding <=> $2::vector) AS score
           FROM tenant_memory.entries
           WHERE tenant_id = $1
             AND embedding IS NOT NULL
           ORDER BY embedding <=> $2::vector ASC
           LIMIT $3`,
          [tenantId, formatVectorLiteral(queryVec), candidateLimit],
        )
      : Promise.resolve([]);

  const ftsQueryPromise: Promise<RawMemoryRow[]> = trimmedQuery
    ? db.query<RawMemoryRow>(
        `SELECT id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
                product_description, hs8, origin_country, unit, unit_price, currency, metadata,
                ts_rank(
                  to_tsvector('simple', coalesce(product_description, '') || ' ' || coalesce(normalized_text, '')),
                  plainto_tsquery('simple', $2)
                ) AS score
         FROM tenant_memory.entries
         WHERE tenant_id = $1
           AND (
             to_tsvector('simple', coalesce(product_description, '') || ' ' || coalesce(normalized_text, ''))
             @@ plainto_tsquery('simple', $2)
             OR product_description ILIKE $3
             OR coalesce(normalized_text, '') ILIKE $3
           )
         ORDER BY score DESC
         LIMIT $4`,
        [tenantId, trimmedQuery, ilikePattern, candidateLimit],
      )
    : Promise.resolve([]);

  const tariffQueryPromise: Promise<RawTariffRow[]> = trimmedQuery
    ? hsPrefix
      ? db.query<RawTariffRow>(
          `SELECT hs8, description_vi, description_en, unit, mfn_rate, vat_rate, fta_rates, version_year,
                  ts_rank(
                    to_tsvector('simple', coalesce(description_vi, '') || ' ' || coalesce(description_en, '')),
                    plainto_tsquery('simple', $1)
                  ) AS score
           FROM shared.tariff_items
           WHERE to_tsvector('simple', coalesce(description_vi, '') || ' ' || coalesce(description_en, ''))
                 @@ plainto_tsquery('simple', $1)
              OR description_vi ILIKE $2
              OR coalesce(description_en, '') ILIKE $2
              OR hs8 LIKE $3
           ORDER BY score DESC
           LIMIT $4`,
          [trimmedQuery, ilikePattern, `${hsPrefix}%`, limit],
        )
      : db.query<RawTariffRow>(
          `SELECT hs8, description_vi, description_en, unit, mfn_rate, vat_rate, fta_rates, version_year,
                  ts_rank(
                    to_tsvector('simple', coalesce(description_vi, '') || ' ' || coalesce(description_en, '')),
                    plainto_tsquery('simple', $1)
                  ) AS score
           FROM shared.tariff_items
           WHERE to_tsvector('simple', coalesce(description_vi, '') || ' ' || coalesce(description_en, ''))
                 @@ plainto_tsquery('simple', $1)
              OR description_vi ILIKE $2
              OR coalesce(description_en, '') ILIKE $2
           ORDER BY score DESC
           LIMIT $3`,
          [trimmedQuery, ilikePattern, limit],
        )
    : Promise.resolve([]);

  const [vectorRows, ftsRows, tariffRows] = await Promise.all([
    vectorQueryPromise,
    ftsQueryPromise,
    tariffQueryPromise,
  ]);

  const fused = new Map<string, MemoryMatch>();

  vectorRows.forEach((row, rank) => {
    const score = toNullableNumber(row.score) ?? undefined;
    const rrfDelta = 1 / (RRF_K + rank + 1);
    const existing = fused.get(row.id);
    if (existing) {
      existing.vectorScore = score;
      existing.rrfScore += rrfDelta;
    } else {
      fused.set(row.id, {
        ...mapMemoryBase(row),
        vectorScore: score,
        rrfScore: rrfDelta,
      });
    }
  });

  ftsRows.forEach((row, rank) => {
    const score = toNullableNumber(row.score) ?? undefined;
    const rrfDelta = 1 / (RRF_K + rank + 1);
    const existing = fused.get(row.id);
    if (existing) {
      existing.ftsScore = score;
      existing.rrfScore += rrfDelta;
    } else {
      fused.set(row.id, {
        ...mapMemoryBase(row),
        ftsScore: score,
        rrfScore: rrfDelta,
      });
    }
  });

  const memoryMatches = Array.from(fused.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);

  const tariffCandidates: TariffCandidate[] = tariffRows.map((row) => ({
    hs8: row.hs8,
    descriptionVi: row.description_vi,
    descriptionEn: row.description_en,
    unit: row.unit,
    mfnRate: toNullableNumber(row.mfn_rate),
    vatRate: toNullableNumber(row.vat_rate),
    ftaRates: parseJsonObject<Record<string, number>>(row.fta_rates),
    versionYear: Number(row.version_year) || 2022,
  }));

  return {
    memoryMatches,
    tariffCandidates,
  };
}
