import { useEffect, useState, type FormEvent } from 'react';
import type {
  ClientItem,
  MemoryEntry,
  PortklarApiClient,
  TariffLookupResponse,
} from '../api/client';

interface KnowledgeMemoryPageProps {
  api: PortklarApiClient;
  clients: ClientItem[];
  selectedClientId?: string;
}

export function KnowledgeMemoryPage({
  api,
  clients,
  selectedClientId,
}: KnowledgeMemoryPageProps) {
  const [hsQuery, setHsQuery] = useState('94054290');
  const [tariffResult, setTariffResult] = useState<TariffLookupResponse | null>(null);
  const [tariffError, setTariffError] = useState<string | null>(null);

  const [memoryQuery, setMemoryQuery] = useState('');
  const [memoryItems, setMemoryItems] = useState<MemoryEntry[]>([]);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importClientId, setImportClientId] = useState(selectedClientId || clients[0]?.id || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (selectedClientId) {
      setImportClientId(selectedClientId);
    }
  }, [selectedClientId]);

  async function loadMemory(q?: string) {
    setMemoryError(null);
    try {
      const res = await api.listMemory(q);
      setMemoryItems(res.items);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Không thể tải bộ nhớ khách hàng.');
    }
  }

  useEffect(() => {
    void loadMemory();
  }, [api]);

  async function handleLookupTariff(e: FormEvent) {
    e.preventDefault();
    setTariffError(null);
    setTariffResult(null);
    try {
      const res = await api.lookupTariff(hsQuery);
      setTariffResult(res);
    } catch (err) {
      setTariffError(err instanceof Error ? err.message : 'Không tìm thấy mã HS8.');
    }
  }

  async function handleImportEcus(file: File | null) {
    if (!file) return;
    setBusy(true);
    setImportNotice(null);
    setMemoryError(null);
    try {
      const res = await api.importEcusMemory(file, importClientId || undefined);
      setImportNotice(
        `Đã nhập ${res.imported} dòng lịch sử QĐT ECUS (${res.direction}, tờ khai ${res.declarationNo}).`,
      );
      await loadMemory(memoryQuery);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Nhập Excel QĐT ECUS thất bại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Bộ nhớ và Biểu thuế">
      <header className="topbar">
        <div className="topbar-title">
          <h1>Bộ nhớ &amp; Biểu thuế</h1>
          <p className="topbar-sub">
            Tra cứu Biểu thuế AHTN 8 số, chính sách quản lý chuyên ngành và nhập lịch sử tờ khai ECUS
          </p>
        </div>
      </header>

      <div className="content">
        {/* AHTN HS8 Lookup */}
        <div className="panel">
          <div className="panel-head">
            <h2>Tra cứu Biểu thuế AHTN (HS8)</h2>
          </div>
          <div className="panel-body">
            <form className="filter-bar" onSubmit={handleLookupTariff}>
              <input
                type="text"
                className="input mono input-search"
                placeholder="Nhập mã HS 8 số (vd: 94054290)"
                value={hsQuery}
                onChange={(e) => setHsQuery(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                Tra cứu HS8
              </button>
            </form>

            {tariffError && (
              <div className="banner banner-warn" role="alert">
                <span>{tariffError}</span>
              </div>
            )}

            {tariffResult && (
              <div>
                <div className="ledger-strip">
                  <div className="ledger-cell">
                    <div className="ledger-label">Mã HS8</div>
                    <div className="ledger-value mono">{tariffResult.item.hs8}</div>
                  </div>
                  <div className="ledger-cell">
                    <div className="ledger-label">Thuế MFN</div>
                    <div className="ledger-value mono">
                      {tariffResult.item.mfnRate ?? '—'}%
                    </div>
                  </div>
                  <div className="ledger-cell">
                    <div className="ledger-label">Thuế VAT</div>
                    <div className="ledger-value mono">
                      {tariffResult.item.vatRate ?? '—'}%
                    </div>
                  </div>
                  <div className="ledger-cell">
                    <div className="ledger-label">Phiên bản</div>
                    <div className="ledger-value mono">{tariffResult.item.versionYear}</div>
                  </div>
                </div>
                <p style={{ margin: '0 0 12px', fontWeight: 500 }}>
                  {tariffResult.item.descriptionVi}
                </p>
                {tariffResult.complianceRules.length > 0 && (
                  <div className="banner banner-warn">
                    <strong>Chính sách chuyên ngành ({tariffResult.complianceRules.length})</strong>
                    <ul>
                      {tariffResult.complianceRules.map((r) => (
                        <li key={r.id}>
                          <strong>{r.titleVi}:</strong> {r.requirementVi} ({r.legalBasis})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ECUS QDTQ Excel Importer */}
        <div className="panel">
          <div className="panel-head">
            <h2>Nhập lịch sử QĐT ECUS (Excel)</h2>
          </div>
          <div className="panel-body">
            {importNotice && (
              <div className="banner banner-clear" role="status">
                <span>{importNotice}</span>
              </div>
            )}
            {memoryError && (
              <div className="banner banner-block" role="alert">
                <span>{memoryError}</span>
              </div>
            )}
            <div className="filter-bar">
              <select
                className="select"
                value={importClientId}
                onChange={(e) => setImportClientId(e.target.value)}
              >
                <option value="">Áp dụng chung toàn đại lý</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.taxCode})
                  </option>
                ))}
              </select>
              <input
                type="file"
                accept=".xlsx,.xls"
                disabled={busy}
                onChange={(e) => void handleImportEcus(e.target.files?.[0] ?? null)}
              />
            </div>
          </div>
        </div>

        {/* Tenant Memory Table */}
        <div className="panel">
          <div className="panel-head">
            <h2>Bộ nhớ phân loại của khách hàng ({memoryItems.length})</h2>
            <form
              style={{ display: 'flex', gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                void loadMemory(memoryQuery);
              }}
            >
              <input
                type="search"
                className="input"
                placeholder="Tìm mô tả hàng hoặc HS8..."
                value={memoryQuery}
                onChange={(e) => setMemoryQuery(e.target.value)}
              />
              <button type="submit" className="btn btn-secondary btn-sm">
                Tìm kiếm
              </button>
            </form>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mô tả hàng hóa</th>
                  <th>Mã HS8</th>
                  <th>Xuất xứ</th>
                  <th>Nguồn dữ liệu</th>
                  <th>Số tờ khai</th>
                </tr>
              </thead>
              <tbody>
                {memoryItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ color: 'var(--ink-muted)' }}>
                      Chưa có dữ liệu bộ nhớ. Nhập Excel QĐT ECUS hoặc phê duyệt lô hàng để tích lũy.
                    </td>
                  </tr>
                ) : (
                  memoryItems.map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.productDescription}</td>
                      <td className="mono">
                        <strong>{entry.hs8}</strong>
                      </td>
                      <td className="mono">{entry.originCountry ?? '—'}</td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {entry.sourceType}
                      </td>
                      <td className="mono">{entry.declarationNo ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
