import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { PortklarApiClient, type ClientItem } from './api/client';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { EvalDashboardPage } from './pages/EvalDashboardPage';
import { KnowledgeMemoryPage } from './pages/KnowledgeMemoryPage';
import { ReviewWorkspacePage } from './pages/ReviewWorkspacePage';
import { ShipmentsListPage } from './pages/ShipmentsListPage';
import { UploadShipmentPage } from './pages/UploadShipmentPage';
import { toFriendlyError } from './utils/friendlyErrors';

type ScreenId = 'review' | 'shipments' | 'upload' | 'memory' | 'eval' | 'admin';

const TOKEN_STORAGE_KEY = 'portklar_jwt_token';

const NAV_ITEMS: Array<{ id: ScreenId; label: string }> = [
  { id: 'review', label: 'Bàn duyệt nghiệp vụ' },
  { id: 'shipments', label: 'Danh sách lô hàng' },
  { id: 'upload', label: 'Tạo hồ sơ mới' },
  { id: 'memory', label: 'Bộ nhớ & Biểu thuế' },
  { id: 'eval', label: 'Đánh giá độ chính xác AI' },
];

export function App() {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const api = useMemo(() => new PortklarApiClient(undefined, token), [token]);

  const [activeScreen, setActiveScreen] = useState<ScreenId>('shipments');
  const [activeShipmentId, setActiveShipmentId] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setClients([]);
      setIsSuperAdmin(false);
      return;
    }
    let cancelled = false;
    api
      .listClients()
      .then((res) => {
        if (cancelled) return;
        setClients(res.clients);
        if (res.clients.length > 0 && !selectedClientId) {
          setSelectedClientId(res.clients[0].id);
        }
      })
      .catch(() => {
        // Keep UI usable even if clients fail to load temporarily
      });
    api
      .getAdminMe()
      .then((res) => {
        if (!cancelled) setIsSuperAdmin(Boolean(res.isSuperAdmin));
      })
      .catch(() => {
        if (!cancelled) setIsSuperAdmin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, token]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res =
        authMode === 'login'
          ? await api.login(email, password)
          : await api.register({ tenantName, email, password });
      try {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      } catch {
        // Ignore storage errors in restricted contexts
      }
      setToken(res.token);
    } catch (err) {
      setAuthError(
        toFriendlyError(
          err,
          authMode === 'login'
            ? 'Email hoặc mật khẩu chưa đúng. Vui lòng kiểm tra và thử lại.'
            : 'Chưa thể tạo tài khoản. Vui lòng kiểm tra thông tin và thử lại.',
        ),
      );
    } finally {
      setAuthBusy(false);
    }
  }

  function handleLogout() {
    try {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setToken(null);
    setActiveShipmentId(null);
  }

  function handleClientCreated(client: ClientItem) {
    setClients((prev) => [client, ...prev]);
    setSelectedClientId(client.id);
  }

  function openShipmentReview(shipmentId: string) {
    setActiveShipmentId(shipmentId);
    setActiveScreen('review');
  }

  if (!token) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: 'var(--bg-canvas)',
        }}
      >
        <div className="panel" style={{ width: '100%', maxWidth: 420 }}>
          <div className="panel-head" style={{ background: 'var(--brand-navy)', color: '#fff' }}>
            <h2 style={{ color: '#fff' }}>Portklar</h2>
            <span className="brand-env">Hải quan</span>
          </div>
          <div className="panel-body">
            <p style={{ marginTop: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
              Đăng nhập để kiểm tra chứng từ, gợi ý mã HS và xuất file nhập ECUS.
            </p>
            {authError && (
              <div className="banner banner-block" role="alert">
                <span>{authError}</span>
              </div>
            )}
            <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {authMode === 'register' && (
                <div className="field-row">
                  <label htmlFor="auth-tenant">Tên đại lý / công ty</label>
                  <input
                    id="auth-tenant"
                    className="input"
                    required
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                  />
                </div>
              )}
              <div className="field-row">
                <label htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  type="email"
                  className="input"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="field-row">
                <label htmlFor="auth-password">Mật khẩu</label>
                <input
                  id="auth-password"
                  type="password"
                  className="input"
                  required
                  minLength={authMode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={authBusy}>
                {authBusy
                  ? 'Đang xử lý...'
                  : authMode === 'login'
                    ? 'Đăng nhập'
                    : 'Tạo tài khoản đại lý'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
              >
                {authMode === 'login'
                  ? 'Chưa có tài khoản? Đăng ký mới'
                  : 'Đã có tài khoản? Đăng nhập'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="rail" aria-label="Điều hướng chính">
        <div className="rail-brand">
          <span className="brand-name">Portklar</span>
          <span className="brand-env">Hải quan</span>
        </div>

        <div className="rail-tenant">
          <label htmlFor="rail-client-select">Khách hàng đang làm việc</label>
          <select
            id="rail-client-select"
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
          >
            <option value="">Tất cả khách hàng</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <nav className="rail-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="nav-btn"
              aria-current={activeScreen === item.id ? 'page' : undefined}
              onClick={() => setActiveScreen(item.id)}
            >
              <span>{item.label}</span>
            </button>
          ))}
          {isSuperAdmin && (
            <button
              type="button"
              className="nav-btn"
              aria-current={activeScreen === 'admin' ? 'page' : undefined}
              onClick={() => setActiveScreen('admin')}
            >
              <span>Quản trị hệ thống</span>
            </button>
          )}
        </nav>

        <div className="rail-footer">
          <strong>Trợ lý chứng từ hải quan</strong>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#C5D2DF', paddingLeft: 0, marginTop: 4 }}
            onClick={handleLogout}
          >
            Đăng xuất
          </button>
        </div>
      </aside>

      <main className="workspace">
        {activeScreen === 'review' && (
          <ReviewWorkspacePage
            api={api}
            shipmentId={activeShipmentId}
            onNavigateToShipments={() => setActiveScreen('shipments')}
          />
        )}
        {activeScreen === 'shipments' && (
          <ShipmentsListPage
            api={api}
            selectedClientId={selectedClientId}
            onSelectShipment={openShipmentReview}
            onGoToUpload={() => setActiveScreen('upload')}
          />
        )}
        {activeScreen === 'upload' && (
          <UploadShipmentPage
            api={api}
            clients={clients}
            selectedClientId={selectedClientId}
            onClientCreated={handleClientCreated}
            onShipmentReady={openShipmentReview}
          />
        )}
        {activeScreen === 'memory' && (
          <KnowledgeMemoryPage
            api={api}
            clients={clients}
            selectedClientId={selectedClientId}
          />
        )}
        {activeScreen === 'eval' && <EvalDashboardPage />}
        {activeScreen === 'admin' && isSuperAdmin && <AdminDashboardPage api={api} />}
      </main>
    </div>
  );
}
