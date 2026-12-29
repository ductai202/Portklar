import type { ExtractedLine, HsCandidate, ProposedLine } from '../rules/types';
import type { LLMProvider } from './providers/types';
import type { RetrievalBundle } from './retriever';

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.78;
export const UNVERIFIED_NOTE_TAG = 'Cần kiểm tra Thông tư/Nghị định';

export type ClassificationTier = 'TIER_1_FAST' | 'TIER_2_DEEP';

export interface HsHierarchyWalk {
  hs2?: string;
  hs4?: string;
  hs6?: string;
  hs8?: string;
}

export interface LineAdvisory extends ProposedLine {
  regimeCode: 'A11' | 'A12' | 'B11';
  tierUsed: ClassificationTier;
  rationale?: string;
  hsHierarchy?: HsHierarchyWalk;
}

interface LlmClassificationResponse {
  standardDescriptionVi?: string;
  selectedHs8?: string;
  top3Hs?: HsCandidate[];
  regimeCode?: string;
  confidenceScore?: number;
  evidenceSource?: 'tenant_memory' | 'shared_tariff' | 'deep_search';
  llmComplianceNotes?: string[];
  rationale?: string;
  hsHierarchy?: HsHierarchyWalk;
}

function normalizeRegimeCode(
  direction: 'IMPORT' | 'EXPORT',
  raw?: string,
): 'A11' | 'A12' | 'B11' {
  if (direction === 'EXPORT') {
    return 'B11';
  }
  const upper = raw?.trim().toUpperCase();
  return upper === 'A12' ? 'A12' : 'A11';
}

function coerceHs8(val: unknown): string {
  return String(val ?? '').replace(/\D/g, '').slice(0, 8);
}

function ensureComplianceNoteTag(notes: unknown): string[] {
  if (!notes) return [];
  const rawItems = Array.isArray(notes) ? notes : [notes];
  return rawItems
    .filter((item): item is string => typeof item === 'string')
    .map((n) => n.trim())
    .filter(Boolean)
    .map((note) =>
      note.includes(UNVERIFIED_NOTE_TAG) ? note : `${note} — ${UNVERIFIED_NOTE_TAG}`,
    );
}

function clampConfidence(score: unknown): number {
  const n = typeof score === 'number' ? score : Number(score);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function formatRetrievalContext(retrieval: RetrievalBundle): string {
  const memLines = retrieval.memoryMatches.map(
    (m, i) =>
      `  ${i + 1}. [HS8=${m.hs8}, regime=${m.regimeCode ?? 'N/A'}, rrf=${m.rrfScore.toFixed(4)}] ${m.productDescription}`,
  );
  const tariffLines = retrieval.tariffCandidates.map(
    (t, i) =>
      `  ${i + 1}. [HS8=${t.hs8}, MFN=${t.mfnRate ?? 'N/A'}%, VAT=${t.vatRate ?? 'N/A'}%] ${t.descriptionVi}${t.descriptionEn ? ` (${t.descriptionEn})` : ''}`,
  );

  return [
    'Tenant Memory Matches (historical declarations for THIS tenant only):',
    memLines.length > 0 ? memLines.join('\n') : '  (none)',
    '',
    'Shared AHTN Tariff Candidates:',
    tariffLines.length > 0 ? tariffLines.join('\n') : '  (none)',
  ].join('\n');
}

function buildAdvisory(
  line: ExtractedLine,
  direction: 'IMPORT' | 'EXPORT',
  raw: LlmClassificationResponse,
  tierUsed: ClassificationTier,
  fallbackEvidence: 'tenant_memory' | 'shared_tariff' | 'deep_search',
): LineAdvisory {
  const selectedHs8 = coerceHs8(raw.selectedHs8);
  const top3Hs = Array.isArray(raw.top3Hs)
    ? raw.top3Hs.slice(0, 3).map((c) => ({
        hs8: coerceHs8(c?.hs8),
        confidence: clampConfidence(c?.confidence),
        ...(c?.reason ? { reason: String(c.reason) } : {}),
      }))
    : selectedHs8
      ? [{ hs8: selectedHs8, confidence: clampConfidence(raw.confidenceScore) }]
      : [];

  return {
    ...line,
    standardDescriptionVi: raw.standardDescriptionVi?.trim() || line.rawDescription,
    selectedHs8,
    top3Hs,
    regimeCode: normalizeRegimeCode(direction, raw.regimeCode),
    confidenceScore: clampConfidence(raw.confidenceScore),
    evidenceSource: raw.evidenceSource ?? fallbackEvidence,
    llmComplianceNotes: ensureComplianceNoteTag(raw.llmComplianceNotes),
    tierUsed,
    ...(raw.rationale ? { rationale: raw.rationale } : {}),
    ...(raw.hsHierarchy ? { hsHierarchy: raw.hsHierarchy } : {}),
  };
}

/**
 * Classifies a single extracted line item using a 2-tier LLM pipeline:
 * - Tier 1 (`tier: 'fast'`) runs first using tenant memory + AHTN candidates.
 * - If confidence < threshold (default 0.78), escalates to Tier 2 (`tier: 'deep'`)
 *   with P/N spec inference and GRI hierarchy walk (HS2 -> HS4 -> HS6 -> HS8).
 */
export async function classifyLineItem(
  line: ExtractedLine,
  direction: 'IMPORT' | 'EXPORT',
  retrieval: RetrievalBundle,
  llm: LLMProvider,
  threshold: number = DEFAULT_CONFIDENCE_THRESHOLD,
): Promise<LineAdvisory> {
  const allowedRegimes = direction === 'IMPORT' ? 'A11 or A12' : 'B11';
  const retrievalContext = formatRetrievalContext(retrieval);

  const tier1Response = await llm.generateJson<LlmClassificationResponse>({
    tier: 'fast',
    temperature: 0,
    systemInstruction: `You are a senior Vietnamese customs classifier (AHTN 2022). Return ONLY valid JSON. Never hallucinate legal circulars; any regulatory note must be factual and conservative.`,
    prompt: `Classify this ${direction} line item for Vietnamese customs pre-declaration (allowed regimeCode: ${allowedRegimes}).

Line Item:
- Line No: ${line.lineNo}
- Part Number: ${line.partNumber ?? 'N/A'}
- Raw Description: ${line.rawDescription}
- Quantity: ${line.quantity} ${line.unit}
- Unit Price: ${line.unitPrice}
- Invoice Value: ${line.invoiceValue}
- Origin Country: ${line.originCountry ?? 'N/A'}

${retrievalContext}

Return JSON:
{
  "standardDescriptionVi": "Vietnamese customs description",
  "selectedHs8": "8-digit HS code",
  "top3Hs": [{ "hs8": "8 digits", "confidence": 0.0-1.0, "reason": "short reason" }],
  "regimeCode": "${direction === 'IMPORT' ? 'A11' : 'B11'}",
  "confidenceScore": 0.0-1.0,
  "evidenceSource": "tenant_memory" | "shared_tariff" | "deep_search",
  "llmComplianceNotes": ["optional regulatory reminders"]
}`,
  });

  const tier1Advisory = buildAdvisory(
    line,
    direction,
    tier1Response,
    'TIER_1_FAST',
    retrieval.memoryMatches.length > 0 ? 'tenant_memory' : 'shared_tariff',
  );

  if (tier1Advisory.confidenceScore >= threshold) {
    return tier1Advisory;
  }

  const tier2Response = await llm.generateJson<LlmClassificationResponse>({
    tier: 'deep',
    temperature: 0,
    systemInstruction: `You are a principal Vietnamese customs HS classification specialist. Perform a rigorous GRI 1–6 hierarchy walk (HS2 -> HS4 -> HS6 -> HS8) using part number and technical specification inference. Return ONLY valid JSON.`,
    prompt: `Tier 1 confidence (${tier1Advisory.confidenceScore.toFixed(2)}) was below threshold (${threshold.toFixed(2)}). Perform deep classification for this ${direction} item (allowed regimeCode: ${allowedRegimes}).

Line Item:
- Line No: ${line.lineNo}
- Part Number / Model: ${line.partNumber ?? 'N/A'}
- Raw Description: ${line.rawDescription}
- Quantity: ${line.quantity} ${line.unit}
- Unit Price: ${line.unitPrice}
- Origin Country: ${line.originCountry ?? 'N/A'}

Tier 1 Proposal:
- HS8: ${tier1Advisory.selectedHs8 || 'N/A'}
- Description VI: ${tier1Advisory.standardDescriptionVi}
- Confidence: ${tier1Advisory.confidenceScore}

${retrievalContext}

Required Analysis:
1. Infer manufacturer / technical specifications from part number "${line.partNumber ?? 'N/A'}" and description.
2. Walk the GRI hierarchy explicitly: HS2 -> HS4 -> HS6 -> HS8.
3. Choose the best 8-digit AHTN HS code and allowed regimeCode (${allowedRegimes}).

Return JSON:
{
  "standardDescriptionVi": "Precise Vietnamese customs description including specs/model",
  "selectedHs8": "8-digit HS code",
  "top3Hs": [{ "hs8": "8 digits", "confidence": 0.0-1.0, "reason": "GRI rationale" }],
  "regimeCode": "${direction === 'IMPORT' ? 'A11' : 'B11'}",
  "confidenceScore": 0.0-1.0,
  "evidenceSource": "deep_search",
  "hsHierarchy": { "hs2": "XX", "hs4": "XXXX", "hs6": "XXXXXX", "hs8": "XXXXXXXX" },
  "rationale": "Concise GRI 1-6 summary",
  "llmComplianceNotes": ["optional regulatory reminders"]
}`,
  });

  return buildAdvisory(line, direction, tier2Response, 'TIER_2_DEEP', 'deep_search');
}
