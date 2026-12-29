import json
from pathlib import Path

import pytest

from portklar_eval.anonymize import anonymize_text
from portklar_eval.metrics import (
    score_tier1_extraction,
    score_tier2_hs_hierarchy,
    score_tier3_regime_and_compliance,
    score_tier4_description,
)
from portklar_eval.runner import evaluate_dataset, main as runner_main


def test_tier2_hs_hierarchy_scores_partial_prefix_and_recall_at_3():
    score = score_tier2_hs_hierarchy(
        pred_top3=["9405.11.99", "94051191", "94054290"],
        gold_hs8="94051191",
    )
    assert score.hs2 == 1
    assert score.hs4 == 1
    assert score.hs6 == 1
    assert score.hs8 == 0
    assert score.recall_at_3 == 1


def test_tier3_compliance_fails_gate_when_recall_below_95_percent():
    gold_flags = [f"FLAG_{i:02d}" for i in range(1, 21)]
    pred_18 = gold_flags[:18]
    score_fail = score_tier3_regime_and_compliance(
        pred_regime="A11",
        gold_regime="A11",
        pred_flags=pred_18,
        gold_flags=gold_flags,
    )
    assert score_fail.regime_exact_match is True
    assert score_fail.recall == pytest.approx(0.90)
    assert score_fail.false_negatives == 2
    assert score_fail.passed_gate is False

    pred_19 = gold_flags[:19]
    score_pass = score_tier3_regime_and_compliance(
        pred_regime="A11",
        gold_regime="A11",
        pred_flags=pred_19,
        gold_flags=gold_flags,
    )
    assert score_pass.recall == pytest.approx(0.95)
    assert score_pass.false_negatives == 1
    assert score_pass.passed_gate is True


def test_anonymize_redacts_tax_codes_and_company_names():
    raw = (
        "Importer: Công ty TNHH Thương Mại Minh Khang, "
        "MST: 0101234567, email: contact@minhkhang.vn, "
        "Branch MST: 0101234567-001."
    )
    initial_mapping = {"Công ty TNHH Thương Mại Minh Khang": "COMPANY_01"}
    redacted, mapping = anonymize_text(raw, mapping=initial_mapping)

    assert "0101234567" not in redacted
    assert "Công ty TNHH Thương Mại Minh Khang" not in redacted
    assert "contact@minhkhang.vn" not in redacted
    assert "COMPANY_01" in redacted
    assert "MST_01" in redacted
    assert "EMAIL_01" in redacted

    # Idempotent when re-applied to already-redacted text or with returned mapping
    redacted_again, mapping_again = anonymize_text(redacted, mapping=mapping)
    assert redacted_again == redacted
    assert mapping_again == mapping

    redacted_from_raw_again, _ = anonymize_text(raw, mapping=mapping)
    assert redacted_from_raw_again == redacted


def test_tier1_extraction_numeric_tolerance_and_discrepancies():
    gold = {
        "fields": {
            "invoice_no": "INV_01",
            "total_fob_usd": 12500.00,
            "net_weight_kg": 450.50,
            "hs_code": "94051191",
        },
        "discrepancies": ["QTY_MISMATCH_INV_PL", "WEIGHT_MISMATCH_BL_PL"],
    }
    pred = {
        "fields": {
            "invoice_no": "INV_01",
            "total_fob_usd": 12500.005,
            "net_weight_kg": 450.51,
            "hs_code": "94051191",
        },
        "discrepancies": ["QTY_MISMATCH_INV_PL"],
    }
    score = score_tier1_extraction(pred, gold)
    assert score.matched_fields == 4
    assert score.total_fields == 4
    assert score.field_accuracy == pytest.approx(1.0)
    assert score.discrepancy_precision == pytest.approx(1.0)
    assert score.discrepancy_recall == pytest.approx(0.5)
    assert score.discrepancy_f1 == pytest.approx(2 * 1.0 * 0.5 / 1.5)


def test_tier4_description_deterministic_and_judge_fn():
    gold_desc = "Đèn LED chiếu sáng panel âm trần, Model: PK-LED24W, công suất 24W, điện áp 220V, mới 100%"
    pred_desc = "Đèn LED chiếu sáng panel âm trần, Model: PK-LED24W, công suất 24W, mới 100%"
    score_det = score_tier4_description(pred_desc, gold_desc)
    assert 1.0 <= score_det.score <= 5.0
    assert score_det.score >= 4.0
    assert score_det.used_llm_judge is False

    score_judge = score_tier4_description(
        pred_desc, gold_desc, judge_fn=lambda p, g: 4.5
    )
    assert score_judge.score == pytest.approx(4.5)
    assert score_judge.used_llm_judge is True


def test_runner_cli_evaluates_golden_v1_and_writes_json_report(tmp_path: Path):
    dataset_path = (
        Path(__file__).resolve().parents[1] / "datasets" / "golden_v1" / "manifest.json"
    )
    manifest = json.loads(dataset_path.read_text(encoding="utf-8"))
    cases = manifest["cases"]
    assert len(cases) >= 4

    # Build sample predictions from gold cases
    preds = []
    for case in cases:
        preds.append(
            {
                "case_id": case["case_id"],
                "tier1": case["gold"]["tier1"],
                "tier2": {"pred_top3": [case["gold"]["tier2"]["hs8"]]},
                "tier3": {
                    "regime": case["gold"]["tier3"]["regime"],
                    "flags": case["gold"]["tier3"]["flags"],
                },
                "tier4": {"description_vi": case["gold"]["tier4"]["description_vi"]},
            }
        )

    preds_path = tmp_path / "preds.json"
    preds_path.write_text(json.dumps(preds, ensure_ascii=False), encoding="utf-8")
    out_path = tmp_path / "report.json"

    exit_code = runner_main(
        [
            "--dataset",
            str(dataset_path),
            "--predictions",
            str(preds_path),
            "--out",
            str(out_path),
        ]
    )
    assert exit_code == 0
    assert out_path.exists()

    report = json.loads(out_path.read_text(encoding="utf-8"))
    assert "tier1" in report
    assert "tier2" in report
    assert "tier3" in report
    assert "tier4" in report
    assert report["tier2"]["hs8_accuracy"] == pytest.approx(1.0)
    assert report["tier3"]["passed_gate"] is True
