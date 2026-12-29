"""CLI and dataset runner for the Portklar 4-Tier Evaluation Harness."""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict
from pathlib import Path
from typing import Any, Callable, Sequence

from portklar_eval.metrics import (
    score_tier1_extraction,
    score_tier2_hs_hierarchy,
    score_tier3_regime_and_compliance,
    score_tier4_description,
)


def evaluate_dataset(
    dataset_path: str | Path,
    predictions_path: str | Path,
    judge_fn: Callable[[str, str], float] | None = None,
) -> dict[str, Any]:
    """Evaluate predictions against a golden dataset manifest across all 4 tiers."""
    manifest = json.loads(Path(dataset_path).read_text(encoding="utf-8"))
    preds_raw = json.loads(Path(predictions_path).read_text(encoding="utf-8"))
    preds_by_id: dict[str, dict[str, Any]] = {p["case_id"]: p for p in preds_raw}

    cases = manifest["cases"]
    n = len(cases)
    if n == 0:
        raise ValueError("Dataset manifest contains no evaluation cases.")

    t1_scores = []
    t2_scores = []
    t3_scores = []
    t4_scores = []
    per_case = []

    total_tp_flags = 0
    total_fp_flags = 0
    total_fn_flags = 0

    for case in cases:
        cid = case["case_id"]
        gold = case["gold"]
        pred = preds_by_id.get(cid, {})

        t1 = score_tier1_extraction(pred.get("tier1", {}), gold["tier1"])
        t2 = score_tier2_hs_hierarchy(
            pred.get("tier2", {}).get("pred_top3", []),
            gold["tier2"]["hs8"],
        )
        t3_pred = pred.get("tier3", {})
        t3_gold = gold["tier3"]
        t3 = score_tier3_regime_and_compliance(
            t3_pred.get("regime", ""),
            t3_gold["regime"],
            t3_pred.get("flags", []),
            t3_gold["flags"],
        )
        t4 = score_tier4_description(
            pred.get("tier4", {}).get("description_vi", ""),
            gold["tier4"]["description_vi"],
            judge_fn=judge_fn,
        )

        pred_flags_set = set(t3_pred.get("flags", []))
        gold_flags_set = set(t3_gold["flags"])
        total_tp_flags += len(pred_flags_set & gold_flags_set)
        total_fp_flags += len(pred_flags_set - gold_flags_set)
        total_fn_flags += len(gold_flags_set - pred_flags_set)

        t1_scores.append(t1)
        t2_scores.append(t2)
        t3_scores.append(t3)
        t4_scores.append(t4)
        per_case.append(
            {
                "case_id": cid,
                "tier1": asdict(t1),
                "tier2": asdict(t2),
                "tier3": asdict(t3),
                "tier4": asdict(t4),
            }
        )

    micro_recall = (
        total_tp_flags / (total_tp_flags + total_fn_flags)
        if (total_tp_flags + total_fn_flags) > 0
        else 1.0
    )
    micro_precision = (
        total_tp_flags / (total_tp_flags + total_fp_flags)
        if (total_tp_flags + total_fp_flags) > 0
        else (1.0 if total_fn_flags == 0 else 0.0)
    )

    return {
        "dataset": manifest.get("name", Path(dataset_path).name),
        "num_cases": n,
        "tier1": {
            "avg_field_accuracy": sum(s.field_accuracy for s in t1_scores) / n,
            "avg_discrepancy_f1": sum(s.discrepancy_f1 for s in t1_scores) / n,
        },
        "tier2": {
            "hs2_accuracy": sum(s.hs2 for s in t2_scores) / n,
            "hs4_accuracy": sum(s.hs4 for s in t2_scores) / n,
            "hs6_accuracy": sum(s.hs6 for s in t2_scores) / n,
            "hs8_accuracy": sum(s.hs8 for s in t2_scores) / n,
            "recall_at_3": sum(s.recall_at_3 for s in t2_scores) / n,
        },
        "tier3": {
            "regime_exact_match_rate": sum(1 for s in t3_scores if s.regime_exact_match) / n,
            "micro_precision": micro_precision,
            "micro_recall": micro_recall,
            "total_false_negatives": total_fn_flags,
            "passed_gate": micro_recall >= 0.95,
        },
        "tier4": {
            "avg_description_score": sum(s.score for s in t4_scores) / n,
        },
        "cases": per_case,
    }


def format_markdown_summary(report: dict[str, Any]) -> str:
    """Format an evaluation report as a Markdown summary table."""
    t1 = report["tier1"]
    t2 = report["tier2"]
    t3 = report["tier3"]
    t4 = report["tier4"]
    gate_label = "PASS" if t3["passed_gate"] else "FAIL"
    lines = [
        f"## Portklar 4-Tier Evaluation Summary ({report['dataset']}, n={report['num_cases']})",
        "",
        "| Tier | Metric | Value |",
        "| --- | --- | --- |",
        f"| Tier 1 | Field Accuracy | {t1['avg_field_accuracy']:.3f} |",
        f"| Tier 1 | Discrepancy F1 | {t1['avg_discrepancy_f1']:.3f} |",
        f"| Tier 2 | HS2 / HS4 / HS6 / HS8 | {t2['hs2_accuracy']:.2f} / {t2['hs4_accuracy']:.2f} / {t2['hs6_accuracy']:.2f} / {t2['hs8_accuracy']:.2f} |",
        f"| Tier 2 | Recall@3 | {t2['recall_at_3']:.3f} |",
        f"| Tier 3 | Regime Exact Match | {t3['regime_exact_match_rate']:.3f} |",
        f"| Tier 3 | Compliance Micro Recall (>=0.95) | {t3['micro_recall']:.3f} ({gate_label}) |",
        f"| Tier 4 | Description Score (1-5) | {t4['avg_description_score']:.2f} |",
    ]
    return "\n".join(lines)


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for running 4-tier evaluation."""
    parser = argparse.ArgumentParser(description="Portklar 4-Tier Evaluation Runner")
    parser.add_argument("--dataset", required=True, help="Path to golden manifest JSON")
    parser.add_argument("--predictions", required=True, help="Path to predictions JSON")
    parser.add_argument("--out", required=True, help="Path to write JSON evaluation report")
    args = parser.parse_args(argv)

    report = evaluate_dataset(args.dataset, args.predictions)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(format_markdown_summary(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
