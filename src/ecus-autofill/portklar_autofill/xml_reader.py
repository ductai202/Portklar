"""Reader for Portklar Open XML (<PortklarDeclaration version="1.0">)."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Literal
import xml.etree.ElementTree as ET


class PortklarXmlReadError(ValueError):
    """Raised when a Portklar Open XML file is missing, corrupt, or invalid."""


@dataclass(frozen=True)
class AutofillPayload:
    """Header fields extracted from Portklar Open XML for ECUS5VNACCS autofill."""

    reference_no: str
    direction: Literal["IMPORT", "EXPORT"]
    regime_code: str
    customs_office: str | None = None
    bill_of_lading_no: str | None = None
    invoice_no: str | None = None
    invoice_date: str | None = None
    incoterms: str | None = None
    currency: str = "USD"
    exchange_rate: Decimal | None = None
    total_packages: int | None = None
    gross_weight: Decimal | None = None
    net_weight: Decimal | None = None
    local_charge_vnd: Decimal | None = None
    line_count: int = 0


def _text(parent: ET.Element, tag: str) -> str | None:
    elem = parent.find(tag)
    if elem is None or elem.text is None:
        return None
    stripped = elem.text.strip()
    return stripped if stripped else None


def _required_text(parent: ET.Element, tag: str, context: str) -> str:
    value = _text(parent, tag)
    if value is None:
        raise PortklarXmlReadError(f"Missing required <{tag}> in {context}")
    return value


def _optional_decimal(parent: ET.Element, tag: str) -> Decimal | None:
    raw = _text(parent, tag)
    if raw is None:
        return None
    try:
        value = Decimal(raw)
    except InvalidOperation as exc:
        raise PortklarXmlReadError(f"Invalid decimal value {raw!r} in <{tag}>") from exc
    if not value.is_finite():
        raise PortklarXmlReadError(f"Non-finite decimal value {raw!r} in <{tag}>")
    return value


def _optional_int(parent: ET.Element, tag: str) -> int | None:
    raw = _text(parent, tag)
    if raw is None:
        return None
    try:
        return int(raw)
    except ValueError as exc:
        raise PortklarXmlReadError(f"Invalid integer value {raw!r} in <{tag}>") from exc


def _optional_bool(parent: ET.Element, tag: str) -> bool | None:
    raw = _text(parent, tag)
    if raw is None:
        return None
    lowered = raw.lower()
    if lowered in {"true", "1"}:
        return True
    if lowered in {"false", "0"}:
        return False
    raise PortklarXmlReadError(f"Invalid boolean value {raw!r} in <{tag}>")


def read_portklar_xml(xml_path: Path) -> AutofillPayload:
    """Parse a Portklar Open XML file (UTF-8) into an AutofillPayload.

    Matches the exact `<PortklarDeclaration version="1.0">` schema emitted by
    `src/worker/src/modules/export/portklarXml.ts`.
    """
    path = Path(xml_path)
    if not path.is_file():
        raise PortklarXmlReadError(f"XML file not found: {path}")

    try:
        raw_text = path.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeDecodeError) as exc:
        raise PortklarXmlReadError(f"Unable to read UTF-8 XML file {path}: {exc}") from exc

    try:
        root = ET.fromstring(raw_text)
    except ET.ParseError as exc:
        raise PortklarXmlReadError(f"Malformed XML in {path}: {exc}") from exc

    if root.tag != "PortklarDeclaration":
        raise PortklarXmlReadError(
            f"Root element must be <PortklarDeclaration>, got <{root.tag}>"
        )
    if root.attrib.get("version") != "1.0":
        raise PortklarXmlReadError(
            f"Unsupported PortklarDeclaration version: {root.attrib.get('version')!r} "
            "(expected '1.0')"
        )

    header = root.find("Header")
    if header is None:
        raise PortklarXmlReadError("Missing required <Header> element")

    reference_no = _required_text(header, "ReferenceNo", "Header")
    direction_raw = _required_text(header, "Direction", "Header")
    if direction_raw not in ("IMPORT", "EXPORT"):
        raise PortklarXmlReadError(
            f"Invalid <Direction>: {direction_raw!r} (expected 'IMPORT' or 'EXPORT')"
        )
    direction: Literal["IMPORT", "EXPORT"] = direction_raw  # type: ignore[assignment]
    regime_code = _required_text(header, "RegimeCode", "Header")

    local_charges_elem = root.find("LocalCharges")
    charges = local_charges_elem.findall("Charge") if local_charges_elem is not None else []

    invoice_no = _text(header, "InvoiceNo")
    if invoice_no is None:
        for charge in charges:
            charge_invoice = _text(charge, "InvoiceNo")
            if charge_invoice is not None:
                invoice_no = charge_invoice
                break

    local_charge_vnd = _optional_decimal(header, "LocalChargeVnd")
    if local_charge_vnd is None and charges:
        total_charge = Decimal("0")
        has_included = False
        for charge in charges:
            included = _optional_bool(charge, "IncludedInCustomsValue")
            if included is False:
                continue
            amount = _optional_decimal(charge, "AmountVnd")
            if amount is not None:
                total_charge += amount
                has_included = True
        if has_included:
            local_charge_vnd = total_charge

    lines_elem = root.find("Lines")
    line_count = len(lines_elem.findall("Line")) if lines_elem is not None else 0

    return AutofillPayload(
        reference_no=reference_no,
        direction=direction,
        regime_code=regime_code,
        customs_office=_text(header, "CustomsOffice"),
        bill_of_lading_no=_text(header, "BillOfLadingNo"),
        invoice_no=invoice_no,
        invoice_date=_text(header, "InvoiceDate"),
        incoterms=_text(header, "Incoterms"),
        currency=_text(header, "Currency") or "USD",
        exchange_rate=_optional_decimal(header, "ExchangeRate"),
        total_packages=_optional_int(header, "TotalPackages"),
        gross_weight=_optional_decimal(header, "GrossWeight"),
        net_weight=_optional_decimal(header, "NetWeight"),
        local_charge_vnd=local_charge_vnd,
        line_count=line_count,
    )
