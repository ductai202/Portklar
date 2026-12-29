import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortklarApiClient, ShipmentDetailResponse } from '../api/client';
import { ReviewWorkspacePage } from '../pages/ReviewWorkspacePage';

const MOCK_DETAIL: ShipmentDetailResponse = {
  shipment: {
    id: 'ship-001',
    tenantId: 'tenant-001',
    clientId: 'client-001',
    referenceNo: 'PK-2026-001',
    direction: 'IMPORT',
    regimeCode: 'A11',
    status: 'READY_FOR_REVIEW',
    incoterms: 'CIF',
    currency: 'USD',
    exchangeRate: 25450,
    headerData: {
      customsOffice: '02CI - Chi cục HQ Cửa khẩu Cảng Sài Gòn KV I',
      importerExporterName: 'Công ty TNHH Kỹ Thuật Minh Phát',
      taxCode: '0312345678',
      localCharges: [
        { chargeType: 'THC', amountVnd: 3200000, allocationMethod: 'VALUE', includedInCustomsValue: true },
        { chargeType: 'DO', amountVnd: 850000, allocationMethod: 'VALUE', includedInCustomsValue: true },
      ],
    },
    progressPct: 100,
    createdBy: 'user-001',
    approvedBy: null,
    approvedAt: null,
    createdAt: '2026-04-01T08:00:00Z',
    updatedAt: '2026-04-01T08:05:00Z',
  },
  documents: [
    {
      id: 'doc-1',
      tenantId: 'tenant-001',
      shipmentId: 'ship-001',
      fileName: 'Hóa đơn_Đèn LED.pdf',
      r2Key: 'tenants/t1/s1/d1.pdf',
      contentType: 'application/pdf',
      sizeBytes: 120000,
      docGroup: 'CORE',
      docType: 'COMMERCIAL_INVOICE',
      parsedData: null,
      createdAt: '2026-04-01T08:00:00Z',
    },
  ],
  lineItems: [
    {
      id: 'line-1',
      tenantId: 'tenant-001',
      shipmentId: 'ship-001',
      lineNo: 1,
      descriptionRaw: 'LED Floodlight 100W IP66 AC220V',
      standardDescriptionVi: 'Đèn pha LED công suất 100W, điện áp 220V, chuẩn IP66',
      originCountry: 'CN',
      quantity: 200,
      unit: 'PCE',
      unitPrice: 12.5,
      invoiceValue: 2500,
      currency: 'USD',
      allocatedChargeVnd: 4050000,
      hs8Proposed: '94054290',
      selectedHs8: '94054290',
      mfnRate: 10,
      vatRate: 8,
      ftaCode: 'ACFTA',
      classificationTier: 'TIER_2_RAG_LLM',
      confidence: 0.88,
      rationale: 'Đèn chiếu sáng dùng nguồn LED gắn cố định ngoài trời.',
      metadata: {
        candidates: [
          {
            hs8: '94054290',
            label: 'Đèn và bộ đèn điện khác chỉ dùng nguồn LED',
            confidence: 0.88,
            mfnRate: 10,
            vatRate: 8,
          },
          {
            hs8: '94054990',
            label: 'Đèn và bộ đèn điện loại khác',
            confidence: 0.62,
            mfnRate: 15,
            vatRate: 10,
          },
          {
            hs8: '85395290',
            label: 'Bóng đèn đi-ốt phát quang (LED)',
            confidence: 0.41,
            mfnRate: 0,
            vatRate: 8,
          },
        ],
      },
      createdAt: '2026-04-01T08:01:00Z',
      updatedAt: '2026-04-01T08:01:00Z',
    },
  ],
  warnings: [
    {
      id: 'warn-1',
      tenantId: 'tenant-001',
      shipmentId: 'ship-001',
      lineItemId: 'line-1',
      code: 'GROSS_WEIGHT_MISMATCH',
      severity: 'BLOCKER',
      messageVi: 'Lệch trọng lượng tổng giữa Packing List (520 kg) và B/L (545 kg).',
      legalBasis: 'Thông tư 38/2015/TT-BTC',
      resolved: false,
      createdAt: '2026-04-01T08:02:00Z',
    },
  ],
};

function createMockApi(): PortklarApiClient {
  return {
    getShipmentDetail: vi.fn().mockResolvedValue(MOCK_DETAIL),
    updateLineItem: vi.fn().mockImplementation(async (_sid, _lid, patch) => ({
      lineItem: {
        ...MOCK_DETAIL.lineItems[0],
        ...patch,
      },
    })),
    approveShipment: vi.fn().mockResolvedValue({
      shipmentId: 'ship-001',
      status: 'APPROVED',
      learnedCount: 1,
      alreadyApproved: false,
    }),
    exportEcusExcel: vi.fn().mockResolvedValue({
      blob: new Blob(['xlsx-data'], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      fileName: 'ecus-import-PK-2026-001.xlsx',
    }),
    exportPortklarXml: vi.fn().mockResolvedValue({
      blob: new Blob(['<PortklarDeclaration/>'], { type: 'application/xml' }),
      fileName: 'portklar-PK-2026-001.xml',
    }),
  } as unknown as PortklarApiClient;
}

describe('ReviewWorkspacePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', {
        writable: true,
        value: vi.fn(() => 'blob:mock-url'),
      });
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', {
        writable: true,
        value: vi.fn(),
      });
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }
  });

  it('renders discrepancy banner, switches Top-3 HS via PATCH, and triggers ECUS Excel + Portklar XML export', async () => {
    const user = userEvent.setup();
    const api = createMockApi();

    render(<ReviewWorkspacePage api={api} shipmentId="ship-001" />);

    // Discrepancy banner rendered
    expect(
      await screen.findByText(/Lệch trọng lượng tổng giữa Packing List/i),
    ).toBeInTheDocument();

    // Local charge breakdown rendered (in ledger strip and line table)
    expect(screen.getByText(/THC/i)).toBeInTheDocument();
    expect(screen.getAllByText(/4\.050\.000/).length).toBeGreaterThanOrEqual(1);

    // Switch Top-3 HS candidate via PATCH
    const altCandidateBtn = await screen.findByRole('button', { name: /94054990/i });
    await user.click(altCandidateBtn);

    await waitFor(() => {
      expect(api.updateLineItem).toHaveBeenCalledWith('ship-001', 'line-1', {
        selectedHs8: '94054990',
      });
    });

    // Trigger ECUS Excel export
    const excelBtn = screen.getByRole('button', { name: /Xuất Excel ECUS/i });
    await user.click(excelBtn);
    await waitFor(() => {
      expect(api.exportEcusExcel).toHaveBeenCalledWith('ship-001');
    });

    // Trigger Portklar XML export
    const xmlBtn = screen.getByRole('button', { name: /Xuất XML Portklar/i });
    await user.click(xmlBtn);
    await waitFor(() => {
      expect(api.exportPortklarXml).toHaveBeenCalledWith('ship-001');
    });
  });
});
