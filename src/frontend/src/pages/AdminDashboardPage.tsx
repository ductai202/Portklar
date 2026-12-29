import { useEffect, useState } from 'react';
import type {
  AdminAiProvidersState,
  AdminOverview,
  AdminProviderCheckResult,
  AdminRuleRow,
  AdminShipmentRow,
  AdminTenantRow,
  PortklarApiClient,
} from '../api/client';
import { toFriendlyError } from '../utils/friendlyErrors';

interface AdminDashboardPageProps {
  api: PortklarApiClient;
}

const PROVIDER_LABELS: Record<'openai' | 'anthropic' | 'gemini', string> = {
  openai: 'OpenAI (GPT-4.1 mini / 4.1)',
  anthropic: 'Claude (Haiku 4.5 / Sonnet 4.5)',
  gemini: 'Google Gemini (2.5 Flash / Pro)',
};

const PROVIDER_KEYS: Array<'openai' | 'anthropic' | 'gemini'> = ['openai', 'anthropic', 'gemini'];

export function AdminDashboardPage({ api }: AdminDashboardPageProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [tenants, setTenants] = useState<AdminTenantRow[]>([]);
  const [shipments, setShipments] = useState<AdminShipmentRow[]>([]);
  const [rules, setRules] = useState<AdminRuleRow[]>([]);
  const [aiState, setAiState] = useState<AdminAiProvidersState | null>(null);
  const [providerChecks, setProviderChecks] = useState<Record<string, AdminProviderCheckResult>>({});
  const [checkingAi, setCheckingAi] = useState(false);
  const [switchingAi, setSwitchingAi] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [ov, tn, sh, rl, ai] = await Promise.all([
        api.getAdminOverview(),
        api.getAdminTenants(),
        api.getAdminShipments(),
        api.getAdminRules(),
        api.getAdminAiProviders(),
      ]);
      setOverview(ov);
      setTenants(tn.tenants);
      setShipments(sh.shipments);
      setRules(rl.rules);
      setAiState(ai);
    } catch (err) {
      setError(toFriendlyError(err, 'Không thể tải dữ liệu quản trị hệ thống.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [api]);

  async function handleCheckAi() {
    setCheckingAi(true);
    setError(null);
    try {
      const res = await api.checkAdminAiProviders();
      const map: Record<string, AdminProviderCheckResult> = {};
      for (const item of res.results) {
        map[item.provider] = item;
      }
      setProviderChecks(map);
    } catch (err) {
      setError(toFriendlyError(err, 'Không thể kiểm tra trạng thái các hãng AI.'));
    } finally {
      setCheckingAi(false);
    }
  }

  async function handleSwitchAi(provider: 'openai' | 'anthropic' | 'gemini') {
    setSwitchingAi(provider);
    setError(null);
    setNotice(null);
    try {
      const res = await api.switchAdminAiProvider(provider);
      setAiState((prev) =>
        prev ? { ...prev, activeProvider: res.activeProvider, source: res.source } : prev,
      );
      setNotice(`Đã chuyển toàn hệ thống sang dùng ${PROVIDER_LABELS[provider]}.`);
    } catch (err) {
      setError(toFriendlyError(err, 'Không thể chuyển hãng AI.'));
    } finally {
      setSwitchingAi(null);
    }
  }

  async function handleToggleRule(rule: AdminRuleRow) {
    setTogglingId(rule.id);
    setError(null);
    try {
      const res = await api.toggleAdminRule(rule.id, !rule.active);
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, active: res.rule.active } : r)),
      );
    } catch (err) {
      setError(toFriendlyError(err, 'Không thể cập nhật trạng thái quy tắc.'));
    } finally {
      setTogglingId(null);
    }
  }

  function renderStatusBadge(p: 'openai' | 'anthropic' | 'gemini') {
    const check = providerChecks[p];
    if (!check) {
      return aiState?.configured[p] ? 'Đã cấu hình key' : 'Chưa gắn key';
    }
    if (check.status === 'ok') return `Sẵn sàng (${check.latencyMs ?? 0}ms)`;
    if (check.status === 'limit_reached') return 'Chạm giới hạn / hết quota (429)';
    if (check.status === 'not_configured') return 'Chưa gắn key';
    return `Lỗi (${check.httpStatus ?? 'kết nối'})`;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <header className="page-header">
        <div>
          <h1 className="page-title">Quản trị hệ thống</h1>
          <p className="page-subtitle">
            Theo dõi toàn bộ đại lý, lô hàng, cảnh báo, kiểm tra quota AI và bật/tắt quy tắc kiểm tra chuyên ngành.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void loadAll()} disabled={loading}>
          {loading ? 'Đang tải...' : 'Làm mới dữ liệu'}
        </button>
      </header>

      {error && (
        <div className="banner banner-danger" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="banner banner-success" role="status">
          <span>{notice}</span>
        </div>
      )}

      <section className="card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
              Nhà cung cấp AI đang dùng (áp dụng cho toàn hệ thống)
            </h2>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '4px 0 0' }}>
              Chuyển đổi tức thì không cần deploy lại. Các hãng không trả số dư tiền $ qua API key thường, bấm kiểm tra để xem trạng thái &amp; limit trực tiếp.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void handleCheckAi()}
            disabled={checkingAi}
          >
            {checkingAi ? 'Đang kiểm tra...' : 'Kiểm tra kết nối & limit'}
          </button>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Nhà cung cấp</th>
                <th>Trạng thái</th>
                <th>Chi tiết gần nhất</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {PROVIDER_KEYS.map((p) => {
                const isActive = aiState?.activeProvider === p;
                const check = providerChecks[p];
                return (
                  <tr key={p}>
                    <td style={{ fontWeight: 600 }}>
                      {PROVIDER_LABELS[p]}{' '}
                      {isActive && <span className="badge badge-success">Đang dùng</span>}
                    </td>
                    <td>{renderStatusBadge(p)}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', maxWidth: 320 }}>
                      {check ? check.message : 'Bấm "Kiểm tra kết nối & limit" để ping trực tiếp.'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isActive || !aiState?.configured[p] || switchingAi !== null}
                        onClick={() => void handleSwitchAi(p)}
                      >
                        {isActive
                          ? 'Đang kích hoạt'
                          : switchingAi === p
                            ? 'Đang chuyển...'
                            : 'Chuyển sang hãng này'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {overview && (
        <section
          className="kpi-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12,
          }}
        >
          {[
            { label: 'Đại lý đăng ký', value: overview.tenants },
            { label: 'Tài khoản người dùng', value: overview.users },
            { label: 'Khách hàng ủy thác', value: overview.clients },
            { label: 'Tổng lô hàng', value: overview.shipments },
            { label: 'Dòng hàng đã xử lý', value: overview.lineItems },
            { label: 'Cảnh báo đã phát hiện', value: overview.warnings },
            { label: 'Bộ nhớ lịch sử', value: overview.memoryEntries },
            { label: 'Mã HS biểu thuế', value: overview.tariffs },
          ].map((item) => (
            <div key={item.label} className="card" style={{ padding: 14 }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{item.label}</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                {item.value}
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card" style={{ padding: 16 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
          Danh sách đại lý ({tenants.length})
        </h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Tên đại lý</th>
                <th>Mã số thuế</th>
                <th>Người dùng</th>
                <th>Khách hàng</th>
                <th>Lô hàng</th>
                <th>Ngày tạo</th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontWeight: 600 }}>{t.name}</td>
                  <td className="mono">{t.taxCode ?? '—'}</td>
                  <td className="mono">{t.userCount}</td>
                  <td className="mono">{t.clientCount}</td>
                  <td className="mono">{t.shipmentCount}</td>
                  <td className="mono">{new Date(t.createdAt).toLocaleDateString('vi-VN')}</td>
                </tr>
              ))}
              {!loading && tenants.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    Chưa có đại lý nào đăng ký.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" style={{ padding: 16 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
          Lô hàng gần đây của toàn hệ thống ({shipments.length})
        </h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Mã lô</th>
                <th>Đại lý</th>
                <th>Khách hàng</th>
                <th>Chiều / Loại hình</th>
                <th>Dòng / Cảnh báo</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {shipments.map((s) => (
                <tr key={s.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {s.referenceNo}
                  </td>
                  <td>{s.tenantName}</td>
                  <td>{s.clientName}</td>
                  <td className="mono">
                    {s.direction === 'IMPORT' ? 'Nhập' : 'Xuất'} / {s.regimeCode ?? '—'}
                  </td>
                  <td className="mono">
                    {s.lineCount} dòng · {s.warningCount} cảnh báo
                  </td>
                  <td>
                    <span className="badge">{s.status}</span>
                  </td>
                </tr>
              ))}
              {!loading && shipments.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    Chưa có lô hàng nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" style={{ padding: 16 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
          Quy tắc kiểm tra chuyên ngành ({rules.length})
        </h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Đầu mã HS</th>
                <th>Quy tắc</th>
                <th>Căn cứ</th>
                <th>Mức độ</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {r.hsPrefix}
                  </td>
                  <td>{r.titleVi}</td>
                  <td>{r.legalBasis}</td>
                  <td>
                    <span className="badge">{r.severity}</span>
                  </td>
                  <td>{r.active ? 'Đang bật' : 'Đã tắt'}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={togglingId === r.id}
                      onClick={() => void handleToggleRule(r)}
                    >
                      {togglingId === r.id ? 'Đang lưu...' : r.active ? 'Tắt' : 'Bật'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
