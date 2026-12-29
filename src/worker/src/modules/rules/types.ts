export interface ExtractedHeader {
  invoiceNo?: string;
  invoiceDate?: string;
  incoterms?: string;
  currency?: string;
  exchangeRate?: number;
  invoiceTotal?: number;
  grossWeight?: number;
  netWeight?: number;
  blPackages?: number;
  pklPackages?: number;
  invoiceOrigin?: string;
  coOrigin?: string;
  billOfLadingNo?: string;
  customsOffice?: string;
}

export interface DocumentProvenance {
  file: string;
  pageOrSheet?: string | number;
  row?: number;
}

export interface ExtractedLine {
  lineNo: number;
  partNumber?: string;
  rawDescription: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  invoiceValue: number;
  originCountry?: string;
  provenance?: DocumentProvenance;
}

export interface HsCandidate {
  hs8: string;
  confidence: number;
  reason?: string;
}

export interface ProposedLine extends ExtractedLine {
  standardDescriptionVi: string;
  selectedHs8: string;
  top3Hs: HsCandidate[];
  confidenceScore: number;
  evidenceSource: 'tenant_memory' | 'shared_tariff' | 'deep_search';
  memoryTariffRate?: number;
  llmComplianceNotes?: string[];
}

export interface RuleWarning {
  code: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  category: 'CROSS_CHECK' | 'ALLOCATION' | 'TARIFF' | 'COMPLIANCE';
  lineNo?: number;
  messageVi: string;
  legalRef?: string;
  provenance?: unknown;
}

export interface AllocationLineInput {
  lineNo: number;
  invoiceValue: number;
  quantity: number;
}

export interface AllocatedLine {
  lineNo: number;
  allocatedChargeVnd: number;
  allocatedChargeInvoiceCurrency: number;
  taxableValue: number;
  taxableUnitPrice: number;
}

export interface AllocationOutput {
  lines: AllocatedLine[];
  warnings: RuleWarning[];
  totalAllocatedVnd: number;
  totalAllocatedInvoiceCurrency: number;
  method: 'VALUE' | 'QUANTITY' | 'EQUAL' | 'ZERO';
}

export interface MatchedTariffInfo {
  hs8: string;
  mfnRate: number | null;
  vatRate: number | null;
  ftaRates: Record<string, number>;
}

export interface ValidatedLine {
  lineNo: number;
  selectedHs8: string;
  normalizedHs8: string | null;
  hsExists: boolean;
  tariff: MatchedTariffInfo | null;
  matchedRuleIds: string[];
  llmComplianceNotes: string[];
}

export interface ValidationOutput {
  lines: ValidatedLine[];
  warnings: RuleWarning[];
}

export interface RulesEvaluationInput {
  header: ExtractedHeader;
  lines: ProposedLine[];
  totalLocalChargeVnd?: number;
}

export interface RulesEvaluationResult {
  warnings: RuleWarning[];
  allocation: AllocationOutput;
  validation: ValidationOutput;
  hasErrors: boolean;
}
