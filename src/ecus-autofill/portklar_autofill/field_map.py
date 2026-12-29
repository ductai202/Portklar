"""Ordered ECUS5VNACCS Tab Thông tin chung field mapping."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class HeaderFieldSpec:
    """Maps an AutofillPayload field to an ECUS5VNACCS header UI control."""

    payload_field: str
    control_id: str
    label_vi: str
    directions: tuple[str, ...] = ("IMPORT", "EXPORT")


ECUS_HEADER_FIELD_MAP: tuple[HeaderFieldSpec, ...] = (
    HeaderFieldSpec(
        payload_field="reference_no",
        control_id="txtSoThamChieu",
        label_vi="Số tham chiếu nội bộ",
    ),
    HeaderFieldSpec(
        payload_field="regime_code",
        control_id="txtMaLoaiHinh",
        label_vi="Mã loại hình",
    ),
    HeaderFieldSpec(
        payload_field="customs_office",
        control_id="txtCoQuanHaiQuan",
        label_vi="Cơ quan Hải quan",
    ),
    HeaderFieldSpec(
        payload_field="bill_of_lading_no",
        control_id="txtSoVanDon",
        label_vi="Số vận đơn",
        directions=("IMPORT",),
    ),
    HeaderFieldSpec(
        payload_field="invoice_no",
        control_id="txtSoHoaDon",
        label_vi="Số hóa đơn thương mại",
    ),
    HeaderFieldSpec(
        payload_field="invoice_date",
        control_id="dtNgayHoaDon",
        label_vi="Ngày phát hành hóa đơn",
    ),
    HeaderFieldSpec(
        payload_field="incoterms",
        control_id="cbDieuKienGiaoHang",
        label_vi="Điều kiện giá hóa đơn (Incoterms)",
    ),
    HeaderFieldSpec(
        payload_field="currency",
        control_id="cbMaTienTe",
        label_vi="Mã đồng tiền hóa đơn",
    ),
    HeaderFieldSpec(
        payload_field="exchange_rate",
        control_id="txtTyGia",
        label_vi="Tỷ giá tính thuế",
    ),
    HeaderFieldSpec(
        payload_field="total_packages",
        control_id="txtSoLuongKien",
        label_vi="Số lượng kiện",
    ),
    HeaderFieldSpec(
        payload_field="gross_weight",
        control_id="txtTongTrongLuong",
        label_vi="Tổng trọng lượng hàng (Gross)",
    ),
    HeaderFieldSpec(
        payload_field="net_weight",
        control_id="txtTrongLuongTinh",
        label_vi="Trọng lượng tịnh (Net)",
    ),
    HeaderFieldSpec(
        payload_field="local_charge_vnd",
        control_id="txtKhoanDieuChinhCong",
        label_vi="Khoản điều chỉnh cộng (VND)",
        directions=("IMPORT",),
    ),
)


def get_header_field_map(direction: str) -> tuple[HeaderFieldSpec, ...]:
    """Return ordered header field mappings applicable to IMPORT or EXPORT."""
    normalized = direction.upper()
    return tuple(spec for spec in ECUS_HEADER_FIELD_MAP if normalized in spec.directions)
