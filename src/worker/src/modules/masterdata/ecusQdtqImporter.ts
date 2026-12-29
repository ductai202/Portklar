import ExcelJS from 'exceljs';
import type { QueryExecutor } from '../../db/client';
import { cellToNumber, cellToString, normalizeHeader, normalizeHs8 } from './tariffImporter';
import type { Direction, EcusImportResult } from './types';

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
        const belowVal = cellToString(sheet.getRow(rowIdx + 1).getCell(colNumber).value);
        const rightVal = cellToString(row.getCell(colNumber + 1).value);
        declarationNo = belowVal || rightVal;
      }

      if (
        !regimeCode &&
        (label === 'ma loai hinh' || label === 'ma lh' || label === 'malh' || label === 'regime code')
      ) {
        const belowVal = cellToString(sheet.getRow(rowIdx + 1).getCell(colNumber).value);
        const rightVal = cellToString(row.getCell(colNumber + 1).value);
        regimeCode = (belowVal || rightVal) || null;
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
  await workbook.xlsx.load(buffer);

  const tknSheet = findWorksheetIgnoreCase(workbook, 'TKN');
  const tkxSheet = findWorksheetIgnoreCase(workbook, 'TKX');
  const hangSheet = findWorksheetIgnoreCase(workbook, 'HANG');

  if (!tknSheet && !tkxSheet) {
    throw new Error('Invalid ECUS QDTQ workbook: missing TKN or TKX sheet');
  }
  if (!hangSheet) {
    throw new Error('Invalid ECUS QDTQ workbook: missing HANG sheet');
  }

  const direction: Direction = tknSheet ? 'IMPORT' : 'EXPORT';
  const headerSheet = (tknSheet ?? tkxSheet)!;
  const headerMeta = extractHeaderMetadata(headerSheet);
  const defaultRegime = direction === 'IMPORT' ? 'A11' : 'B11';

  const cols = detectHangColumns(hangSheet);
  if (!cols) {
    throw new Error('Invalid ECUS HANG sheet: missing HS and product description columns');
  }

  let imported = 0;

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

    const declarationNo = rowDeclNo || headerMeta.declarationNo;
    const regimeCode = rowRegime || headerMeta.regimeCode || defaultRegime;

    await db.query(
      `INSERT INTO tenant_memory.entries (
         id, tenant_id, client_id, source_type, declaration_no, direction, regime_code,
         product_description, normalized_text, hs8, origin_country, unit, unit_price, currency, metadata
       ) VALUES ($1, $2, $3, 'ECUS_QDTQ', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)`,
      [
        crypto.randomUUID(),
        tenantId,
        clientId ?? null,
        declarationNo,
        direction,
        regimeCode,
        description,
        normalizeForSearch(description),
        hs8,
        originCountry,
        unit,
        unitPrice,
        currency,
        JSON.stringify({ sourceSheet: headerSheet.name }),
      ],
    );
    imported++;
  }

  return {
    imported,
    direction,
    declarationNo: headerMeta.declarationNo,
  };
}
