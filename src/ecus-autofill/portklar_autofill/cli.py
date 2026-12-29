"""CLI entrypoint for Portklar ECUS5VNACCS UI Automation helper."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

from .uia_driver import (
    DEFAULT_ECUS_WINDOW_REGEX,
    DryRunDriver,
    PywinautoDriver,
    UIADriver,
    run_autofill,
)
from .xml_reader import PortklarXmlReadError


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="portklar-autofill",
        description=(
            "Fill ECUS5VNACCS Tab Thong tin chung from Portklar Open XML "
            "and optionally trigger F6 Excel import."
        ),
    )
    parser.add_argument(
        "--xml",
        type=Path,
        required=True,
        help="Path to Portklar Open XML file (<PortklarDeclaration version='1.0'>).",
    )
    parser.add_argument(
        "--excel",
        type=Path,
        default=None,
        help="Optional path to DSH Nhap/Xuat .xlsx file for F6 Excel import.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Record and print actions without connecting to ECUS5VNACCS.",
    )
    parser.add_argument(
        "--window-title",
        default=DEFAULT_ECUS_WINDOW_REGEX,
        help=f"Regex matching ECUS5VNACCS window title (default: {DEFAULT_ECUS_WINDOW_REGEX}).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    driver: UIADriver = DryRunDriver() if args.dry_run else PywinautoDriver()
    mode = "DRY-RUN" if args.dry_run else "LIVE"

    try:
        report = run_autofill(
            xml_path=args.xml,
            excel_path=args.excel,
            driver=driver,
            title_regex=args.window_title,
        )
    except (PortklarXmlReadError, RuntimeError) as exc:
        print(f"[portklar-autofill] ERROR: {exc}", file=sys.stderr)
        return 1

    print(
        f"[portklar-autofill] {mode} OK | ref={report.reference_no} | "
        f"direction={report.direction} | regime={report.regime_code} | "
        f"filled={len(report.filled_fields)} | skipped={len(report.skipped_fields)} | "
        f"lines={report.line_count}"
    )
    if isinstance(driver, DryRunDriver):
        for action, target, value in driver.actions:
            if action == "set_field":
                print(f"  [action] set_field {target} -> {value}")
            elif action == "connect":
                print(f"  [action] connect {target}")
            elif action == "trigger_f6":
                print(f"  [action] trigger_f6 {target} -> {value}")
    if report.excel_imported:
        print(f"[portklar-autofill] F6 Excel import queued: {report.excel_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
