export type Direction = 'IMPORT' | 'EXPORT';
export type RegimeCode = 'A11' | 'A12' | 'B11';
export type ShipmentStatus =
  | 'DRAFT'
  | 'UPLOADED'
  | 'PROCESSING'
  | 'READY_FOR_REVIEW'
  | 'APPROVED'
  | 'EXPORTED';
export type WarningSeverity = 'INFO' | 'WARNING' | 'BLOCKER';

export interface AuthUser {
  id: string;
  tenantId: string;
  email: string;
  fullName: string | null;
  role: string;
}

export interface AuthResponse {
  token: string;
  tenantId: string;
  userId: string;
  user: AuthUser;
}

export interface ClientItem {
  id: string;
  tenantId: string;
  name: string;
  taxCode: string;
  address: string | null;
  contactEmail: string | null;
  createdAt: string;
}

export interface LocalChargeItem {
  description?: string;
  chargeType?: string;
  invoiceNo?: string;
  amountVnd: number;
  vatVnd?: number;
  allocationMethod?: string;
  includedInCustomsValue?: boolean;
}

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
  headerData: Record<string, unknown> & {
    customsOffice?: string | null;
    importerExporterName?: string | null;
    taxCode?: string | null;
    localCharges?: LocalChargeItem[];
  };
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
  docGroup: string;
  docType: string;
  parsedData: Record<string, unknown> | null;
  createdAt: string;
}

export interface HsCandidate {
  hs8: string;
  label?: string;
  descriptionVi?: string;
  reason?: string;
  confidence?: number;
  mfnRate?: number | null;
  vatRate?: number | null;
  source?: string;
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
  metadata: Record<string, unknown> & {
    top3Hs?: HsCandidate[];
    candidates?: HsCandidate[];
    top3?: HsCandidate[];
  };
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

export interface ShipmentDetailResponse {
  shipment: Shipment;
  documents: ShipmentDocument[];
  lineItems: ShipmentLineItem[];
  warnings: ShipmentWarning[];
}

export interface ShipmentStatusResponse {
  id: string;
  status: ShipmentStatus;
  stage: string;
  percent: number;
  message: string;
}

export interface LineItemPatch {
  standardDescriptionVi?: string;
  selectedHs8?: string;
  originCountry?: string | null;
  quantity?: number;
  unitPrice?: number;
}

export interface ApproveResponse {
  shipmentId: string;
  status: 'APPROVED';
  learnedCount: number;
  alreadyApproved: boolean;
}

export interface ImportXmlResponse {
  shipmentId: string;
  status: string;
  lineCount: number;
  warningCount: number;
}

export interface TariffItem {
  hs8: string;
  descriptionVi: string;
  descriptionEn: string | null;
  unit: string | null;
  mfnRate: number | null;
  vatRate: number | null;
  ftaRates: Record<string, number>;
  versionYear: number;
  updatedAt: string;
}

export interface ComplianceRule {
  id: string;
  hsPrefix: string;
  ruleType: string;
  authority: string | null;
  legalBasis: string;
  titleVi: string;
  requirementVi: string;
  severity: WarningSeverity;
  keywords: string[];
  active: boolean;
}

export interface TariffLookupResponse {
  item: TariffItem;
  complianceRules: ComplianceRule[];
}

export interface MemoryEntry {
  id: string;
  tenantId: string;
  clientId: string | null;
  sourceType: string;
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
  createdAt: string;
}

export interface EcusImportResponse {
  imported: number;
  direction: Direction;
  declarationNo: string;
}

export interface DownloadedFile {
  blob: Blob;
  fileName: string;
}

export class ApiError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function parseFileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="?([^";]+)"?/i);
  return match?.[1] ?? fallback;
}

export class PortklarApiClient {
  private readonly baseUrl: string;
  private token: string | null;

  constructor(baseUrl = import.meta.env.VITE_API_BASE_URL ?? '', token: string | null = null) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  public setToken(token: string | null): void {
    this.token = token;
  }

  public getToken(): string | null {
    return this.token;
  }

  private buildHeaders(extra?: HeadersInit): Headers {
    const headers = new Headers(extra);
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    return headers;
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: this.buildHeaders(init?.headers),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(res.status, payload?.error ?? `HTTP ${res.status}`);
    }

    return (await res.json()) as T;
  }

  public login(email: string, password: string): Promise<AuthResponse> {
    return this.requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  }

  public register(payload: {
    tenantName: string;
    taxCode?: string;
    email: string;
    password: string;
    fullName?: string;
  }): Promise<AuthResponse> {
    return this.requestJson<AuthResponse>('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  public listClients(): Promise<{ clients: ClientItem[] }> {
    return this.requestJson<{ clients: ClientItem[] }>('/api/clients');
  }

  public createClient(payload: {
    name: string;
    taxCode: string;
    address?: string;
    contactEmail?: string;
  }): Promise<{ client: ClientItem }> {
    return this.requestJson<{ client: ClientItem }>('/api/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  public listShipments(): Promise<{ items: Shipment[] }> {
    return this.requestJson<{ items: Shipment[] }>('/api/shipments');
  }

  public createShipment(payload: {
    clientId: string;
    referenceNo: string;
    direction: Direction;
    regimeCode?: RegimeCode;
    incoterms?: string;
    currency?: string;
  }): Promise<Shipment> {
    return this.requestJson<Shipment>('/api/shipments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  public getShipmentDetail(shipmentId: string): Promise<ShipmentDetailResponse> {
    return this.requestJson<ShipmentDetailResponse>(
      `/api/shipments/${encodeURIComponent(shipmentId)}`,
    );
  }

  public getShipmentStatus(shipmentId: string): Promise<ShipmentStatusResponse> {
    return this.requestJson<ShipmentStatusResponse>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/status`,
    );
  }

  public uploadDocuments(
    shipmentId: string,
    files: Array<{ name: string; bytes: Uint8Array; contentType?: string }>,
  ): Promise<{ documents: ShipmentDocument[] }> {
    const formData = new FormData();
    for (const file of files) {
      const copy = new Uint8Array(file.bytes);
      const blob = new Blob([copy], {
        type: file.contentType || 'application/octet-stream',
      });
      formData.append('files', blob, file.name);
    }
    return this.requestJson<{ documents: ShipmentDocument[] }>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/documents`,
      {
        method: 'POST',
        body: formData,
      },
    );
  }

  public analyzeShipment(shipmentId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/analyze`,
      { method: 'POST' },
    );
  }

  public updateLineItem(
    shipmentId: string,
    lineId: string,
    patch: LineItemPatch,
  ): Promise<{ lineItem: ShipmentLineItem }> {
    return this.requestJson<{ lineItem: ShipmentLineItem }>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/lines/${encodeURIComponent(lineId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    );
  }

  public approveShipment(shipmentId: string): Promise<ApproveResponse> {
    return this.requestJson<ApproveResponse>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/approve`,
      { method: 'POST' },
    );
  }

  public async exportEcusExcel(shipmentId: string): Promise<DownloadedFile> {
    const res = await fetch(
      `${this.baseUrl}/api/shipments/${encodeURIComponent(shipmentId)}/export/ecus-excel`,
      { headers: this.buildHeaders() },
    );
    if (!res.ok) {
      throw new ApiError(res.status, 'Chưa thể xuất file Excel ECUS. Vui lòng thử lại sau.');
    }
    const blob = await res.blob();
    const fileName = parseFileNameFromDisposition(
      res.headers.get('Content-Disposition'),
      `ecus-${shipmentId}.xlsx`,
    );
    return { blob, fileName };
  }

  public async exportPortklarXml(shipmentId: string): Promise<DownloadedFile> {
    const res = await fetch(
      `${this.baseUrl}/api/shipments/${encodeURIComponent(shipmentId)}/export/portklar-xml`,
      { headers: this.buildHeaders() },
    );
    if (!res.ok) {
      throw new ApiError(res.status, 'Chưa thể tải file Portklar (.xml). Vui lòng thử lại sau.');
    }
    const blob = await res.blob();
    const fileName = parseFileNameFromDisposition(
      res.headers.get('Content-Disposition'),
      `portklar-${shipmentId}.xml`,
    );
    return { blob, fileName };
  }

  public importPortklarXml(clientId: string, xml: string): Promise<ImportXmlResponse> {
    return this.requestJson<ImportXmlResponse>('/api/shipments/import/portklar-xml', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, xml }),
    });
  }

  public lookupTariff(hs8: string): Promise<TariffLookupResponse> {
    return this.requestJson<TariffLookupResponse>(
      `/api/masterdata/tariff/${encodeURIComponent(hs8.trim())}`,
    );
  }

  public listMemory(query?: string): Promise<{ items: MemoryEntry[] }> {
    const suffix = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    return this.requestJson<{ items: MemoryEntry[] }>(`/api/masterdata/memory${suffix}`);
  }

  public importEcusMemory(file: File, clientId?: string): Promise<EcusImportResponse> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    if (clientId) {
      formData.append('clientId', clientId);
    }
    return this.requestJson<EcusImportResponse>('/api/masterdata/memory/import-ecus', {
      method: 'POST',
      body: formData,
    });
  }

  public getAdminMe(): Promise<{ isSuperAdmin: boolean; email: string }> {
    return this.requestJson<{ isSuperAdmin: boolean; email: string }>('/api/admin/me');
  }

  public getAdminOverview(): Promise<AdminOverview> {
    return this.requestJson<AdminOverview>('/api/admin/overview');
  }

  public getAdminTenants(): Promise<{ tenants: AdminTenantRow[] }> {
    return this.requestJson<{ tenants: AdminTenantRow[] }>('/api/admin/tenants');
  }

  public getAdminShipments(): Promise<{ shipments: AdminShipmentRow[] }> {
    return this.requestJson<{ shipments: AdminShipmentRow[] }>('/api/admin/shipments');
  }

  public getAdminRules(): Promise<{ rules: AdminRuleRow[] }> {
    return this.requestJson<{ rules: AdminRuleRow[] }>('/api/admin/rules');
  }

  public toggleAdminRule(id: string, active: boolean): Promise<{ rule: { id: string; active: boolean } }> {
    return this.requestJson<{ rule: { id: string; active: boolean } }>(
      `/api/admin/rules/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      },
    );
  }

  public getAdminAiProviders(): Promise<AdminAiProvidersState> {
    return this.requestJson<AdminAiProvidersState>('/api/admin/ai-providers');
  }

  public switchAdminAiProvider(
    provider: 'openai' | 'anthropic' | 'gemini',
  ): Promise<{ activeProvider: string; source: 'db' | 'env' }> {
    return this.requestJson<{ activeProvider: string; source: 'db' | 'env' }>(
      '/api/admin/ai-provider',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      },
    );
  }

  public checkAdminAiProviders(): Promise<{ results: AdminProviderCheckResult[] }> {
    return this.requestJson<{ results: AdminProviderCheckResult[] }>(
      '/api/admin/ai-providers/check',
      { method: 'POST' },
    );
  }
}

export interface AdminAiProvidersState {
  activeProvider: 'openai' | 'anthropic' | 'gemini' | string;
  source: 'db' | 'env';
  configured: {
    openai: boolean;
    anthropic: boolean;
    gemini: boolean;
  };
}

export interface AdminProviderCheckResult {
  provider: 'openai' | 'anthropic' | 'gemini';
  configured: boolean;
  status: 'ok' | 'limit_reached' | 'error' | 'not_configured';
  httpStatus?: number;
  latencyMs?: number;
  message: string;
}

export interface AdminOverview {
  tenants: number;
  users: number;
  clients: number;
  shipments: number;
  shipmentsByStatus: Record<string, number>;
  lineItems: number;
  warnings: number;
  memoryEntries: number;
  tariffs: number;
  rules: number;
}

export interface AdminTenantRow {
  id: string;
  name: string;
  taxCode: string | null;
  createdAt: string;
  userCount: number;
  clientCount: number;
  shipmentCount: number;
}

export interface AdminShipmentRow {
  id: string;
  referenceNo: string;
  direction: string;
  regimeCode: string | null;
  status: string;
  currency: string;
  createdAt: string;
  tenantName: string;
  clientName: string;
  lineCount: number;
  warningCount: number;
}

export interface AdminRuleRow {
  id: string;
  hsPrefix: string;
  ruleType: string;
  authority: string | null;
  legalBasis: string;
  titleVi: string;
  severity: string;
  active: boolean;
}

export function triggerBrowserDownload(file: DownloadedFile): void {
  const url = URL.createObjectURL(file.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
