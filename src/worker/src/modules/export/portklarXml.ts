import type { Direction, RegimeCode, ShipmentStatus, WarningSeverity } from '../shipments/types';
import type {
  ExportLineItem,
  ExportLocalCharge,
  ExportShipmentHeader,
  ExportWarning,
  FullShipmentExport,
} from './ecusExcelExporter';

export class PortklarXmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PortklarXmlError';
  }
}

export interface PortklarDeclarationDto {
  version: '1.0';
  header: ExportShipmentHeader;
  localCharges: ExportLocalCharge[];
  lines: ExportLineItem[];
  warnings: ExportWarning[];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g,
    (match, entity: string) => {
      if (entity === 'lt') return '<';
      if (entity === 'gt') return '>';
      if (entity === 'quot') return '"';
      if (entity === 'apos') return "'";
      if (entity === 'amp') return '&';

      const isHex = entity.startsWith('#x');
      const rawNum = isHex ? entity.slice(2) : entity.slice(1);
      const codePoint = parseInt(rawNum, isHex ? 16 : 10);
      if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
        throw new PortklarXmlError(`Invalid XML numeric character reference: ${match}`);
      }
      return String.fromCodePoint(codePoint);
    },
  );
}

function tag(name: string, value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  return `<${name}>${escapeXml(String(value))}</${name}>`;
}

function indent(lines: string[], spaces: number): string {
  const pad = ' '.repeat(spaces);
  return lines
    .filter((line) => line.length > 0)
    .map((line) => `${pad}${line}`)
    .join('\n');
}

/**
 * Serializes a shipment into Portklar Open XML (UTF-8, unencrypted, version 1.0).
 */
export function serializePortklarXml(shipment: FullShipmentExport): string {
  const h = shipment.header;
  const headerBlock = indent(
    [
      tag('ReferenceNo', h.referenceNo),
      tag('Direction', h.direction),
      tag('RegimeCode', h.regimeCode),
      tag('Status', h.status),
      tag('Incoterms', h.incoterms),
      tag('Currency', h.currency),
      tag('ExchangeRate', h.exchangeRate),
      tag('CustomsOffice', h.customsOffice),
      tag('ImporterExporterName', h.importerExporterName),
      tag('TaxCode', h.taxCode),
    ],
    4,
  );

  const chargeBlocks = shipment.localCharges.map((charge) => {
    const inner = indent(
      [
        tag('InvoiceSeries', charge.invoiceSeries),
        tag('InvoiceNo', charge.invoiceNo),
        tag('Description', charge.description),
        tag('AmountVnd', charge.amountVnd),
        tag('Currency', charge.currency),
        tag('IncludedInCustomsValue', charge.includedInCustomsValue),
      ],
      6,
    );
    return `    <Charge>\n${inner}\n    </Charge>`;
  });

  const sortedLines = [...shipment.lines].sort((a, b) => a.lineNo - b.lineNo);
  const lineBlocks = sortedLines.map((line) => {
    const inner = indent(
      [
        tag('LineNo', line.lineNo),
        tag('ItemCode', line.itemCode),
        tag('DescriptionRaw', line.descriptionRaw),
        tag('StandardDescriptionVi', line.standardDescriptionVi),
        tag('Hs8Proposed', line.hs8Proposed),
        tag('SelectedHs8', line.selectedHs8),
        tag('OriginCountry', line.originCountry),
        tag('Quantity', line.quantity),
        tag('Unit', line.unit),
        tag('Quantity2', line.quantity2),
        tag('Unit2', line.unit2),
        tag('UnitPrice', line.unitPrice),
        tag('InvoiceValue', line.invoiceValue),
        tag('Currency', line.currency),
        tag('TaxableUnitPrice', line.taxableUnitPrice),
        tag('TaxableValue', line.taxableValue),
        tag('AllocatedChargeVnd', line.allocatedChargeVnd),
        tag('ImportTariffCode', line.importTariffCode),
        tag('MfnRate', line.mfnRate),
        tag('ImportDutyAmount', line.importDutyAmount),
        tag('ExciseTariffCode', line.exciseTariffCode),
        tag('ExciseRate', line.exciseRate),
        tag('ExciseAmount', line.exciseAmount),
        tag('EnvTariffCode', line.envTariffCode),
        tag('EnvRate', line.envRate),
        tag('EnvAmount', line.envAmount),
        tag('VatTariffCode', line.vatTariffCode),
        tag('VatRate', line.vatRate),
        tag('VatAmount', line.vatAmount),
        tag('ExportRate', line.exportRate),
        tag('ExportDutyAmount', line.exportDutyAmount),
      ],
      6,
    );
    return `    <Line>\n${inner}\n    </Line>`;
  });

  const warningBlocks = shipment.warnings.map((w) => {
    const inner = indent(
      [
        tag('Code', w.code),
        tag('Severity', w.severity),
        tag('MessageVi', w.messageVi),
        tag('LegalBasis', w.legalBasis),
        tag('LineNo', w.lineNo),
        tag('Resolved', w.resolved),
      ],
      6,
    );
    return `    <Warning>\n${inner}\n    </Warning>`;
  });

  const localChargesXml =
    chargeBlocks.length > 0
      ? `  <LocalCharges>\n${chargeBlocks.join('\n')}\n  </LocalCharges>`
      : '  <LocalCharges></LocalCharges>';
  const linesXml =
    lineBlocks.length > 0 ? `  <Lines>\n${lineBlocks.join('\n')}\n  </Lines>` : '  <Lines></Lines>';
  const warningsXml =
    warningBlocks.length > 0
      ? `  <Warnings>\n${warningBlocks.join('\n')}\n  </Warnings>`
      : '  <Warnings></Warnings>';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<PortklarDeclaration version="1.0">',
    `  <Header>\n${headerBlock}\n  </Header>`,
    localChargesXml,
    linesXml,
    warningsXml,
    '</PortklarDeclaration>',
  ].join('\n');
}

/**
 * Lightweight well-formedness check for XML tag nesting.
 * Verifies every opening tag matches its closing tag in LIFO order.
 */
function assertBalancedTags(xmlBody: string): void {
  const stack: string[] = [];
  const tokenRegex = /<!--[\s\S]*?-->|<\/?([A-Za-z_][\w.-]*)(\s[^<>]*?)?\/?>/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xmlBody)) !== null) {
    const full = match[0];
    if (full.startsWith('<!--')) continue;
    const name = match[1];
    if (full.endsWith('/>')) continue;
    if (full.startsWith('</')) {
      const top = stack.pop();
      if (top !== name) {
        throw new PortklarXmlError(`Mismatched closing tag </${name}>`);
      }
    } else {
      stack.push(name);
    }
  }

  if (stack.length > 0) {
    throw new PortklarXmlError(`Unclosed XML tag <${stack[stack.length - 1]}>`);
  }
}

function getTagContent(xml: string, tagName: string): string | null {
  const openToken = `<${tagName}>`;
  const closeToken = `</${tagName}>`;
  const openIdx = xml.indexOf(openToken);
  if (openIdx === -1) return null;
  const contentStart = openIdx + openToken.length;
  const closeIdx = xml.indexOf(closeToken, contentStart);
  if (closeIdx === -1) {
    throw new PortklarXmlError(`Unclosed tag <${tagName}>`);
  }
  return xml.slice(contentStart, closeIdx);
}

function getText(xml: string, tagName: string): string | null {
  const raw = getTagContent(xml, tagName);
  if (raw === null) return null;
  return unescapeXml(raw);
}

function getRequiredText(xml: string, tagName: string, context: string): string {
  const val = getText(xml, tagName);
  if (val === null || val.trim() === '') {
    throw new PortklarXmlError(`Missing required <${tagName}> in ${context}`);
  }
  return val;
}

function getOptionalNumber(xml: string, tagName: string): number | null {
  const text = getText(xml, tagName);
  if (text === null || text.trim() === '') return null;
  const num = Number(text.trim());
  if (!Number.isFinite(num)) {
    throw new PortklarXmlError(`Invalid numeric value "${text}" in <${tagName}>`);
  }
  return num;
}

function getOptionalBoolean(xml: string, tagName: string): boolean | undefined {
  const text = getText(xml, tagName);
  if (text === null || text.trim() === '') return undefined;
  const lower = text.trim().toLowerCase();
  if (lower === 'true' || lower === '1') return true;
  if (lower === 'false' || lower === '0') return false;
  throw new PortklarXmlError(`Invalid boolean value "${text}" in <${tagName}>`);
}

function getAllBlocks(xml: string, tagName: string): string[] {
  const blocks: string[] = [];
  const openToken = `<${tagName}>`;
  const closeToken = `</${tagName}>`;
  let cursor = 0;

  while (cursor < xml.length) {
    const openIdx = xml.indexOf(openToken, cursor);
    if (openIdx === -1) break;
    const contentStart = openIdx + openToken.length;
    const closeIdx = xml.indexOf(closeToken, contentStart);
    if (closeIdx === -1) {
      throw new PortklarXmlError(`Unclosed tag <${tagName}>`);
    }
    blocks.push(xml.slice(contentStart, closeIdx));
    cursor = closeIdx + closeToken.length;
  }

  return blocks;
}

const VALID_DIRECTIONS = new Set<Direction>(['IMPORT', 'EXPORT']);
const VALID_REGIMES = new Set<RegimeCode>(['A11', 'A12', 'B11']);
const VALID_STATUSES = new Set<ShipmentStatus>([
  'DRAFT',
  'UPLOADED',
  'PROCESSING',
  'READY_FOR_REVIEW',
  'APPROVED',
  'EXPORTED',
]);
const VALID_SEVERITIES = new Set<WarningSeverity>(['INFO', 'WARNING', 'BLOCKER']);

/**
 * Pure JS/TS parser for Portklar Open XML (no Node `fs`, Workers-compatible).
 * Throws `PortklarXmlError` on malformed XML or missing required declaration fields.
 */
export function parsePortklarXml(xml: string): PortklarDeclarationDto {
  if (typeof xml !== 'string' || xml.trim().length === 0) {
    throw new PortklarXmlError('XML payload is empty');
  }

  const withoutDecl = xml
    .replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  if (!withoutDecl.startsWith('<PortklarDeclaration')) {
    throw new PortklarXmlError('Root element must be <PortklarDeclaration version="1.0">');
  }

  assertBalancedTags(withoutDecl);

  const rootOpenMatch = /^<PortklarDeclaration(?:\s+([^>]*))?>/.exec(withoutDecl);
  if (!rootOpenMatch) {
    throw new PortklarXmlError('Malformed <PortklarDeclaration> opening tag');
  }
  const attrs = rootOpenMatch[1] ?? '';
  const versionMatch = /\bversion\s*=\s*"([^"]*)"/.exec(attrs);
  if (!versionMatch || versionMatch[1] !== '1.0') {
    throw new PortklarXmlError('Unsupported or missing PortklarDeclaration version (expected "1.0")');
  }

  const closeRootTag = '</PortklarDeclaration>';
  const closeRootIdx = withoutDecl.lastIndexOf(closeRootTag);
  if (closeRootIdx === -1) {
    throw new PortklarXmlError('Missing closing </PortklarDeclaration> tag');
  }
  const afterRoot = withoutDecl.slice(closeRootIdx + closeRootTag.length).trim();
  if (afterRoot.length > 0) {
    throw new PortklarXmlError('Unexpected trailing content after </PortklarDeclaration>');
  }
  const body = withoutDecl.slice(rootOpenMatch[0].length, closeRootIdx);

  const headerXml = getTagContent(body, 'Header');
  if (headerXml === null) {
    throw new PortklarXmlError('Missing required <Header> element');
  }

  const referenceNo = getRequiredText(headerXml, 'ReferenceNo', 'Header');
  const directionRaw = getRequiredText(headerXml, 'Direction', 'Header') as Direction;
  if (!VALID_DIRECTIONS.has(directionRaw)) {
    throw new PortklarXmlError(`Invalid <Direction>: ${directionRaw}`);
  }
  const regimeRaw = getRequiredText(headerXml, 'RegimeCode', 'Header') as RegimeCode;
  if (!VALID_REGIMES.has(regimeRaw)) {
    throw new PortklarXmlError(`Invalid <RegimeCode>: ${regimeRaw}`);
  }
  const statusRaw = getText(headerXml, 'Status');
  if (statusRaw !== null && !VALID_STATUSES.has(statusRaw as ShipmentStatus)) {
    throw new PortklarXmlError(`Invalid <Status>: ${statusRaw}`);
  }

  const header: ExportShipmentHeader = {
    referenceNo,
    direction: directionRaw,
    regimeCode: regimeRaw,
    status: (statusRaw as ShipmentStatus | null) ?? undefined,
    incoterms: getText(headerXml, 'Incoterms'),
    currency: getText(headerXml, 'Currency') ?? 'USD',
    exchangeRate: getOptionalNumber(headerXml, 'ExchangeRate'),
    customsOffice: getText(headerXml, 'CustomsOffice'),
    importerExporterName: getText(headerXml, 'ImporterExporterName'),
    taxCode: getText(headerXml, 'TaxCode'),
  };

  const localChargesXml = getTagContent(body, 'LocalCharges') ?? '';
  const localCharges: ExportLocalCharge[] = getAllBlocks(localChargesXml, 'Charge').map(
    (block) => ({
      invoiceSeries: getText(block, 'InvoiceSeries'),
      invoiceNo: getText(block, 'InvoiceNo'),
      description: getText(block, 'Description') ?? '',
      amountVnd: getOptionalNumber(block, 'AmountVnd') ?? 0,
      currency: getText(block, 'Currency'),
      includedInCustomsValue: getOptionalBoolean(block, 'IncludedInCustomsValue'),
    }),
  );

  const linesXml = getTagContent(body, 'Lines') ?? '';
  const lines: ExportLineItem[] = getAllBlocks(linesXml, 'Line').map((block, idx) => {
    const parsedLineNo = getOptionalNumber(block, 'LineNo');
    const lineNo = parsedLineNo ?? idx + 1;
    if (!Number.isInteger(lineNo) || lineNo < 1) {
      throw new PortklarXmlError(`Invalid <LineNo> in <Line>: ${lineNo} (must be integer >= 1)`);
    }
    return {
      lineNo,
      itemCode: getText(block, 'ItemCode'),
      descriptionRaw: getText(block, 'DescriptionRaw') ?? '',
      standardDescriptionVi: getText(block, 'StandardDescriptionVi'),
      hs8Proposed: getText(block, 'Hs8Proposed'),
      selectedHs8: getText(block, 'SelectedHs8'),
      originCountry: getText(block, 'OriginCountry'),
      quantity: getOptionalNumber(block, 'Quantity') ?? 0,
      unit: getText(block, 'Unit'),
      quantity2: getOptionalNumber(block, 'Quantity2'),
      unit2: getText(block, 'Unit2'),
      unitPrice: getOptionalNumber(block, 'UnitPrice') ?? 0,
      invoiceValue: getOptionalNumber(block, 'InvoiceValue') ?? 0,
      currency: getText(block, 'Currency'),
      taxableUnitPrice: getOptionalNumber(block, 'TaxableUnitPrice'),
      taxableValue: getOptionalNumber(block, 'TaxableValue'),
      allocatedChargeVnd: getOptionalNumber(block, 'AllocatedChargeVnd'),
      importTariffCode: getText(block, 'ImportTariffCode'),
      mfnRate: getOptionalNumber(block, 'MfnRate'),
      importDutyAmount: getOptionalNumber(block, 'ImportDutyAmount'),
      exciseTariffCode: getText(block, 'ExciseTariffCode'),
      exciseRate: getOptionalNumber(block, 'ExciseRate'),
      exciseAmount: getOptionalNumber(block, 'ExciseAmount'),
      envTariffCode: getText(block, 'EnvTariffCode'),
      envRate: getOptionalNumber(block, 'EnvRate'),
      envAmount: getOptionalNumber(block, 'EnvAmount'),
      vatTariffCode: getText(block, 'VatTariffCode'),
      vatRate: getOptionalNumber(block, 'VatRate'),
      vatAmount: getOptionalNumber(block, 'VatAmount'),
      exportRate: getOptionalNumber(block, 'ExportRate'),
      exportDutyAmount: getOptionalNumber(block, 'ExportDutyAmount'),
    };
  });

  const warningsXml = getTagContent(body, 'Warnings') ?? '';
  const warnings: ExportWarning[] = getAllBlocks(warningsXml, 'Warning').map((block) => {
    const severityRaw = (getText(block, 'Severity') ?? 'WARNING') as WarningSeverity;
    if (!VALID_SEVERITIES.has(severityRaw)) {
      throw new PortklarXmlError(`Invalid warning <Severity>: ${severityRaw}`);
    }
    const lineNo = getOptionalNumber(block, 'LineNo');
    if (lineNo !== null && (!Number.isInteger(lineNo) || lineNo < 1)) {
      throw new PortklarXmlError(`Invalid <LineNo> in <Warning>: ${lineNo} (must be integer >= 1)`);
    }
    return {
      code: getText(block, 'Code') ?? 'GENERAL',
      severity: severityRaw,
      messageVi: getText(block, 'MessageVi') ?? '',
      legalBasis: getText(block, 'LegalBasis'),
      lineNo,
      resolved: getOptionalBoolean(block, 'Resolved'),
    };
  });

  return {
    version: '1.0',
    header,
    localCharges,
    lines,
    warnings,
  };
}
