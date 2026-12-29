import type {
  AllocatedLine,
  AllocationLineInput,
  AllocationOutput,
  RuleWarning,
} from './types';

function safeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function roundAmount(value: number, decimals = 6): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Allocates VND local charges (e.g., 1C26TYY / D/O / THC) across shipment lines
 * without ever producing NaN or Infinity, including on zero-value/zero-qty FOC lines.
 */
export function allocateLocalCharges(
  lines: AllocationLineInput[],
  totalLocalChargeVnd: number,
  exchangeRate: number,
): AllocationOutput {
  if (lines.length === 0) {
    return {
      lines: [],
      warnings: [],
      totalAllocatedVnd: 0,
      totalAllocatedInvoiceCurrency: 0,
      method: 'ZERO',
    };
  }

  const warnings: RuleWarning[] = [];
  const safeTotalVnd = safeNonNegative(totalLocalChargeVnd);

  let effectiveRate = exchangeRate;
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    effectiveRate = 1;
    warnings.push({
      code: 'INVALID_EXCHANGE_RATE',
      severity: 'WARNING',
      category: 'ALLOCATION',
      messageVi:
        'Tỷ giá quy đổi không hợp lệ (<= 0). Phí địa phương được giữ nguyên theo đơn vị VND.',
    });
  }

  const totalChargeInvoiceCurrency = safeTotalVnd / effectiveRate;

  if (safeTotalVnd === 0) {
    const zeroLines: AllocatedLine[] = lines.map((line) => {
      const value = safeNonNegative(line.invoiceValue);
      const qty = safeNonNegative(line.quantity);
      return {
        lineNo: line.lineNo,
        allocatedChargeVnd: 0,
        allocatedChargeInvoiceCurrency: 0,
        taxableValue: roundAmount(value),
        taxableUnitPrice: qty > 0 ? roundAmount(value / qty) : 0,
      };
    });

    return {
      lines: zeroLines,
      warnings,
      totalAllocatedVnd: 0,
      totalAllocatedInvoiceCurrency: 0,
      method: 'ZERO',
    };
  }

  const totalValue = lines.reduce((sum, l) => sum + safeNonNegative(l.invoiceValue), 0);
  const totalQuantity = lines.reduce((sum, l) => sum + safeNonNegative(l.quantity), 0);

  let method: AllocationOutput['method'];
  let weights: number[];

  if (totalValue > 0) {
    method = 'VALUE';
    weights = lines.map((l) => safeNonNegative(l.invoiceValue) / totalValue);
  } else if (totalQuantity > 0) {
    method = 'QUANTITY';
    weights = lines.map((l) => safeNonNegative(l.quantity) / totalQuantity);
    warnings.push({
      code: 'ALLOCATION_FALLBACK_EQUAL',
      severity: 'WARNING',
      category: 'ALLOCATION',
      messageVi:
        'Tổng trị giá hóa đơn bằng 0 (hàng FOC/mẫu); phí địa phương được phân bổ theo số lượng.',
    });
  } else {
    method = 'EQUAL';
    const equalWeight = 1 / lines.length;
    weights = lines.map(() => equalWeight);
    warnings.push({
      code: 'ALLOCATION_FALLBACK_EQUAL',
      severity: 'WARNING',
      category: 'ALLOCATION',
      messageVi:
        'Tổng trị giá và số lượng bằng 0; phí địa phương được chia đều cho các dòng hàng.',
    });
  }

  const allocatedLines: AllocatedLine[] = lines.map((line, index) => {
    const weight = weights[index] ?? 0;
    const allocatedChargeVnd = roundAmount(safeTotalVnd * weight);
    const allocatedChargeInvoiceCurrency = roundAmount(totalChargeInvoiceCurrency * weight);
    const baseValue = safeNonNegative(line.invoiceValue);
    const taxableValue = roundAmount(baseValue + allocatedChargeInvoiceCurrency);
    const qty = safeNonNegative(line.quantity);
    const taxableUnitPrice = qty > 0 ? roundAmount(taxableValue / qty) : 0;

    return {
      lineNo: line.lineNo,
      allocatedChargeVnd,
      allocatedChargeInvoiceCurrency,
      taxableValue,
      taxableUnitPrice,
    };
  });

  return {
    lines: allocatedLines,
    warnings,
    totalAllocatedVnd: roundAmount(safeTotalVnd),
    totalAllocatedInvoiceCurrency: roundAmount(totalChargeInvoiceCurrency),
    method,
  };
}
