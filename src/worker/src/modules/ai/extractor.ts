import ExcelJS from 'exceljs';
import type { ExtractedHeader, ExtractedLine } from '../rules/types';
import type { ObjectStorage } from '../shipments/storage';
import { arrayBufferToBase64 } from './providers/geminiProvider';
import type { LLMProvider } from './providers/types';

export interface StoredDocInput {
  fileName: string;
  storagePath: string;
  docGroup: 'CARGO_DOC' | 'LOCAL_CHARGE_VAT' | 'POST_CLEARANCE_NOISE';
  docType: string;
  contentType?: string;
}

export interface LocalChargeItem {
  fileName: string;
  invoiceNo?: string;
  description: string;
  amountVnd: number;
  vatVnd?: number;
}

export interface ExtractedShipment {
  header: ExtractedHeader;
  lines: ExtractedLine[];
  localCharges: LocalChargeItem[];
  totalLocalChargeVnd: number;
  skippedFiles: string[];
}

interface LlmCargoExtractionResult {
  header?: ExtractedHeader;
  lines?: ExtractedLine[];
}

interface LlmLocalChargeResult {
  items?: Array<{
    invoiceNo?: string;
    description?: string;
    amountVnd?: number;
    vatVnd?: number;
  }>;
}

function inferMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

function isSpreadsheet(fileName: string, contentType?: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    contentType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    contentType === 'application/vnd.ms-excel'
  );
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value && value.result !== undefined) return String(value.result).trim();
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text).join('').trim();
    }
  }
  return String(value).trim();
}

function cellToNumber(value: ExcelJS.CellValue): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const str = cellToString(value).replace(/,/g, '');
  const parsed = Number(str);
  return Number.isFinite(parsed) ? parsed : 0;
}

const CARGO_EXTRACTION_SCHEMA_PROMPT = `Return ONLY a JSON object with this exact schema:
{
  "header": {
    "invoiceNo": "string (optional)",
    "invoiceDate": "string YYYY-MM-DD (optional)",
    "incoterms": "string (optional)",
    "currency": "string ISO 4217 (optional)",
    "exchangeRate": "number (optional)",
    "invoiceTotal": "number (optional)",
    "grossWeight": "number (optional)",
    "netWeight": "number (optional)",
    "blPackages": "number (optional)",
    "pklPackages": "number (optional)",
    "invoiceOrigin": "string (optional)",
    "coOrigin": "string (optional)",
    "billOfLadingNo": "string (optional)",
    "customsOffice": "string (optional)"
  },
  "lines": [
    {
      "lineNo": "number",
      "partNumber": "string (optional)",
      "rawDescription": "string",
      "quantity": "number",
      "unit": "string",
      "unitPrice": "number",
      "invoiceValue": "number",
      "originCountry": "string (optional)",
      "provenance": { "file": "string", "pageOrSheet": "string | number", "row": "number" }
    }
  ]
}`;

function matchColumn(headerText: string): keyof ColumnMap | null {
  const h = headerText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!h) return null;
  if (['partno', 'partnumber', 'sku', 'itemcode', 'code', 'model'].includes(h)) return 'partNumber';
  if (['description', 'desc', 'goodsdescription', 'itemdescription', 'productname', 'tenhang'].includes(h)) {
    return 'description';
  }
  if (['qty', 'quantity', 'soluong'].includes(h)) return 'quantity';
  if (['unit', 'uom', 'dvt'].includes(h)) return 'unit';
  if (['unitprice', 'price', 'dongia'].includes(h)) return 'unitPrice';
  if (['amount', 'total', 'value', 'invoicevalue', 'thanhtien'].includes(h)) return 'invoiceValue';
  if (['origin', 'origincountry', 'countryoforigin', 'coo', 'xuatxu'].includes(h)) return 'originCountry';
  return null;
}

interface ColumnMap {
  partNumber?: number;
  description?: number;
  quantity?: number;
  unit?: number;
  unitPrice?: number;
  invoiceValue?: number;
  originCountry?: number;
}

async function tryParseExcelCargoDoc(
  fileName: string,
  bytes: ArrayBuffer
): Promise<{ lines: ExtractedLine[]; fallbackText: string | null }> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes);
  } catch {
    return { lines: [], fallbackText: null };
  }

  const parsedLines: ExtractedLine[] = [];
  const textSheets: string[] = [];

  for (const sheet of workbook.worksheets) {
    let colMap: ColumnMap | null = null;
    let headerRowNumber = 0;

    sheet.eachRow((row, rowNumber) => {
      if (colMap) return;
      const candidate: ColumnMap = {};
      row.eachCell((cell, colNumber) => {
        const matched = matchColumn(cellToString(cell.value));
        if (matched && candidate[matched] === undefined) {
          candidate[matched] = colNumber;
        }
      });
      if (candidate.description !== undefined && (candidate.quantity !== undefined || candidate.invoiceValue !== undefined)) {
        colMap = candidate;
        headerRowNumber = rowNumber;
      }
    });

    if (colMap) {
      const map: ColumnMap = colMap;
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber <= headerRowNumber) return;
        const rawDescription = map.description ? cellToString(row.getCell(map.description).value) : '';
        if (!rawDescription) return;

        const quantity = map.quantity ? cellToNumber(row.getCell(map.quantity).value) : 0;
        const unitPrice = map.unitPrice ? cellToNumber(row.getCell(map.unitPrice).value) : 0;
        const invoiceValue = map.invoiceValue
          ? cellToNumber(row.getCell(map.invoiceValue).value)
          : quantity * unitPrice;

        if (quantity === 0 && invoiceValue === 0) return;

        const partNumber = map.partNumber ? cellToString(row.getCell(map.partNumber).value) : '';
        const unit = map.unit ? cellToString(row.getCell(map.unit).value) : '';
        const originCountry = map.originCountry ? cellToString(row.getCell(map.originCountry).value) : '';

        parsedLines.push({
          lineNo: parsedLines.length + 1,
          ...(partNumber ? { partNumber } : {}),
          rawDescription,
          quantity,
          unit: unit || 'PCE',
          unitPrice,
          invoiceValue,
          ...(originCountry ? { originCountry } : {}),
          provenance: {
            file: fileName,
            pageOrSheet: sheet.name,
            row: rowNumber,
          },
        });
      });
    } else {
      const rowsText: string[] = [`Sheet: ${sheet.name}`];
      sheet.eachRow((row, rowNumber) => {
        const vals: string[] = [];
        row.eachCell((cell) => vals.push(cellToString(cell.value)));
        if (vals.some(Boolean)) {
          rowsText.push(`Row ${rowNumber}: ${vals.join(' | ')}`);
        }
      });
      textSheets.push(rowsText.join('\n'));
    }
  }

  return {
    lines: parsedLines,
    fallbackText: parsedLines.length === 0 ? textSheets.join('\n\n') : null,
  };
}

function mergeHeader(target: ExtractedHeader, incoming?: ExtractedHeader): void {
  if (!incoming) return;
  const keys = Object.keys(incoming) as Array<keyof ExtractedHeader>;
  for (const key of keys) {
    const val = incoming[key];
    if (val !== undefined && val !== null && val !== '' && target[key] === undefined) {
      (target as Record<string, unknown>)[key] = val;
    }
  }
}

function isHeaderOnlyCargoDoc(docType: string): boolean {
  return docType === 'BillOfLading' || docType === 'ArrivalNotice' || docType === 'CO';
}

export async function extractShipmentDocuments(
  docs: StoredDocInput[],
  storage: ObjectStorage,
  llm: LLMProvider
): Promise<ExtractedShipment> {
  const header: ExtractedHeader = {};
  const lines: ExtractedLine[] = [];
  const localCharges: LocalChargeItem[] = [];
  const skippedFiles: string[] = [];

  for (const doc of docs) {
    if (doc.docGroup === 'POST_CLEARANCE_NOISE') {
      skippedFiles.push(doc.fileName);
      continue;
    }

    const bytes = await storage.get(doc.storagePath);
    if (!bytes) {
      throw new Error(`Document not found in storage: ${doc.storagePath}`);
    }

    if (doc.docGroup === 'LOCAL_CHARGE_VAT') {
      const mimeType = doc.contentType ?? inferMimeType(doc.fileName);
      const result = await llm.generateJson<LlmLocalChargeResult>({
        systemInstruction:
          'You are a Vietnamese customs accounting extractor. Extract VAT local charge line items in VND from the attached document.',
        prompt: `Extract LOCAL_CHARGE_VAT items from ${doc.fileName} (docType: ${doc.docType}). Return JSON: { "items": [{ "invoiceNo": string, "description": string, "amountVnd": number, "vatVnd": number }] }.`,
        attachments: [{ mimeType, dataBase64: arrayBufferToBase64(bytes), filename: doc.fileName }],
        temperature: 0,
      });

      for (const item of result.items ?? []) {
        localCharges.push({
          fileName: doc.fileName,
          ...(item.invoiceNo ? { invoiceNo: item.invoiceNo } : {}),
          description: item.description ?? 'Local charge',
          amountVnd: Number(item.amountVnd ?? 0),
          ...(item.vatVnd !== undefined ? { vatVnd: Number(item.vatVnd) } : {}),
        });
      }
      continue;
    }

    // CARGO_DOC
    if (isSpreadsheet(doc.fileName, doc.contentType)) {
      const excelResult = await tryParseExcelCargoDoc(doc.fileName, bytes);
      if (excelResult.lines.length > 0) {
        for (const line of excelResult.lines) {
          lines.push({ ...line, lineNo: lines.length + 1 });
        }
        continue;
      }

      if (excelResult.fallbackText) {
        const llmResult = await llm.generateJson<LlmCargoExtractionResult>({
          systemInstruction:
            'You are a Vietnamese customs document extractor. Extract structured header fields and line items with provenance.',
          prompt: `Extract CARGO_DOC (${doc.docType}) from spreadsheet ${doc.fileName}:\n\n${excelResult.fallbackText}\n\n${CARGO_EXTRACTION_SCHEMA_PROMPT}`,
          temperature: 0,
        });
        mergeHeader(header, llmResult.header);
        for (const line of llmResult.lines ?? []) {
          lines.push({
            ...line,
            lineNo: lines.length + 1,
            provenance: line.provenance ?? { file: doc.fileName },
          });
        }
      }
      continue;
    }

    const headerOnly = isHeaderOnlyCargoDoc(doc.docType);
    const mimeType = doc.contentType ?? inferMimeType(doc.fileName);
    const llmResult = await llm.generateJson<LlmCargoExtractionResult>({
      systemInstruction: headerOnly
        ? 'You are a Vietnamese customs document extractor. Extract ONLY header metadata (billOfLadingNo, blPackages, grossWeight, netWeight, incoterms, coOrigin, invoiceNo, invoiceDate, customsOffice) from this supporting document. ALWAYS return an empty "lines": [] array.'
        : 'You are a Vietnamese customs document extractor. Extract structured header fields and commercial line items with provenance (file, pageOrSheet, row).',
      prompt: headerOnly
        ? `Extract header metadata ONLY from ${doc.docType} document ${doc.fileName}. Do NOT extract cargo summary lines into "lines" (return "lines": []).\n\n${CARGO_EXTRACTION_SCHEMA_PROMPT}`
        : `Extract CARGO_DOC (${doc.docType}) from ${doc.fileName}.\n\n${CARGO_EXTRACTION_SCHEMA_PROMPT}`,
      attachments: [{ mimeType, dataBase64: arrayBufferToBase64(bytes), filename: doc.fileName }],
      temperature: 0,
    });

    mergeHeader(header, llmResult.header);
    // Never append summary cargo text from B/L, Arrival Notice, or C/O as declaration line items
    if (headerOnly) {
      continue;
    }
    // Avoid duplicating line items if a Packing List arrives after an Invoice already populated lines
    if (doc.docType === 'PackingList' && lines.length > 0) {
      continue;
    }
    for (const line of llmResult.lines ?? []) {
      lines.push({
        ...line,
        lineNo: lines.length + 1,
        provenance: {
          ...line.provenance,
          file: line.provenance?.file ?? doc.fileName,
        },
      });
    }
  }

  const totalLocalChargeVnd = localCharges.reduce((sum, item) => sum + item.amountVnd, 0);

  return {
    header,
    lines,
    localCharges,
    totalLocalChargeVnd,
    skippedFiles,
  };
}
