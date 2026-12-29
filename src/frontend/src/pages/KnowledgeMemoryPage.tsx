import { useEffect, useState, type FormEvent } from 'react';
import type {
  ClientItem,
  MemoryEntry,
  PortklarApiClient,
  TariffLookupResponse,
} from '../api/client';
import { toFriendlyError } from '../utils/friendlyErrors';

function memorySourceLabel(sourceType: string): string {
  switch (sourceType.toUpperCase()) {
    case 'ECUS_IMPORT':
    case 'ECUS_QDTQ':
    case 'ECUS':
      return 'Nhập từ Excel ECUS';
    case 'APPROVED_SHIPMENT':
    case 'SHIPMENT_APPROVED':
      return 'Từ hồ sơ đã duyệt';
    case 'MANUAL':
      return 'Nhập thủ công';
    default:
      return sourceType;
  }
}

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
      setMemoryError(
        toFriendlyError(err, 'Không tải được lịch sử phân loại của khách hàng. Vui lòng thử lại.'),
      );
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
      setTariffError(
        toFriendlyError(err, 'Không tìm thấy mã HS 8 số này trong biểu thuế. Vui lòng kiểm tra lại.'),
      );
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
        `Đã lưu ${res.imported} dòng lịch sử tờ khai ECUS (${res.direction === 'IMPORT' ? 'Nhập khẩu' : 'Xuất khẩu'}, số tờ khai ${res.declarationNo}).`,
      );
      await loadMemory(memoryQuery);
    } catch (err) {
      setMemoryError(
        toFriendlyError(
          err,
          'Chưa đọc được file Excel ECUS. Vui lòng kiểm tra đúng định dạng .xlsx hoặc .xls xuất từ ECUS.',
        ),
      );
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
            <h2>Tra cứu Biểu thuế AHTN (mã HS 8 số)</h2>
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
                Tra cứu mã HS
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
                    <div className="ledger-label">Mã HS 8 số</div>
                    <div className="ledger-value mono">{tariffResult.item.hs8}</div>
                  </div>
                  <div className="ledger-cell">
                    <div className="ledger-label">Thuế NK ưu đãi (MFN)</div>
                    <div className="ledger-value mono">
                      {tariffResult.item.mfnRate ?? '—'}%
                    </div>
                  </div>
                  <div className="ledger-cell">
                    <div className="ledger-label">Thuế GTGT (VAT)</div>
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
            <h2>Nhập lịch sử tờ khai ECUS (file Excel)</h2>
          </div>
          <div className="panel-body">
            <p style={{ marginTop: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
              Tải lên file Excel xuất từ phần mềm ECUS (tờ khai đã thông quan) để hệ thống ghi nhớ cách áp mã HS cho từng khách hàng.
            </p>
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

        {/* Customer Classification History Table */}
        <div className="panel">
          <div className="panel-head">
            <h2>Lịch sử phân loại mã HS của khách hàng ({memoryItems.length})</h2>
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
                placeholder="Tìm tên hàng hoặc mã HS..."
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
                  <th>Mã HS</th>
                  <th>Xuất xứ</th>
                  <th>Nguồn dữ liệu</th>
                  <th>Số tờ khai</th>
                </tr>
              </thead>
              <tbody>
                {memoryItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ color: 'var(--ink-muted)' }}>
                      Chưa có lịch sử phân loại nào. Tải file Excel tờ khai ECUS hoặc phê duyệt hồ sơ để hệ thống tự ghi nhớ.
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
                      <td style={{ fontSize: 12.5 }}>
                        {memorySourceLabel(entry.sourceType)}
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
