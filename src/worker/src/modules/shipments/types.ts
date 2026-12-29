export type Direction = 'IMPORT' | 'EXPORT';

export type RegimeCode = 'A11' | 'A12' | 'B11';

export type ShipmentStatus =
  | 'DRAFT'
  | 'UPLOADED'
  | 'PROCESSING'
  | 'READY_FOR_REVIEW'
  | 'APPROVED'
  | 'EXPORTED';

export type DocGroup = 'CARGO_DOC' | 'LOCAL_CHARGE_VAT' | 'POST_CLEARANCE_NOISE';

export type DocType =
  | 'VatInvoice1C'
  | 'PostClearance'
  | 'Invoice'
  | 'PackingList'
  | 'BillOfLading'
  | 'CO'
  | 'ArrivalNotice'
  | 'Other';

export type WarningSeverity = 'INFO' | 'WARNING' | 'BLOCKER';

export interface Shipment {
  id: string;
  tenantId: string;
  clientId: string;
  referenceNo: string;
  direction: Direction;
  regimeCode: RegimeCode;
  status: ShipmentStatus;
  incoterms: string | null;
  currency: string;
  exchangeRate: number | null;
  headerData: Record<string, unknown>;
  progressPct: number;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentDocument {
  id: string;
  tenantId: string;
  shipmentId: string;
  fileName: string;
  r2Key: string;
  contentType: string;
  sizeBytes: number;
  docGroup: DocGroup;
  docType: DocType;
  parsedData: Record<string, unknown> | null;
  createdAt: string;
}

export interface ShipmentLineItem {
  id: string;
  tenantId: string;
  shipmentId: string;
  lineNo: number;
  descriptionRaw: string;
  standardDescriptionVi: string | null;
  originCountry: string | null;
  quantity: number;
  unit: string | null;
  unitPrice: number;
  invoiceValue: number;
  currency: string;
  allocatedChargeVnd: number;
  hs8Proposed: string | null;
  selectedHs8: string | null;
  mfnRate: number | null;
  vatRate: number | null;
  ftaCode: string | null;
  classificationTier: string | null;
  confidence: number | null;
  rationale: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentWarning {
  id: string;
  tenantId: string;
  shipmentId: string;
  lineItemId: string | null;
  code: string;
  severity: WarningSeverity;
  messageVi: string;
  legalBasis: string | null;
  resolved: boolean;
  createdAt: string;
}

export interface ShipmentStatusResponse {
  id: string;
  status: ShipmentStatus;
  stage: string;
  percent: number;
  message: string;
}
