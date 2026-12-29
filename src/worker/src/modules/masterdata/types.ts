export type Direction = 'IMPORT' | 'EXPORT';
export type ComplianceSeverity = 'INFO' | 'WARNING' | 'BLOCKER';
export type MemorySourceType = 'ECUS_QDTQ' | 'APPROVED_DRAFT' | 'MANUAL';

export interface TariffItem {
  hs8: string;
  descriptionVi: string;
  descriptionEn: string | null;
  unit: string | null;
  mfnRate: number | null;
  vatRate: number | null;
  ftaRates: Record<string, number>;
  versionYear: number;
  updatedAt?: string;
}

export interface RegimeCode {
  code: string;
  direction: Direction;
  nameVi: string;
  descriptionVi: string;
  isMvpEnabled: boolean;
}

export interface ComplianceRule {
  id: string;
  hsPrefix: string;
  ruleType: string;
  authority: string | null;
  legalBasis: string;
  titleVi: string;
  requirementVi: string;
  severity: ComplianceSeverity;
  keywords: string[];
  active: boolean;
}

export interface TenantMemoryEntry {
  id: string;
  tenantId: string;
  clientId: string | null;
  sourceType: MemorySourceType;
  declarationNo: string | null;
  direction: Direction | null;
  regimeCode: string | null;
  productDescription: string;
  normalizedText: string | null;
  hs8: string;
  originCountry: string | null;
  unit: string | null;
  unitPrice: number | null;
  currency: string | null;
  metadata: Record<string, unknown>;
  createdAt?: string;
}

export class WorkbookImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkbookImportError';
  }
}

export interface TariffImportResult {
  imported: number;
  skipped: number;
}

export interface EcusImportResult {
  imported: number;
  direction: Direction;
  declarationNo: string;
}
