import { useEffect, useMemo, useState } from 'react';
import type { PortklarApiClient, Shipment } from '../api/client';
import { toFriendlyError } from '../utils/friendlyErrors';

interface ShipmentsListPageProps {
  api: PortklarApiClient;
  selectedClientId?: string;
  onSelectShipment: (shipmentId: string) => void;
  onGoToUpload: () => void;
}

function statusLabel(status: Shipment['status']): {
  label: string;
  tone: 'clear' | 'warn' | 'block' | 'neutral';
} {
  switch (status) {
    case 'APPROVED':
      return { label: 'Đã phê duyệt', tone: 'clear' };
    case 'EXPORTED':
      return { label: 'Đã xuất ECUS', tone: 'clear' };
    case 'READY_FOR_REVIEW':
      return { label: 'Sẵn sàng duyệt', tone: 'warn' };
    case 'PROCESSING':
      return { label: 'Đang phân tích', tone: 'warn' };
    case 'UPLOADED':
      return { label: 'Đã tải chứng từ', tone: 'neutral' };
    default:
      return { label: 'Nháp', tone: 'neutral' };
  }
}

export function ShipmentsListPage({
  api,
  selectedClientId,
  onSelectShipment,
  onGoToUpload,
}: ShipmentsListPageProps) {
  const [items, setItems] = useState<Shipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dirFilter, setDirFilter] = useState<'ALL' | 'IMPORT' | 'EXPORT'>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listShipments()
      .then((res) => {
        if (!cancelled) setItems(res.items);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            toFriendlyError(err, 'Không tải được danh sách lô hàng. Vui lòng thử lại sau.'),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedClientId && item.clientId !== selectedClientId) return false;
      if (dirFilter !== 'ALL' && item.direction !== dirFilter) return false;
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (q) {
        const hay = `${item.referenceNo} ${item.regimeCode} ${item.headerData.importerExporterName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedClientId, search, dirFilter, statusFilter]);

  const readyCount = filtered.filter((s) => s.status === 'READY_FOR_REVIEW').length;
  const approvedCount = filtered.filter(
    (s) => s.status === 'APPROVED' || s.status === 'EXPORTED',
  ).length;

  return (
    <section aria-label="Danh sách lô hàng">
      <header className="topbar">
        <div className="topbar-title">
          <h1>Danh sách lô hàng</h1>
          <p className="topbar-sub">
            Theo dõi tiến độ phân tích chứng từ, đối chiếu nghiệp vụ và trạng thái xuất ECUS
          </p>
        </div>
        <div className="topbar-actions">
          <button type="button" className="btn btn-primary" onClick={onGoToUpload}>
            Tạo hồ sơ mới
          </button>
        </div>
      </header>

      <div className="content">
        {error && (
          <div className="banner banner-block" role="alert">
            <strong>Lỗi tải danh sách</strong>
            <span>{error}</span>
          </div>
        )}

        <div className="filter-bar">
          <input
            type="search"
            className="input input-search"
            placeholder="Tìm số tham chiếu, loại hình, tên doanh nghiệp..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="select"
            value={dirFilter}
            onChange={(e) => setDirFilter(e.target.value as 'ALL' | 'IMPORT' | 'EXPORT')}
          >
            <option value="ALL">Tất cả chiều XNK</option>
            <option value="IMPORT">Nhập khẩu (A11/A12)</option>
            <option value="EXPORT">Xuất khẩu (B11)</option>
          </select>
          <select
            className="select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="READY_FOR_REVIEW">Sẵn sàng duyệt</option>
            <option value="APPROVED">Đã phê duyệt</option>
            <option value="EXPORTED">Đã xuất ECUS</option>
            <option value="PROCESSING">Đang phân tích</option>
            <option value="UPLOADED">Đã tải chứng từ</option>
          </select>
        </div>

        <div className="ledger-strip">
          <div className="ledger-cell">
            <div className="ledger-label">Lô hàng đang hiển thị</div>
            <div className="ledger-value mono">{filtered.length}</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Cần duyệt nghiệp vụ</div>
            <div className="ledger-value warn mono">{readyCount}</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Đã duyệt / xuất ECUS</div>
            <div className="ledger-value clear mono">{approvedCount}</div>
          </div>
        </div>

        <div className="panel">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Số tham chiếu</th>
                  <th>Chiều / Loại hình</th>
                  <th>Giao hàng / Tiền tệ</th>
                  <th>Tiến độ</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--ink-muted)' }}>
                      Đang tải danh sách lô hàng...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--ink-muted)' }}>
                      Chưa có lô hàng phù hợp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  filtered.map((item) => {
                    const st = statusLabel(item.status);
                    return (
                      <tr key={item.id} className="clickable" onClick={() => onSelectShipment(item.id)}>
                        <td className="mono">
                          <strong>{item.referenceNo}</strong>
                        </td>
                        <td>
                          {item.direction === 'IMPORT' ? 'Nhập khẩu' : 'Xuất khẩu'} ·{' '}
                          <span className="mono">{item.regimeCode}</span>
                        </td>
                        <td className="mono">
                          {item.incoterms ?? '—'} · {item.currency}
                        </td>
                        <td className="mono">{item.progressPct}%</td>
                        <td>
                          <span className={`status ${st.tone}`}>{st.label}</span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectShipment(item.id);
                            }}
                          >
                            Mở bàn duyệt
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
