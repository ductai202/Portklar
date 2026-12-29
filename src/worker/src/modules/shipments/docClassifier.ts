import type { DocGroup, DocType } from './types';

export interface DocumentClassification {
  docGroup: DocGroup;
  docType: DocType;
}

const E_INVOICE_1C_PATTERN = /(?:^|[\s._-])1c2\d[a-z]{3}(?:[\s._-]|$)/i;
const LOCAL_CHARGE_KEYWORD_PATTERN = /(?:^|[\s._-])(?:vat|cuoc|local[\s._-]?charge)(?:[\s._-]|$)/i;
const POST_CLEARANCE_PATTERNS = [
  /^mv\.pdf$/i,
  /^mv[\s._-].*\.pdf$/i,
  /tokhaihq7[a-z0-9]*[\s._-]*qdtq/i,
  /(?:^|[\s._-])qdtq(?:[\s._-]|$)/i,
  /thong[\s._-]?quan/i,
  /ma[\s._-]?vach/i,
];

function getBaseName(fileName: string): string {
  const parts = fileName.replace(/\\/g, '/').split('/');
  return (parts[parts.length - 1] ?? '').trim();
}

function stripExtension(baseName: string): string {
  const lastDot = baseName.lastIndexOf('.');
  return lastDot > 0 ? baseName.slice(0, lastDot) : baseName;
}

function isPdf(baseName: string): boolean {
  return baseName.toLowerCase().endsWith('.pdf');
}

function matchesAnyToken(tokens: string[], normalizedStem: string, candidates: string[]): boolean {
  for (const candidate of candidates) {
    if (candidate.includes('_')) {
      const pattern = new RegExp(`(?:^|[\\s._-])${candidate.replace(/_/g, '[\\s._-]')}(?:[\\s._-]|$)`, 'i');
      if (pattern.test(normalizedStem)) {
        return true;
      }
    } else if (tokens.includes(candidate)) {
      return true;
    }
  }
  return false;
}

export function classifyDocument(fileName: string): DocumentClassification {
  const baseName = getBaseName(fileName);
  const stem = stripExtension(baseName);
  const lowerStem = stem.toLowerCase();

  // 1. Vietnam e-invoice VAT / local charge patterns
  if (
    E_INVOICE_1C_PATTERN.test(lowerStem) ||
    (isPdf(baseName) && LOCAL_CHARGE_KEYWORD_PATTERN.test(lowerStem))
  ) {
    return {
      docGroup: 'LOCAL_CHARGE_VAT',
      docType: 'VatInvoice1C',
    };
  }

  // 2. Post-clearance noise (MV.pdf, ToKhaiHQ7*_QDTQ_*, QDTQ, thong_quan, ma_vach)
  if (POST_CLEARANCE_PATTERNS.some((pattern) => pattern.test(baseName) || pattern.test(lowerStem))) {
    return {
      docGroup: 'POST_CLEARANCE_NOISE',
      docType: 'PostClearance',
    };
  }

  // 3. Cargo documents
  const tokens = lowerStem.split(/[\s._\-/()[\]]+/).filter(Boolean);

  if (matchesAnyToken(tokens, lowerStem, ['invoice', 'commercial_invoice', 'inv', 'ci'])) {
    return { docGroup: 'CARGO_DOC', docType: 'Invoice' };
  }

  if (matchesAnyToken(tokens, lowerStem, ['packing_list', 'packing', 'pkl', 'pl'])) {
    return { docGroup: 'CARGO_DOC', docType: 'PackingList' };
  }

  if (
    matchesAnyToken(tokens, lowerStem, [
      'bill_of_lading',
      'bill',
      'bol',
      'hbl',
      'mbl',
      'hawb',
      'mawb',
      'awb',
      'bl',
    ])
  ) {
    return { docGroup: 'CARGO_DOC', docType: 'BillOfLading' };
  }

  if (
    matchesAnyToken(tokens, lowerStem, [
      'co',
      'c_o',
      'form_e',
      'forme',
      'form_d',
      'formd',
      'form_a',
      'form_b',
      'eur1',
      'evfta',
      'cptpp',
    ])
  ) {
    return { docGroup: 'CARGO_DOC', docType: 'CO' };
  }

  if (matchesAnyToken(tokens, lowerStem, ['arrival_notice', 'arrival', 'giay_bao', 'an'])) {
    return { docGroup: 'CARGO_DOC', docType: 'ArrivalNotice' };
  }

  return { docGroup: 'CARGO_DOC', docType: 'Other' };
}
