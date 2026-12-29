import type { QueryExecutor } from '../../db/client';
import { verifyCrossDocuments } from './crossDocumentVerifier';
import { allocateLocalCharges } from './localChargeAllocator';
import { validateTariffAndPolicies } from './tariffPolicyValidator';
import type { RulesEvaluationInput, RulesEvaluationResult } from './types';

export * from './types';
export { verifyCrossDocuments } from './crossDocumentVerifier';
export { allocateLocalCharges } from './localChargeAllocator';
export { validateTariffAndPolicies } from './tariffPolicyValidator';

/**
 * Runs deterministic cross-document verification, local charge allocation,
 * and batched HS/compliance validation for a shipment.
 */
export async function evaluateShipmentRules(
  db: QueryExecutor,
  input: RulesEvaluationInput,
): Promise<RulesEvaluationResult> {
  const crossDocWarnings = verifyCrossDocuments(input.header, input.lines);
  const allocation = allocateLocalCharges(
    input.lines,
    input.totalLocalChargeVnd ?? 0,
    input.header.exchangeRate ?? 1,
  );
  const validation = await validateTariffAndPolicies(db, input.lines);

  const warnings = [
    ...crossDocWarnings,
    ...allocation.warnings,
    ...validation.warnings,
  ];

  return {
    warnings,
    allocation,
    validation,
    hasErrors: warnings.some((warning) => warning.severity === 'ERROR'),
  };
}
