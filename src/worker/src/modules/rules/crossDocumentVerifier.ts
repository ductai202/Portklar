import type { ExtractedHeader, ExtractedLine, RuleWarning } from './types';

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Verifies cross-document consistency across Invoice, Packing List, Bill of Lading, and C/O.
 */
export function verifyCrossDocuments(
  header: ExtractedHeader,
  lines: ExtractedLine[],
): RuleWarning[] {
  const warnings: RuleWarning[] = [];

  if (
    isFiniteNumber(header.netWeight) &&
    isFiniteNumber(header.grossWeight) &&
    header.netWeight > header.grossWeight
  ) {
    warnings.push({
      code: 'WEIGHT_NET_GT_GROSS',
      severity: 'ERROR',
      category: 'CROSS_CHECK',
      messageVi: `Trọng lượng tịnh (${header.netWeight}) lớn hơn trọng lượng cả bì (${header.grossWeight}).`,
    });
  }

  if (isFiniteNumber(header.invoiceTotal)) {
    const sumLines = lines.reduce(
      (sum, line) => sum + (isFiniteNumber(line.invoiceValue) ? line.invoiceValue : 0),
      0,
    );
    if (Math.abs(header.invoiceTotal - sumLines) > 0.01) {
      warnings.push({
        code: 'INVOICE_TOTAL_MISMATCH',
        severity: 'ERROR',
        category: 'CROSS_CHECK',
        messageVi: `Tổng trị giá hóa đơn (${header.invoiceTotal}) không khớp tổng trị giá các dòng hàng (${sumLines}).`,
      });
    }
  }

  if (
    isFiniteNumber(header.blPackages) &&
    isFiniteNumber(header.pklPackages) &&
    header.blPackages !== header.pklPackages
  ) {
    warnings.push({
      code: 'PACKAGE_COUNT_MISMATCH',
      severity: 'WARNING',
      category: 'CROSS_CHECK',
      messageVi: `Số kiện trên B/L (${header.blPackages}) không khớp với Packing List (${header.pklPackages}).`,
    });
  }

  const invoiceOrigin = header.invoiceOrigin?.trim().toUpperCase();
  const coOrigin = header.coOrigin?.trim().toUpperCase();
  if (invoiceOrigin && coOrigin && invoiceOrigin !== coOrigin) {
    warnings.push({
      code: 'ORIGIN_CO_INVOICE_MISMATCH',
      severity: 'ERROR',
      category: 'CROSS_CHECK',
      messageVi: `Xuất xứ trên C/O (${coOrigin}) không khớp với xuất xứ trên Invoice (${invoiceOrigin}).`,
    });
  }

  return warnings;
}
