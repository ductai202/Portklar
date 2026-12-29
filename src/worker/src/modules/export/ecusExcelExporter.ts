import ExcelJS from 'exceljs';
import type { Direction, RegimeCode, ShipmentStatus, WarningSeverity } from '../shipments/types';

/**
 * Exact 25-column ECUS5VNACCS Import headers (A..Y).
 * Column Q (index 16) intentionally preserves ECUS's literal header "Mã biếu thuế TTĐB".
 */
export const ECUS_IMPORT_HEADERS = [
  'STT',
  'Mã hàng',
  'Tên hàng (mô tả chi tiết)',
  'Mã HS',
  'Xuất xứ',
  'Lượng',
  'Đơn vị tính',
  'Lượng 2',
  'Đơn vị tính 2',
  'Đơn giá hóa đơn',
  'Trị giá hóa đơn',
  'Đơn giá tính thuế',
  'Trị giá tính thuế',
  'Mã biểu thuế NK',
  'TS NK(%)',
  'Tiền thuế NK',
  'Mã biếu thuế TTĐB',
  'Thuế suất TTĐB(%)',
  'Tiền thuế TTĐB',
  'Mã biểu thuế môi trường',
  'Thuế suất môi trường',
  'Tiền thuế môi trường',
  'Mã biểu thuế VAT',
  'Thuế suất VAT(%)',
  'Tiền thuế VAT',
] as const;

/**
 * Exact 15-column ECUS5VNACCS Export headers (A..O).
 */
export const ECUS_EXPORT_HEADERS = [
  'STT',
  'Mã hàng',
  'Tên hàng (mô tả chi tiết)',
  'Mã HS',
  'Xuất xứ',
  'Lượng',
  'Đơn vị tính',
  'Lượng 2',
  'Đơn vị tính 2',
  'Đơn giá hóa đơn',
  'Trị giá hóa đơn',
  'Trị giá tính thuế',
  'TS XK(%)',
  'Tiền thuế XK',
  'Đơn giá tính thuế',
] as const;

export interface ExportShipmentHeader {
  id?: string;
  referenceNo: string;
  direction: Direction;
  regimeCode: RegimeCode;
  status?: ShipmentStatus;
  incoterms?: string | null;
  currency: string;
  exchangeRate?: number | null;
  customsOffice?: string | null;
  importerExporterName?: string | null;
  taxCode?: string | null;
}

export interface ExportLocalCharge {
  invoiceSeries?: string | null;
  invoiceNo?: string | null;
  description: string;
  amountVnd: number;
  currency?: string | null;
  includedInCustomsValue?: boolean;
}

export interface ExportLineItem {
  lineNo: number;
  itemCode?: string | null;
  descriptionRaw: string;
  standardDescriptionVi?: string | null;
  hs8Proposed?: string | null;
  selectedHs8?: string | null;
  originCountry?: string | null;
  quantity: number;
  unit?: string | null;
  quantity2?: number | null;
  unit2?: string | null;
  unitPrice: number;
  invoiceValue: number;
  currency?: string | null;
  taxableUnitPrice?: number | null;
  taxableValue?: number | null;
  allocatedChargeVnd?: number | null;
  importTariffCode?: string | null;
  mfnRate?: number | null;
  importDutyAmount?: number | null;
  exciseTariffCode?: string | null;
  exciseRate?: number | null;
  exciseAmount?: number | null;
  envTariffCode?: string | null;
  envRate?: number | null;
  envAmount?: number | null;
  vatTariffCode?: string | null;
  vatRate?: number | null;
  vatAmount?: number | null;
  exportRate?: number | null;
  exportDutyAmount?: number | null;
}

export interface ExportWarning {
  code: string;
  severity: WarningSeverity;
  messageVi: string;
  legalBasis?: string | null;
  lineNo?: number | null;
  resolved?: boolean;
}

export interface FullShipmentExport {
  header: ExportShipmentHeader;
  localCharges: ExportLocalCharge[];
  lines: ExportLineItem[];
  warnings: ExportWarning[];
}

function resolveDescription(line: ExportLineItem): string {
  return (line.standardDescriptionVi ?? '').trim() || line.descriptionRaw;
}

function resolveHs8(line: ExportLineItem): string {
  return (line.selectedHs8 ?? line.hs8Proposed ?? '').trim();
}

/**
 * Generates a single-sheet ECUS5VNACCS Import workbook (25 columns A..Y).
 * Never splits shipments exceeding 50 lines into multiple sheets.
 */
export async function exportEcusImportXlsx(shipment: FullShipmentExport): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Portklar';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('ECUS_Import');
  sheet.addRow([...ECUS_IMPORT_HEADERS]);

  const sortedLines = [...shipment.lines].sort((a, b) => a.lineNo - b.lineNo);
  for (const line of sortedLines) {
    sheet.addRow([
      line.lineNo,
      line.itemCode ?? '',
      resolveDescription(line),
      resolveHs8(line),
      line.originCountry ?? '',
      line.quantity,
      line.unit ?? '',
      line.quantity2 ?? '',
      line.unit2 ?? '',
      line.unitPrice,
      line.invoiceValue,
      line.taxableUnitPrice ?? line.unitPrice,
      line.taxableValue ?? line.invoiceValue,
      line.importTariffCode ?? '',
      line.mfnRate ?? 0,
      line.importDutyAmount ?? 0,
      line.exciseTariffCode ?? '',
      line.exciseRate ?? 0,
      line.exciseAmount ?? 0,
      line.envTariffCode ?? '',
      line.envRate ?? 0,
      line.envAmount ?? 0,
      line.vatTariffCode ?? '',
      line.vatRate ?? 0,
      line.vatAmount ?? 0,
    ]);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

/**
 * Generates a single-sheet ECUS5VNACCS Export workbook (15 columns A..O).
 * Never splits shipments exceeding 50 lines into multiple sheets.
 */
export async function exportEcusExportXlsx(shipment: FullShipmentExport): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Portklar';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('ECUS_Export');
  sheet.addRow([...ECUS_EXPORT_HEADERS]);

  const sortedLines = [...shipment.lines].sort((a, b) => a.lineNo - b.lineNo);
  for (const line of sortedLines) {
    sheet.addRow([
      line.lineNo,
      line.itemCode ?? '',
      resolveDescription(line),
      resolveHs8(line),
      line.originCountry ?? '',
      line.quantity,
      line.unit ?? '',
      line.quantity2 ?? '',
      line.unit2 ?? '',
      line.unitPrice,
      line.invoiceValue,
      line.taxableValue ?? line.invoiceValue,
      line.exportRate ?? line.mfnRate ?? 0,
      line.exportDutyAmount ?? 0,
      line.taxableUnitPrice ?? line.unitPrice,
    ]);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
