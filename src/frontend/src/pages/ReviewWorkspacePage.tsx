import { useEffect, useState } from 'react';
import {
  triggerBrowserDownload,
  type HsCandidate,
  type PortklarApiClient,
  type ShipmentDetailResponse,
  type ShipmentLineItem,
} from '../api/client';

interface ReviewWorkspacePageProps {
  api: PortklarApiClient;
  shipmentId: string | null;
  onNavigateToShipments?: () => void;
}

function formatVnd(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(Math.round(value));
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 }).format(value);
}

function getLineCandidates(line: ShipmentLineItem): HsCandidate[] {
  const raw = line.metadata?.top3Hs ?? line.metadata?.candidates ?? line.metadata?.top3;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.slice(0, 3);
  }
  const fallback: HsCandidate[] = [];
  if (line.hs8Proposed) {
    fallback.push({
      hs8: line.hs8Proposed,
      label: line.standardDescriptionVi ?? line.descriptionRaw,
      confidence: line.confidence ?? undefined,
      mfnRate: line.mfnRate,
      vatRate: line.vatRate,
    });
  }
  return fallback;
}

function statusMeta(status: string): { label: string; tone: 'clear' | 'warn' | 'block' | 'neutral' } {
  switch (status) {
    case 'APPROVED':
    case 'EXPORTED':
      return { label: status === 'APPROVED' ? 'Đã phê duyệt' : 'Đã xuất ECUS', tone: 'clear' };
    case 'READY_FOR_REVIEW':
      return { label: 'Sẵn sàng duyệt', tone: 'warn' };
    case 'PROCESSING':
      return { label: 'Đang phân tích', tone: 'warn' };
    default:
      return { label: status, tone: 'neutral' };
  }
}

export function ReviewWorkspacePage({
  api,
  shipmentId,
  onNavigateToShipments,
}: ReviewWorkspacePageProps) {
  const [detail, setDetail] = useState<ShipmentDetailResponse | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [editingDesc, setEditingDesc] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!shipmentId) {
      setDetail(null);
      setSelectedLineId(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotice(null);

    api
      .getShipmentDetail(shipmentId)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        const firstLine = res.lineItems[0] ?? null;
        setSelectedLineId(firstLine?.id ?? null);
        setEditingDesc(firstLine?.standardDescriptionVi ?? firstLine?.descriptionRaw ?? '');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Không thể tải chi tiết lô hàng.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, shipmentId]);

  const selectedLine =
    detail?.lineItems.find((line) => line.id === selectedLineId) ?? detail?.lineItems[0] ?? null;

  useEffect(() => {
    if (selectedLine) {
      setEditingDesc(selectedLine.standardDescriptionVi ?? selectedLine.descriptionRaw);
    }
  }, [selectedLine?.id]);

  async function handleCopyField(key: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      setNotice(`Giá trị để sao chép: ${value}`);
    }
  }

  async function handleSelectHs(line: ShipmentLineItem, hs8: string) {
    if (!detail) return;
    setBusyAction(`hs-${line.id}`);
    setError(null);
    setNotice(null);
    try {
      const { lineItem } = await api.updateLineItem(detail.shipment.id, line.id, {
        selectedHs8: hs8,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              lineItems: prev.lineItems.map((item) => (item.id === line.id ? lineItem : item)),
            }
          : prev,
      );
      setNotice(`Đã cập nhật mã HS dòng #${line.lineNo} thành ${hs8}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật mã HS.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveDescription(line: ShipmentLineItem) {
    if (!detail || !editingDesc.trim()) return;
    setBusyAction(`desc-${line.id}`);
    setError(null);
    setNotice(null);
    try {
      const { lineItem } = await api.updateLineItem(detail.shipment.id, line.id, {
        standardDescriptionVi: editingDesc.trim(),
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              lineItems: prev.lineItems.map((item) => (item.id === line.id ? lineItem : item)),
            }
          : prev,
      );
      setNotice(`Đã lưu mô tả chuẩn VNACCS cho dòng #${line.lineNo}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu mô tả hàng hóa.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleApprove() {
    if (!detail) return;
    setBusyAction('approve');
    setError(null);
    setNotice(null);
    try {
      const res = await api.approveShipment(detail.shipment.id);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              shipment: { ...prev.shipment, status: res.status },
            }
          : prev,
      );
      setNotice(
        `Đã phê duyệt lô hàng và ghi nhận ${res.learnedCount} dòng vào Bộ nhớ khách hàng.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Phê duyệt lô hàng thất bại.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportExcel() {
    if (!detail) return;
    setBusyAction('excel');
    setError(null);
    try {
      const file = await api.exportEcusExcel(detail.shipment.id);
      triggerBrowserDownload(file);
      setNotice(`Đã xuất tệp Excel ECUS: ${file.fileName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xuất Excel ECUS thất bại.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportXml() {
    if (!detail) return;
    setBusyAction('xml');
    setError(null);
    try {
      const file = await api.exportPortklarXml(detail.shipment.id);
      triggerBrowserDownload(file);
      setNotice(`Đã xuất tệp XML Portklar: ${file.fileName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xuất XML Portklar thất bại.');
    } finally {
      setBusyAction(null);
    }
  }

  if (!shipmentId) {
    return (
      <section aria-label="Bàn duyệt nghiệp vụ">
        <header className="topbar">
          <div className="topbar-title">
            <h1>Bàn duyệt nghiệp vụ</h1>
            <p className="topbar-sub">
              Chọn một lô hàng từ danh sách hoặc tạo lô mới để rà soát chứng từ và xuất ECUS
            </p>
          </div>
          {onNavigateToShipments && (
            <div className="topbar-actions">
              <button type="button" className="btn btn-primary" onClick={onNavigateToShipments}>
                Mở danh sách lô hàng
              </button>
            </div>
          )}
        </header>
        <div className="content">
          <div className="panel">
            <div className="panel-body">
              <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                Chưa có lô hàng nào được chọn. Hãy chọn lô từ màn hình{' '}
                <strong>Danh sách lô hàng</strong> hoặc tải bộ chứng từ mới.
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <section aria-label="Bàn duyệt nghiệp vụ">
        <header className="topbar">
          <div className="topbar-title">
            <h1>Bàn duyệt nghiệp vụ</h1>
            <p className="topbar-sub">Đang tải dữ liệu lô hàng...</p>
          </div>
        </header>
      </section>
    );
  }

  if (!detail) {
    return (
      <section aria-label="Bàn duyệt nghiệp vụ">
        <header className="topbar">
          <div className="topbar-title">
            <h1>Bàn duyệt nghiệp vụ</h1>
          </div>
        </header>
        <div className="content">
          {error && (
            <div className="banner banner-block" role="alert">
              <strong>Lỗi tải dữ liệu</strong>
              <span>{error}</span>
            </div>
          )}
        </div>
      </section>
    );
  }

  const { shipment, documents, lineItems, warnings } = detail;
  const unresolvedWarnings = warnings.filter((w) => !w.resolved);
  const blockerCount = unresolvedWarnings.filter((w) => w.severity === 'BLOCKER').length;
  const totalInvoiceValue = lineItems.reduce((sum, l) => sum + l.invoiceValue, 0);
  const totalAllocatedVnd = lineItems.reduce((sum, l) => sum + l.allocatedChargeVnd, 0);
  const localCharges = shipment.headerData.localCharges ?? [];
  const badge = statusMeta(shipment.status);

  const headerCopyFields = [
    { key: 'ref', label: 'Số tham chiếu', value: shipment.referenceNo },
    {
      key: 'regime',
      label: 'Chiều / Mã loại hình',
      value: `${shipment.direction === 'IMPORT' ? 'NHẬP' : 'XUẤT'} / ${shipment.regimeCode}`,
    },
    { key: 'incoterms', label: 'Điều kiện giao hàng', value: shipment.incoterms ?? '—' },
    {
      key: 'currency',
      label: 'Tiền tệ / Tỷ giá',
      value: shipment.exchangeRate
        ? `${shipment.currency} / ${formatVnd(shipment.exchangeRate)}`
        : shipment.currency,
    },
    {
      key: 'office',
      label: 'Chi cục hải quan',
      value: shipment.headerData.customsOffice ?? 'Chưa xác định',
    },
    {
      key: 'taxCode',
      label: 'Mã số thuế DN',
      value: shipment.headerData.taxCode ?? '—',
    },
  ];

  return (
    <section aria-label="Bàn duyệt nghiệp vụ">
      <header className="topbar">
        <div className="topbar-title">
          <h1>
            Bàn duyệt nghiệp vụ — <span className="mono">{shipment.referenceNo}</span>
          </h1>
          <p className="topbar-sub">
            {shipment.headerData.importerExporterName ?? 'Lô hàng thương mại'} · {documents.length}{' '}
            chứng từ ·{' '}
            <span className={`status ${badge.tone}`}>{badge.label}</span>
          </p>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busyAction !== null}
            onClick={handleExportXml}
          >
            Xuất XML Portklar
          </button>
          <button
            type="button"
            className="btn btn-navy"
            disabled={busyAction !== null}
            onClick={handleExportExcel}
          >
            Xuất Excel ECUS
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busyAction !== null || shipment.status === 'APPROVED'}
            onClick={handleApprove}
          >
            {shipment.status === 'APPROVED' ? 'Đã phê duyệt' : 'Phê duyệt & học bộ nhớ'}
          </button>
        </div>
      </header>

      <div className="content">
        {error && (
          <div className="banner banner-block" role="alert">
            <strong>Có lỗi xảy ra</strong>
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="banner banner-clear" role="status">
            <span>{notice}</span>
          </div>
        )}

        {/* Warning / Discrepancy Banner */}
        {unresolvedWarnings.length > 0 && (
          <div
            className={`banner ${blockerCount > 0 ? 'banner-block' : 'banner-warn'}`}
            role="alert"
          >
            <strong>
              Cảnh báo đối chiếu &amp; chính sách ({unresolvedWarnings.length} lưu ý
              {blockerCount > 0 ? `, ${blockerCount} vướng mắc cần xử lý` : ''})
            </strong>
            <ul>
              {unresolvedWarnings.map((w) => (
                <li key={w.id}>
                  <span className="mono">[{w.code}]</span> {w.messageVi}
                  {w.legalBasis ? ` (${w.legalBasis})` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Ledger Strip */}
        <div className="ledger-strip">
          <div className="ledger-cell">
            <div className="ledger-label">Số dòng hàng</div>
            <div className="ledger-value mono">{lineItems.length}</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Tổng trị giá hóa đơn</div>
            <div className="ledger-value mono">
              {formatNumber(totalInvoiceValue)} {shipment.currency}
            </div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Phí địa phương phân bổ (VND)</div>
            <div className="ledger-value mono">{formatVnd(totalAllocatedVnd)}</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Cảnh báo chưa xử lý</div>
            <div className={`ledger-value mono ${blockerCount > 0 ? 'block' : 'clear'}`}>
              {unresolvedWarnings.length}
            </div>
          </div>
        </div>

        {/* 1-Click Copy Header Card */}
        <div className="panel">
          <div className="panel-head">
            <h2>Thông tin Header (sao chép 1 chạm vào ECUS)</h2>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Nhấn nút Sao chép ở từng trường
            </span>
          </div>
          <div className="panel-body">
            <div className="header-copy-grid">
              {headerCopyFields.map((field) => (
                <div className="copy-card" key={field.key}>
                  <div>
                    <div className="copy-card-label">{field.label}</div>
                    <div className="copy-card-value">{field.value}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleCopyField(field.key, field.value)}
                  >
                    {copiedKey === field.key ? 'Đã chép' : 'Sao chép'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Local Charge Breakdown */}
        {localCharges.length > 0 && (
          <div className="panel">
            <div className="panel-head">
              <h2>Bảng phân bổ phí địa phương (Local Charges)</h2>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Loại phí</th>
                    <th>Phương thức phân bổ</th>
                    <th>Cộng vào trị giá HQ</th>
                    <th className="num">Số tiền (VND)</th>
                  </tr>
                </thead>
                <tbody>
                  {localCharges.map((ch, idx) => (
                    <tr key={`${ch.chargeType ?? ch.description ?? 'charge'}-${idx}`}>
                      <td className="mono">{ch.description ?? ch.chargeType ?? '—'}</td>
                      <td>{ch.allocationMethod ?? 'VALUE'}</td>
                      <td>{ch.includedInCustomsValue !== false ? 'Có' : 'Không'}</td>
                      <td className="num">{formatVnd(ch.amountVnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Line Items Table + Right HS Switcher Rail */}
        <div className="review-grid">
          <div className="panel">
            <div className="panel-head">
              <h2>Danh sách dòng hàng ({lineItems.length})</h2>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                Chọn một dòng để sửa mô tả VNACCS và đổi mã HS Top-3
              </span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Mô tả chuẩn VNACCS</th>
                    <th>HS8 đang chọn</th>
                    <th>Xuất xứ</th>
                    <th className="num">SL</th>
                    <th className="num">Trị giá</th>
                    <th className="num">Phí phân bổ</th>
                  </tr>
                </thead>
                <tbody>
                  {lineItems.map((line) => (
                    <tr
                      key={line.id}
                      className={`clickable ${selectedLine?.id === line.id ? 'selected-row' : ''}`}
                      onClick={() => setSelectedLineId(line.id)}
                    >
                      <td className="mono">{line.lineNo}</td>
                      <td>
                        <div style={{ fontWeight: 500 }}>
                          {line.standardDescriptionVi ?? line.descriptionRaw}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          Gốc: {line.descriptionRaw}
                        </div>
                      </td>
                      <td className="mono">
                        <strong>{line.selectedHs8 ?? line.hs8Proposed ?? '—'}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          MFN {line.mfnRate ?? '—'}% · VAT {line.vatRate ?? '—'}%
                        </div>
                      </td>
                      <td className="mono">{line.originCountry ?? '—'}</td>
                      <td className="num">
                        {formatNumber(line.quantity)} {line.unit ?? ''}
                      </td>
                      <td className="num">
                        {formatNumber(line.invoiceValue)} {line.currency}
                      </td>
                      <td className="num">{formatVnd(line.allocatedChargeVnd)}</td>
                    </tr>
                  ))}
                  {lineItems.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ color: 'var(--ink-muted)' }}>
                        Chưa có dòng hàng nào. Hãy chạy phân tích AI hoặc nhập tệp XML Portklar.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <aside className="panel" aria-label="Chi tiết dòng hàng">
            <div className="panel-head">
              <h2>{selectedLine ? `Dòng hàng #${selectedLine.lineNo}` : 'Chi tiết dòng hàng'}</h2>
            </div>
            <div className="panel-body">
              {selectedLine ? (
                <>
                  <div className="field-row" style={{ marginBottom: 14 }}>
                    <label htmlFor="vnaccs-desc-input">Mô tả chuẩn VNACCS</label>
                    <textarea
                      id="vnaccs-desc-input"
                      className="textarea"
                      value={editingDesc}
                      onChange={(e) => setEditingDesc(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busyAction !== null}
                      onClick={() => handleSaveDescription(selectedLine)}
                      style={{ alignSelf: 'flex-start', marginTop: 4 }}
                    >
                      Lưu mô tả VNACCS
                    </button>
                  </div>

                  <div style={{ marginBottom: 14 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--ink-muted)',
                        marginBottom: 8,
                      }}
                    >
                      Ứng viên mã HS Top-3 (nhấn để chọn)
                    </div>
                    <div className="candidate-list">
                      {getLineCandidates(selectedLine).map((cand) => {
                        const isSelected = selectedLine.selectedHs8 === cand.hs8;
                        return (
                          <button
                            key={cand.hs8}
                            type="button"
                            className={`candidate-btn ${isSelected ? 'active' : ''}`}
                            disabled={busyAction !== null}
                            onClick={() => handleSelectHs(selectedLine, cand.hs8)}
                          >
                            <div className="candidate-top">
                              <span>{cand.hs8}</span>
                              {cand.confidence !== undefined && (
                                <span>{Math.round(cand.confidence * 100)}%</span>
                              )}
                            </div>
                            <div className="candidate-desc">
                              {cand.label ?? cand.descriptionVi ?? cand.reason ?? 'Ứng viên phân loại HS'}
                            </div>
                            <div className="candidate-meta">
                              MFN {cand.mfnRate ?? '—'}% · VAT {cand.vatRate ?? '—'}%
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedLine.rationale && (
                    <div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--ink-muted)',
                          marginBottom: 4,
                        }}
                      >
                        Căn cứ phân loại
                      </div>
                      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {selectedLine.rationale}
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                  Chọn một dòng hàng trong bảng để xem chi tiết.
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
