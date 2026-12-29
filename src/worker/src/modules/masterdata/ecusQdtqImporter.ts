import ExcelJS from 'exceljs';
import type { QueryExecutor } from '../../db/client';
import { cellToNumber, cellToString, normalizeHeader, normalizeHs8 } from './tariffImporter';
import { WorkbookImportError, type Direction, type EcusImportResult } from './types';

const BATCH_SIZE = 250;

const KNOWN_HEADER_LABELS = new Set([
  'so to khai',
  'sotk',
  'so tk',
  'declaration no',
  'ma loai hinh',
  'ma lh',
  'malh',
  'regime code',
  'ngay dang ky',
  'ngay dk',
  'ma hai quan',
  'ma don vi',
  'ten don vi',
  'nguoi xuat khau',
  'nguoi nhap khau',
]);

function isKnownHeaderLabel(text: string): boolean {
  const normalized = normalizeHeader(text);
  return normalized.length > 0 && KNOWN_HEADER_LABELS.has(normalized);
}

function normalizeForSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function findWorksheetIgnoreCase(
  workbook: ExcelJS.Workbook,
  targetName: string,
): ExcelJS.Worksheet | undefined {
  const upper = targetName.toUpperCase();
  return workbook.worksheets.find((ws) => ws.name.trim().toUpperCase() === upper);
}

function extractHeaderMetadata(sheet: ExcelJS.Worksheet): {
  declarationNo: string;
  regimeCode: string | null;
} {
  let declarationNo = '';
  let regimeCode: string | null = null;

  // Support both tabular format (header row + data row) and key-value label pairs
  const maxRows = Math.min(sheet.rowCount, 20);
  for (let rowIdx = 1; rowIdx <= maxRows; rowIdx++) {
    const row = sheet.getRow(rowIdx);
    row.eachCell((cell, colNumber) => {
      const label = normalizeHeader(cellToString(cell.value));
      if (!label) return;

      if (
        !declarationNo &&
        (label === 'so to khai' || label === 'sotk' || label === 'so tk' || label === 'declaration no')
      ) {
        const rightVal = cellToString(row.getCell(colNumber + 1).value);
        const belowVal = cellToString(sheet.getRow(rowIdx + 1).getCell(colNumber).value);
        if (rightVal && !isKnownHeaderLabel(rightVal)) {
          declarationNo = rightVal;
        } else if (belowVal && !isKnownHeaderLabel(belowVal)) {
          declarationNo = belowVal;
        }
      }

      if (
        !regimeCode &&
        (label === 'ma loai hinh' || label === 'ma lh' || label === 'malh' || label === 'regime code')
      ) {
        const rightVal = cellToString(row.getCell(colNumber + 1).value);
        const belowVal = cellToString(sheet.getRow(rowIdx + 1).getCell(colNumber).value);
        if (rightVal && !isKnownHeaderLabel(rightVal)) {
          regimeCode = rightVal;
        } else if (belowVal && !isKnownHeaderLabel(belowVal)) {
          regimeCode = belowVal;
        }
      }
    });
  }

  return {
    declarationNo: declarationNo || 'UNKNOWN',
    regimeCode,
  };
}

interface HangColumnMap {
  headerRowNumber: number;
  hs8: number;
  description: number;
  origin?: number;
  unit?: number;
  unitPrice?: number;
  currency?: number;
  declarationNo?: number;
  regimeCode?: number;
}

function detectHangColumns(sheet: ExcelJS.Worksheet): HangColumnMap | null {
  const maxScan = Math.min(sheet.rowCount, 15);
  for (let rowIdx = 1; rowIdx <= maxScan; rowIdx++) {
    const row = sheet.getRow(rowIdx);
    let hs8Col: number | undefined;
    let descCol: number | undefined;
    let originCol: number | undefined;
    let unitCol: number | undefined;
    let unitPriceCol: number | undefined;
    let currencyCol: number | undefined;
    let declCol: number | undefined;
    let regimeCol: number | undefined;

    row.eachCell((cell, colNumber) => {
      const h = normalizeHeader(cellToString(cell.value));
      if (!h) return;

      if (
        !hs8Col &&
        (h === 'ma hs' || h === 'hs' || h === 'hs8' || h === 'ma so hang hoa' || h === 'mahs')
      ) {
        hs8Col = colNumber;
      } else if (
        !descCol &&
        (h === 'ten hang' ||
          h === 'mo ta hang hoa' ||
          h === 'mo ta' ||
          h === 'description' ||
          h === 'ten hang hoa')
      ) {
        descCol = colNumber;
      } else if (
        !originCol &&
        (h === 'xuat xu' || h === 'nuoc xx' || h === 'ma nuoc xx' || h === 'origin')
      ) {
        originCol = colNumber;
      } else if (!unitCol && (h === 'dvt' || h === 'ma dvt' || h === 'don vi tinh' || h === 'unit')) {
        unitCol = colNumber;
      } else if (
        !unitPriceCol &&
        (h === 'don gia' || h === 'dgia' || h === 'don gia hoa don' || h === 'unit price')
      ) {
        unitPriceCol = colNumber;
      } else if (!currencyCol && (h === 'ma tien te' || h === 'ma nt' || h === 'nguyen te' || h === 'currency')) {
        currencyCol = colNumber;
      } else if (!declCol && (h === 'so to khai' || h === 'sotk' || h === 'so tk')) {
        declCol = colNumber;
      } else if (!regimeCol && (h === 'ma loai hinh' || h === 'ma lh' || h === 'malh')) {
        regimeCol = colNumber;
      }
    });

    if (hs8Col && descCol) {
      return {
        headerRowNumber: rowIdx,
        hs8: hs8Col,
        description: descCol,
        origin: originCol,
        unit: unitCol,
        unitPrice: unitPriceCol,
        currency: currencyCol,
        declarationNo: declCol,
        regimeCode: regimeCol,
      };
    }
  }
  return null;
}

interface ParsedMemoryRow {
  id: string;
  declarationNo: string;
  regimeCode: string;
  description: string;
  normalizedText: string;
  hs8: string;
  originCountry: string | null;
  unit: string | null;
  unitPrice: number | null;
  currency: string | null;
  metadataJson: string;
}

/**
 * Parses ECUS QDTQ cleared declarations (TKN+HANG for IMPORT or TKX+HANG for EXPORT)
 * and inserts rows into tenant_memory.entries strictly scoped to tenantId.
 */
export async function importEcusQdtqExcel(
  db: QueryExecutor,
  buffer: ArrayBuffer,
  tenantId: string,
  clientId?: string,
): Promise<EcusImportResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new WorkbookImportError('Invalid or corrupted Excel ECUS workbook');
  }

  const tknSheet = findWorksheetIgnoreCase(workbook, 'TKN');
  const tkxSheet = findWorksheetIgnoreCase(workbook, 'TKX');
  const hangSheet = findWorksheetIgnoreCase(workbook, 'HANG');

  if (!tknSheet && !tkxSheet) {
    throw new WorkbookImportError('Invalid ECUS QDTQ workbook: missing TKN or TKX sheet');
  }
  if (!hangSheet) {
    throw new WorkbookImportError('Invalid ECUS QDTQ workbook: missing HANG sheet');
  }

  const direction: Direction = tknSheet ? 'IMPORT' : 'EXPORT';
  const headerSheet = (tknSheet ?? tkxSheet)!;
  const headerMeta = extractHeaderMetadata(headerSheet);
  const defaultRegime = direction === 'IMPORT' ? 'A11' : 'B11';

  const cols = detectHangColumns(hangSheet);
  if (!cols) {
    throw new WorkbookImportError(
      'Invalid ECUS HANG sheet: missing HS and product description columns',
    );
  }

  const parsedRows: ParsedMemoryRow[] = [];

  for (let rowIdx = cols.headerRowNumber + 1; rowIdx <= hangSheet.rowCount; rowIdx++) {
    const row = hangSheet.getRow(rowIdx);
    const rawHs = cellToString(row.getCell(cols.hs8).value);
    const description = cellToString(row.getCell(cols.description).value);

    if (!rawHs && !description) {
      continue;
    }

    const hs8 = normalizeHs8(rawHs);
    if (!hs8 || !description) {
      continue;
    }

    const originCountry = cols.origin
      ? cellToString(row.getCell(cols.origin).value) || null
      : null;
    const unit = cols.unit ? cellToString(row.getCell(cols.unit).value) || null : null;
    const unitPrice = cols.unitPrice ? cellToNumber(row.getCell(cols.unitPrice).value) : null;
    const currency = cols.currency
      ? cellToString(row.getCell(cols.currency).value) || null
      : null;
    const rowDeclNo = cols.declarationNo
      ? cellToString(row.getCell(cols.declarationNo).value)
      : '';
    const rowRegime = cols.regimeCode
      ? cellToString(row.getCell(cols.regimeCode).value)
      : '';

    parsedRows.push({
      id: crypto.randomUUID(),
      declarationNo: rowDeclNo || headerMeta.declarationNo,
      regimeCode: rowRegime || headerMeta.regimeCode || defaultRegime,
      description,
      normalizedText: normalizeForSearch(description),
      hs8,
      originCountry,
      unit,
      unitPrice,
      currency,
      metadataJson: JSON.stringify({ sourceSheet: headerSheet.name }),
    });
  }

  for (let offset = 0; offset < parsedRows.length; offset += BATCH_SIZE) {
    const chunk = parsedRows.slice(offset, offset + BATCH_SIZE);
    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (let i = 0; i < chunk.length; i++) {
      const item = chunk[i];
      const base = i * 14;
      valueTuples.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, 'ECUS_QDTQ', $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}::jsonb)`,
      );
      params.push(
        item.id,
        tenantId,
        clientId ?? null,
        item.declarationNo,
        direction,
        item.regimeCode,
        item.description,
        item.normalizedText,
        item.hs8,
        item.originCountry,
        item.unit,
        item.unitPrice,
        item.currency,
        item.metadataJson,
      );
    }

    await db.query(
      `INSERT INTO tenant_memory.entries (
         id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
         product_description, normalized_text, hs8, origin_country, unit, unit_price, currency, metadata
       ) VALUES ${valueTuples.join(', ')}`,
      params,
    );
  }

  return {
    imported: parsedRows.length,
    direction,
    declarationNo: headerMeta.declarationNo,
  };
}
