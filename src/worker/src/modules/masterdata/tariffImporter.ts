import ExcelJS from 'exceljs';
import type { QueryExecutor } from '../../db/client';
import { WorkbookImportError, type TariffImportResult } from './types';

const BATCH_SIZE = 250;

const FTA_COLUMNS = [
  'ACFTA',
  'ATIGA',
  'VKFTA',
  'EVFTA',
  'CPTPP',
  'AKFTA',
  'AJCEP',
  'VJEPA',
  'AANZFTA',
  'AIFTA',
  'UKVFTA',
  'RCEP',
] as const;

/**
 * Strips dots, spaces, and dashes and validates canonical 8-digit HS code.
 */
export function normalizeHs8(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw.replace(/[\s.\-]/g, '').trim();
  return /^\d{8}$/.test(cleaned) ? cleaned : null;
}

export function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('').trim();
    }
    if ('result' in value && value.result !== undefined) {
      return cellToString(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
  }
  return '';
}

export function cellToNumber(value: ExcelJS.CellValue): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const str = cellToString(value).replace(/,/g, '');
  if (!str) {
    return null;
  }
  const parsed = Number(str);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseRate(value: ExcelJS.CellValue): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    const decimal = value > 1 ? value / 100 : value;
    return Math.round(decimal * 10000) / 10000;
  }
  const raw = cellToString(value);
  if (!raw) {
    return null;
  }
  const hasPercent = raw.includes('%');
  const numeric = Number(raw.replace(/%/g, '').replace(/,/g, '.').trim());
  if (!Number.isFinite(numeric)) {
    return null;
  }
  const decimal = hasPercent || numeric > 1 ? numeric / 100 : numeric;
  return Math.round(decimal * 10000) / 10000;
}

interface TariffColumnMap {
  headerRowNumber: number;
  hs8: number;
  descriptionVi: number;
  descriptionEn?: number;
  unit?: number;
  mfnRate?: number;
  vatRate?: number;
  ftaCols: Array<{ code: string; col: number }>;
}

export function normalizeHeader(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectTariffColumns(worksheet: ExcelJS.Worksheet): TariffColumnMap | null {
  const maxScan = Math.min(worksheet.rowCount, 15);
  for (let rowIdx = 1; rowIdx <= maxScan; rowIdx++) {
    const row = worksheet.getRow(rowIdx);
    let hs8Col: number | undefined;
    let descViCol: number | undefined;
    let descEnCol: number | undefined;
    let unitCol: number | undefined;
    let mfnCol: number | undefined;
    let vatCol: number | undefined;
    const ftaCols: Array<{ code: string; col: number }> = [];

    row.eachCell((cell, colNumber) => {
      const h = normalizeHeader(cellToString(cell.value));
      if (!h) return;

      if (
        !hs8Col &&
        (h === 'hs' || h === 'hs8' || h === 'hs code' || h === 'ma hs' || h === 'ma so' || h === 'ahtn')
      ) {
        hs8Col = colNumber;
      } else if (
        !descViCol &&
        (h === 'mo ta' || h === 'ten hang' || h === 'description vi' || h === 'description')
      ) {
        descViCol = colNumber;
      } else if (!descEnCol && (h === 'english description' || h === 'description en' || h === 'ten tieng anh')) {
        descEnCol = colNumber;
      } else if (!unitCol && (h === 'dvt' || h === 'don vi tinh' || h === 'unit')) {
        unitCol = colNumber;
      } else if (!mfnCol && (h === 'mfn' || h === 'mfn rate' || h === 'thue suat mfn' || h === 'thue nk')) {
        mfnCol = colNumber;
      } else if (!vatCol && (h === 'vat' || h === 'vat rate' || h === 'gtgt' || h === 'thue gtgt')) {
        vatCol = colNumber;
      } else {
        const ftaMatch = FTA_COLUMNS.find((code) => h === code.toLowerCase());
        if (ftaMatch) {
          ftaCols.push({ code: ftaMatch, col: colNumber });
        }
      }
    });

    if (hs8Col && descViCol) {
      return {
        headerRowNumber: rowIdx,
        hs8: hs8Col,
        descriptionVi: descViCol,
        descriptionEn: descEnCol,
        unit: unitCol,
        mfnRate: mfnCol,
        vatRate: vatCol,
        ftaCols,
      };
    }
  }
  return null;
}

interface ParsedTariffRow {
  hs8: string;
  descriptionVi: string;
  descriptionEn: string | null;
  unit: string | null;
  mfnRate: number | null;
  vatRate: number | null;
  ftaRatesJson: string;
}

/**
 * Imports AHTN tariff items from an Excel ArrayBuffer into shared.tariff_items.
 */
export async function importTariffExcel(
  db: QueryExecutor,
  buffer: ArrayBuffer,
  versionYear: number,
): Promise<TariffImportResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new WorkbookImportError('Invalid or corrupted Excel tariff workbook');
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new WorkbookImportError('Tariff workbook contains no worksheets');
  }

  const cols = detectTariffColumns(worksheet);
  if (!cols) {
    throw new WorkbookImportError('Tariff worksheet missing required HS and description columns');
  }

  const parsedRows: ParsedTariffRow[] = [];
  let skipped = 0;

  for (let rowIdx = cols.headerRowNumber + 1; rowIdx <= worksheet.rowCount; rowIdx++) {
    const row = worksheet.getRow(rowIdx);
    const rawHs = cellToString(row.getCell(cols.hs8).value);
    const descriptionVi = cellToString(row.getCell(cols.descriptionVi).value);

    // Skip completely blank trailing rows
    if (!rawHs && !descriptionVi) {
      continue;
    }

    const hs8 = normalizeHs8(rawHs);
    if (!hs8 || !descriptionVi) {
      skipped++;
      continue;
    }

    const descriptionEn = cols.descriptionEn
      ? cellToString(row.getCell(cols.descriptionEn).value) || null
      : null;
    const unit = cols.unit ? cellToString(row.getCell(cols.unit).value) || null : null;
    const mfnRate = cols.mfnRate ? parseRate(row.getCell(cols.mfnRate).value) : null;
    const vatRate = cols.vatRate ? parseRate(row.getCell(cols.vatRate).value) : null;

    const ftaRates: Record<string, number> = {};
    for (const fta of cols.ftaCols) {
      const rate = parseRate(row.getCell(fta.col).value);
      if (rate !== null) {
        ftaRates[fta.code] = rate;
      }
    }

    parsedRows.push({
      hs8,
      descriptionVi,
      descriptionEn,
      unit,
      mfnRate,
      vatRate,
      ftaRatesJson: JSON.stringify(ftaRates),
    });
  }

  // Deduplicate by hs8 (last row wins) so ON CONFLICT (hs8) DO UPDATE never affects a row twice in one batch
  const deduped = new Map<string, ParsedTariffRow>();
  for (const row of parsedRows) {
    deduped.set(row.hs8, row);
  }
  const uniqueRows = Array.from(deduped.values());

  for (let offset = 0; offset < uniqueRows.length; offset += BATCH_SIZE) {
    const chunk = uniqueRows.slice(offset, offset + BATCH_SIZE);
    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (let i = 0; i < chunk.length; i++) {
      const item = chunk[i];
      const base = i * 8;
      valueTuples.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}::jsonb, $${base + 8}, NOW())`,
      );
      params.push(
        item.hs8,
        item.descriptionVi,
        item.descriptionEn,
        item.unit,
        item.mfnRate,
        item.vatRate,
        item.ftaRatesJson,
        versionYear,
      );
    }

    await db.query(
      `INSERT INTO shared.tariff_items (
         hs8, description_vi, description_en, unit, mfn_rate, vat_rate, fta_rates, version_year, updated_at
       ) VALUES ${valueTuples.join(', ')}
       ON CONFLICT (hs8) DO UPDATE SET
         description_vi = EXCLUDED.description_vi,
         description_en = EXCLUDED.description_en,
         unit = EXCLUDED.unit,
         mfn_rate = EXCLUDED.mfn_rate,
         vat_rate = EXCLUDED.vat_rate,
         fta_rates = EXCLUDED.fta_rates,
         version_year = EXCLUDED.version_year,
         updated_at = NOW()`,
      params,
    );
  }

  return { imported: uniqueRows.length, skipped };
}
