"""Windows UI Automation driver abstraction and autofill runner."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
import sys
from typing import Any, Protocol

from .field_map import get_header_field_map
from .xml_reader import read_portklar_xml

DEFAULT_ECUS_WINDOW_REGEX = r".*ECUS5VNACCS.*"


class UIADriver(Protocol):
    """Protocol for driving the open ECUS5VNACCS desktop window via UI Automation."""

    def connect_ecus_window(self, title_regex: str) -> None: ...

    def set_field(self, control_id: str, value: str) -> None: ...

    def trigger_excel_import_f6(self, excel_path: Path) -> None: ...


class DryRunDriver:
    """Cross-platform driver that records every UIA action without touching ECUS."""

    def __init__(self) -> None:
        self.actions: list[tuple[str, str, str]] = []

    def connect_ecus_window(self, title_regex: str) -> None:
        self.actions.append(("connect", title_regex, ""))

    def set_field(self, control_id: str, value: str) -> None:
        self.actions.append(("set_field", control_id, value))

    def trigger_excel_import_f6(self, excel_path: Path) -> None:
        self.actions.append(("trigger_f6", "F6", str(excel_path)))


class PywinautoDriver:
    """Live Windows UI Automation driver (lazy-imports pywinauto only when used)."""

    def __init__(self) -> None:
        self._app: Any = None
        self._window: Any = None

    def connect_ecus_window(self, title_regex: str) -> None:
        if sys.platform != "win32":
            raise RuntimeError("PywinautoDriver is only supported on Windows.")
        try:
            from pywinauto import Application
        except ImportError as exc:
            raise RuntimeError(
                "pywinauto is not installed. Install optional Windows dependencies with: "
                "pip install 'portklar-autofill[windows]'"
            ) from exc

        self._app = Application(backend="uia").connect(title_re=title_regex)
        self._window = self._app.window(title_re=title_regex)
        self._window.set_focus()

    def set_field(self, control_id: str, value: str) -> None:
        if self._window is None:
            raise RuntimeError("ECUS5VNACCS window is not connected.")
        control = self._window.child_window(auto_id=control_id)
        control.wait("ready", timeout=5)
        control.set_edit_text(value)

    def trigger_excel_import_f6(self, excel_path: Path) -> None:
        if self._window is None:
            raise RuntimeError("ECUS5VNACCS window is not connected.")
        from pywinauto.keyboard import send_keys

        self._window.set_focus()
        send_keys("{F6}")
        # Wait for standard Windows file-open dialog and submit the workbook path.
        file_dialog = self._app.window(title_re=r".*(Open|Mở|Chọn file).*")
        file_dialog.wait("ready", timeout=10)
        file_dialog.Edit.set_edit_text(str(excel_path))
        send_keys("{ENTER}")


@dataclass(frozen=True)
class AutofillReport:
    """Summary of an autofill run."""

    reference_no: str
    direction: str
    regime_code: str
    filled_fields: dict[str, str]
    skipped_fields: list[str]
    excel_imported: bool
    excel_path: str | None
    line_count: int


def _format_value(value: Any) -> str:
    if isinstance(value, Decimal):
        normalized = format(value.normalize(), "f")
        if "." in normalized:
            normalized = normalized.rstrip("0").rstrip(".")
        return normalized
    return str(value)


def run_autofill(
    xml_path: Path,
    excel_path: Path | None,
    driver: UIADriver,
    *,
    title_regex: str = DEFAULT_ECUS_WINDOW_REGEX,
) -> AutofillReport:
    """Read Portklar Open XML, fill ECUS5VNACCS header fields, and optionally trigger F6."""
    payload = read_portklar_xml(xml_path)
    driver.connect_ecus_window(title_regex)

    filled_fields: dict[str, str] = {}
    skipped_fields: list[str] = []

    for spec in get_header_field_map(payload.direction):
        raw_value = getattr(payload, spec.payload_field)
        if raw_value is None or (isinstance(raw_value, str) and not raw_value.strip()):
            skipped_fields.append(spec.payload_field)
            continue
        formatted = _format_value(raw_value)
        driver.set_field(spec.control_id, formatted)
        filled_fields[spec.payload_field] = formatted

    excel_imported = False
    if excel_path is not None:
        driver.trigger_excel_import_f6(Path(excel_path))
        excel_imported = True

    return AutofillReport(
        reference_no=payload.reference_no,
        direction=payload.direction,
        regime_code=payload.regime_code,
        filled_fields=filled_fields,
        skipped_fields=skipped_fields,
        excel_imported=excel_imported,
        excel_path=str(excel_path) if excel_path is not None else None,
        line_count=payload.line_count,
    )
