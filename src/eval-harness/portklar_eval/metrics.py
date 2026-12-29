"""4-Tier evaluation metrics grounded in HSCodeComp and ExtractBench."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Callable

_NUMERIC_TOLERANCE = 0.01
_COMPLIANCE_RECALL_GATE = 0.95
_FN_PENALTY_WEIGHT = 5.0
_FP_PENALTY_WEIGHT = 1.0

_SPEC_UNIT_RE = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:(?:w|kw|v|kv|a|ma|hz|mhz|mm|cm|m|nm|kg|g|l|ml|bar|psi)\b|%(?!\w))",
    re.IGNORECASE,
)
_MODEL_PN_RE = re.compile(
    r"\b(?=[A-Za-z0-9-]*[A-Za-z])(?=[A-Za-z0-9-]*\d)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\b"
)
_CONDITION_NEW_RE = re.compile(
    r"\b(?:mới\s*100%(?!\w)|hàng\s*mới\b|new\s*100%(?!\w)|brand\s*new\b)",
    re.IGNORECASE,
)
_CONDITION_USED_RE = re.compile(r"\b(?:đã\s*qua\s*sử\s*dụng|used|second[\s-]?hand)\b", re.IGNORECASE)


@dataclass(frozen=True)
class Tier1Score:
    """Tier 1 extraction accuracy and cross-document discrepancy detection."""

    field_accuracy: float
    matched_fields: int
    total_fields: int
    discrepancy_precision: float
    discrepancy_recall: float
    discrepancy_f1: float


@dataclass(frozen=True)
class Tier2Score:
    """Tier 2 hierarchical HS code prefix accuracy and Recall@3."""

    hs2: int
    hs4: int
    hs6: int
    hs8: int
    recall_at_3: int


@dataclass(frozen=True)
class Tier3Score:
    """Tier 3 customs regime match and compliance recall gate."""

    regime_exact_match: bool
    precision: float
    recall: float
    false_negatives: int
    false_positives: int
    weighted_penalty_score: float
    passed_gate: bool


@dataclass(frozen=True)
class Tier4Score:
    """Tier 4 Vietnamese customs description quality score (1.0..5.0)."""

    score: float
    used_llm_judge: bool


def normalize_hs_code(hs_code: str) -> str:
    """Normalize an HS code string by stripping non-digits and taking up to 8 digits."""
    digits = re.sub(r"\D", "", hs_code or "")
    return digits[:8]


def _values_match(pred_val: Any, gold_val: Any) -> bool:
    """Compare extracted field values with 0.01 numeric tolerance."""
    if (
        isinstance(pred_val, (int, float))
        and not isinstance(pred_val, bool)
        and isinstance(gold_val, (int, float))
        and not isinstance(gold_val, bool)
    ):
        return abs(float(pred_val) - float(gold_val)) <= _NUMERIC_TOLERANCE
    if isinstance(pred_val, str) and isinstance(gold_val, str):
        return pred_val.strip() == gold_val.strip()
    return pred_val == gold_val


def _prf1(pred_set: set[str], gold_set: set[str]) -> tuple[float, float, float]:
    """Compute (precision, recall, f1) for two label sets."""
    if not pred_set and not gold_set:
        return 1.0, 1.0, 1.0
    tp = len(pred_set & gold_set)
    fp = len(pred_set - gold_set)
    fn = len(gold_set - pred_set)
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 1.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return precision, recall, f1


def score_tier1_extraction(pred: dict[str, Any], gold: dict[str, Any]) -> Tier1Score:
    """Score Tier 1 field extraction (0.01 float tolerance) and discrepancy detection."""
    gold_fields = gold.get("fields") if isinstance(gold.get("fields"), dict) else {
        k: v for k, v in gold.items() if k != "discrepancies"
    }
    pred_fields = pred.get("fields") if isinstance(pred.get("fields"), dict) else {
        k: v for k, v in pred.items() if k != "discrepancies"
    }

    total = len(gold_fields)
    matched = sum(
        1
        for k, g_val in gold_fields.items()
        if k in pred_fields and _values_match(pred_fields[k], g_val)
    )
    field_accuracy = matched / total if total > 0 else 1.0

    pred_disc = set(pred.get("discrepancies", []))
    gold_disc = set(gold.get("discrepancies", []))
    prec, rec, f1 = _prf1(pred_disc, gold_disc)

    return Tier1Score(
        field_accuracy=field_accuracy,
        matched_fields=matched,
        total_fields=total,
        discrepancy_precision=prec,
        discrepancy_recall=rec,
        discrepancy_f1=f1,
    )


def score_tier2_hs_hierarchy(pred_top3: list[str], gold_hs8: str) -> Tier2Score:
    """Score Tier 2 HS code hierarchy (2/4/6/8-digit prefix on Top-1) and Recall@3."""
    gold_norm = normalize_hs_code(gold_hs8)
    norm_preds = [normalize_hs_code(code) for code in pred_top3[:3]]
    top1 = norm_preds[0] if norm_preds else ""

    hs2 = 1 if len(top1) >= 2 and len(gold_norm) >= 2 and top1[:2] == gold_norm[:2] else 0
    hs4 = 1 if len(top1) >= 4 and len(gold_norm) >= 4 and top1[:4] == gold_norm[:4] else 0
    hs6 = 1 if len(top1) >= 6 and len(gold_norm) >= 6 and top1[:6] == gold_norm[:6] else 0
    hs8 = 1 if len(top1) == 8 and len(gold_norm) == 8 and top1 == gold_norm else 0
    recall_at_3 = 1 if gold_norm and gold_norm in norm_preds else 0

    return Tier2Score(hs2=hs2, hs4=hs4, hs6=hs6, hs8=hs8, recall_at_3=recall_at_3)


def score_tier3_regime_and_compliance(
    pred_regime: str,
    gold_regime: str,
    pred_flags: list[str],
    gold_flags: list[str],
) -> Tier3Score:
    """Score Tier 3 customs regime and compliance flags with >=95% recall gate."""
    regime_exact = pred_regime.strip().upper() == gold_regime.strip().upper()
    pred_set = set(pred_flags)
    gold_set = set(gold_flags)

    tp = len(pred_set & gold_set)
    fp = len(pred_set - gold_set)
    fn = len(gold_set - pred_set)

    if not pred_set and not gold_set:
        precision, recall = 1.0, 1.0
    else:
        precision = tp / (tp + fp) if (tp + fp) > 0 else (1.0 if fn == 0 else 0.0)
        recall = tp / (tp + fn) if (tp + fn) > 0 else 1.0

    # Penalize False Negatives 5x more heavily than False Positives.
    denom = max(1.0, _FN_PENALTY_WEIGHT * len(gold_set))
    raw_penalty = _FN_PENALTY_WEIGHT * fn + _FP_PENALTY_WEIGHT * fp
    weighted_penalty_score = max(0.0, 1.0 - raw_penalty / denom)

    return Tier3Score(
        regime_exact_match=regime_exact,
        precision=precision,
        recall=recall,
        false_negatives=fn,
        false_positives=fp,
        weighted_penalty_score=weighted_penalty_score,
        passed_gate=(recall >= _COMPLIANCE_RECALL_GATE),
    )


def _condition_tag(text: str) -> str | None:
    if _CONDITION_NEW_RE.search(text):
        return "new"
    if _CONDITION_USED_RE.search(text):
        return "used"
    return None


def score_tier4_description(
    pred_desc_vi: str,
    gold_desc_vi: str,
    judge_fn: Callable[[str, str], float] | None = None,
) -> Tier4Score:
    """Score Tier 4 Vietnamese customs description via LLM judge or deterministic rubric."""
    if judge_fn is not None:
        raw = float(judge_fn(pred_desc_vi, gold_desc_vi))
        return Tier4Score(score=max(1.0, min(5.0, raw)), used_llm_judge=True)

    score = 1.0

    # 1. Vietnamese commodity name token overlap
    gold_words = {w.lower() for w in re.findall(r"[^\W\d_]{2,}", gold_desc_vi, re.UNICODE)}
    pred_words = {w.lower() for w in re.findall(r"[^\W\d_]{2,}", pred_desc_vi, re.UNICODE)}
    if gold_words and (len(gold_words & pred_words) / len(gold_words)) >= 0.4:
        score += 1.0

    # 2. Model / P/N overlap (exclude spec/unit tokens like 24W, 220V)
    gold_models = {
        m.lower()
        for m in _MODEL_PN_RE.findall(gold_desc_vi)
        if not _SPEC_UNIT_RE.fullmatch(m)
    }
    pred_models = {
        m.lower()
        for m in _MODEL_PN_RE.findall(pred_desc_vi)
        if not _SPEC_UNIT_RE.fullmatch(m)
    }
    if (not gold_models and not pred_models) or (gold_models & pred_models):
        score += 1.0

    # 3. Technical spec / unit overlap
    gold_specs = {re.sub(r"\s+", "", s.lower()) for s in _SPEC_UNIT_RE.findall(gold_desc_vi)}
    pred_specs = {re.sub(r"\s+", "", s.lower()) for s in _SPEC_UNIT_RE.findall(pred_desc_vi)}
    if (not gold_specs and not pred_specs) or (gold_specs & pred_specs):
        score += 1.0

    # 4. New/used condition consistency
    gold_cond = _condition_tag(gold_desc_vi)
    pred_cond = _condition_tag(pred_desc_vi)
    if gold_cond is not None and gold_cond == pred_cond:
        score += 1.0

    return Tier4Score(score=min(5.0, score), used_llm_judge=False)
