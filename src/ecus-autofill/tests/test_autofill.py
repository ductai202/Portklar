from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest

from portklar_autofill.cli import main as cli_main
from portklar_autofill.field_map import ECUS_HEADER_FIELD_MAP
from portklar_autofill.uia_driver import DryRunDriver, PywinautoDriver, run_autofill
from portklar_autofill.xml_reader import (
    AutofillPayload,
    PortklarXmlReadError,
    read_portklar_xml,
)

# Exact XML shape emitted by src/worker/src/modules/export/portklarXml.ts
# (plus optional <Header><InvoiceNo> for Commercial Invoice).
SAMPLE_PORTKLAR_XML = """<?xml version="1.0" encoding="UTF-8"?>
<PortklarDeclaration version="1.0">
  <Header>
    <ReferenceNo>PKL-2026-0001</ReferenceNo>
    <Direction>IMPORT</Direction>
    <RegimeCode>A11</RegimeCode>
    <Status>APPROVED</Status>
    <InvoiceNo>INV-2026</InvoiceNo>
    <Incoterms>CIF</Incoterms>
    <Currency>USD</Currency>
    <ExchangeRate>25450.5</ExchangeRate>
    <CustomsOffice>Chi cục Hải quan Cảng Sài Gòn KV I</CustomsOffice>
    <ImporterExporterName>Công ty TNHH Thương mại Portklar Việt Nam</ImporterExporterName>
    <TaxCode>0312345678</TaxCode>
  </Header>
  <LocalCharges>
    <Charge>
      <InvoiceSeries>1C26TPK</InvoiceSeries>
      <InvoiceNo>THC-VAT-001</InvoiceNo>
      <Description>Phí THC tại cảng Cát Lái</Description>
      <AmountVnd>1500000</AmountVnd>
      <Currency>VND</Currency>
      <IncludedInCustomsValue>true</IncludedInCustomsValue>
    </Charge>
    <Charge>
      <InvoiceSeries>1C26TPK</InvoiceSeries>
      <InvoiceNo>INV-2026-02</InvoiceNo>
      <Description>Phí lưu kho bãi (không tính trị giá)</Description>
      <AmountVnd>500000</AmountVnd>
      <Currency>VND</Currency>
      <IncludedInCustomsValue>false</IncludedInCustomsValue>
    </Charge>
  </LocalCharges>
  <Lines>
    <Line>
      <LineNo>1</LineNo>
      <ItemCode>SP-001</ItemCode>
      <DescriptionRaw>Stainless steel bolt M8</DescriptionRaw>
      <StandardDescriptionVi>Bu lông thép không gỉ M8, mới 100%</StandardDescriptionVi>
      <Hs8Proposed>73181590</Hs8Proposed>
      <SelectedHs8>73181590</SelectedHs8>
      <OriginCountry>CN</OriginCountry>
      <Quantity>1000</Quantity>
      <Unit>PCE</Unit>
      <UnitPrice>0.5</UnitPrice>
      <InvoiceValue>500</InvoiceValue>
      <Currency>USD</Currency>
    </Line>
    <Line>
      <LineNo>2</LineNo>
      <ItemCode>SP-002</ItemCode>
      <DescriptionRaw>Rubber gasket</DescriptionRaw>
      <StandardDescriptionVi>Gioăng cao su chịu nhiệt, mới 100%</StandardDescriptionVi>
      <SelectedHs8>40169390</SelectedHs8>
      <OriginCountry>JP</OriginCountry>
      <Quantity>200</Quantity>
      <Unit>PCE</Unit>
      <UnitPrice>1.25</UnitPrice>
      <InvoiceValue>250</InvoiceValue>
      <Currency>USD</Currency>
    </Line>
  </Lines>
  <Warnings></Warnings>
</PortklarDeclaration>
"""


def test_read_portklar_xml_extracts_header_and_vietnamese_fields(tmp_path: Path) -> None:
    xml_path = tmp_path / "draft.xml"
    xml_path.write_text(SAMPLE_PORTKLAR_XML, encoding="utf-8")

    payload = read_portklar_xml(xml_path)

    assert isinstance(payload, AutofillPayload)
    assert payload.reference_no == "PKL-2026-0001"
    assert payload.direction == "IMPORT"
    assert payload.regime_code == "A11"
    assert payload.customs_office == "Chi cục Hải quan Cảng Sài Gòn KV I"
    assert payload.bill_of_lading_no is None
    assert payload.invoice_no == "INV-2026"
    assert payload.invoice_date is None
    assert payload.incoterms == "CIF"
    assert payload.currency == "USD"
    assert payload.exchange_rate == Decimal("25450.5")
    assert payload.total_packages is None
    assert payload.gross_weight is None
    assert payload.net_weight is None
    assert payload.local_charge_vnd == Decimal("1500000")
    assert payload.line_count == 2


def test_read_portklar_xml_rejects_invalid_root_or_corrupt_xml(tmp_path: Path) -> None:
    wrong_root = tmp_path / "wrong_root.xml"
    wrong_root.write_text('<?xml version="1.0" encoding="UTF-8"?><OtherRoot/>', encoding="utf-8")
    with pytest.raises(PortklarXmlReadError):
        read_portklar_xml(wrong_root)

    wrong_version = tmp_path / "wrong_version.xml"
    wrong_version.write_text(
        '<PortklarDeclaration version="2.0"><Header/></PortklarDeclaration>',
        encoding="utf-8",
    )
    with pytest.raises(PortklarXmlReadError):
        read_portklar_xml(wrong_version)

    corrupt = tmp_path / "corrupt.xml"
    corrupt.write_text("<PortklarDeclaration version='1.0'><Header>", encoding="utf-8")
    with pytest.raises(PortklarXmlReadError):
        read_portklar_xml(corrupt)

    missing = tmp_path / "does_not_exist.xml"
    with pytest.raises(PortklarXmlReadError):
        read_portklar_xml(missing)


def test_run_autofill_fills_header_fields_in_order_and_triggers_f6_excel_import(
    tmp_path: Path,
) -> None:
    xml_path = tmp_path / "draft.xml"
    xml_path.write_text(SAMPLE_PORTKLAR_XML, encoding="utf-8")
    excel_path = tmp_path / "DSH_Nhap.xlsx"
    excel_path.write_bytes(b"placeholder")

    driver = DryRunDriver()
    report = run_autofill(xml_path, excel_path, driver)

    assert report.reference_no == "PKL-2026-0001"
    assert report.direction == "IMPORT"
    assert report.regime_code == "A11"
    assert report.excel_imported is True
    assert report.excel_path == str(excel_path)
    assert report.line_count == 2

    assert driver.actions[0][0] == "connect"
    assert driver.actions[-1] == ("trigger_f6", "F6", str(excel_path))

    field_actions = [a for a in driver.actions if a[0] == "set_field"]
    control_ids_called = [a[1] for a in field_actions]
    expected_order = [
        spec.control_id
        for spec in ECUS_HEADER_FIELD_MAP
        if "IMPORT" in spec.directions and spec.control_id in control_ids_called
    ]
    assert control_ids_called == expected_order
    assert [(a[1], a[2]) for a in field_actions] == [
        ("txtSoThamChieu", "PKL-2026-0001"),
        ("txtMaLoaiHinh", "A11"),
        ("txtCoQuanHaiQuan", "Chi cục Hải quan Cảng Sài Gòn KV I"),
        ("txtSoHoaDon", "INV-2026"),
        ("cbDieuKienGiaoHang", "CIF"),
        ("cbMaTienTe", "USD"),
        ("txtTyGia", "25450.5"),
        ("txtKhoanDieuChinhCong", "1500000"),
    ]
    assert report.filled_fields["customs_office"] == "Chi cục Hải quan Cảng Sài Gòn KV I"
    assert report.filled_fields["local_charge_vnd"] == "1500000"


def test_read_portklar_xml_does_not_conflate_local_charge_invoice_with_commercial_invoice(
    tmp_path: Path,
) -> None:
    xml_without_header_invoice = SAMPLE_PORTKLAR_XML.replace(
        "    <InvoiceNo>INV-2026</InvoiceNo>\n", ""
    )
    xml_path = tmp_path / "no_header_inv.xml"
    xml_path.write_text(xml_without_header_invoice, encoding="utf-8")

    payload = read_portklar_xml(xml_path)
    assert payload.invoice_no is None
    assert payload.local_charge_vnd == Decimal("1500000")


def test_pywinauto_driver_rejects_missing_excel_before_sending_f6(tmp_path: Path) -> None:
    driver = PywinautoDriver()
    driver._window = object()  # simulate connected window without pywinauto
    missing_excel = tmp_path / "missing.xlsx"

    with pytest.raises(RuntimeError, match="not found"):
        driver.trigger_excel_import_f6(missing_excel)


def test_cli_dry_run_exits_0_and_prints_summary(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    xml_path = tmp_path / "draft.xml"
    xml_path.write_text(SAMPLE_PORTKLAR_XML, encoding="utf-8")
    excel_path = tmp_path / "DSH_Nhap.xlsx"
    excel_path.write_bytes(b"placeholder")

    exit_code = cli_main(
        ["--xml", str(xml_path), "--excel", str(excel_path), "--dry-run"]
    )
    captured = capsys.readouterr()

    assert exit_code == 0
    assert "PKL-2026-0001" in captured.out
    assert "A11" in captured.out
    assert "IMPORT" in captured.out
    assert "F6" in captured.out
    assert "set_field txtSoThamChieu -> PKL-2026-0001" in captured.out
    assert "set_field txtSoHoaDon -> INV-2026" in captured.out
    assert "set_field txtKhoanDieuChinhCong -> 1500000" in captured.out
