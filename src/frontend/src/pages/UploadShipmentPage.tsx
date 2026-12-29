import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import type { ClientItem, Direction, PortklarApiClient, RegimeCode } from '../api/client';
import {
  ArchiveSecurityError,
  unpackArchiveSafe,
  type UnpackedFile,
} from '../utils/archiveUnpacker';
import {
  friendlyFileType,
  toFriendlyArchiveError,
  toFriendlyError,
} from '../utils/friendlyErrors';

interface UploadShipmentPageProps {
  api: PortklarApiClient;
  clients: ClientItem[];
  selectedClientId?: string;
  onClientCreated?: (client: ClientItem) => void;
  onShipmentReady: (shipmentId: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UploadShipmentPage({
  api,
  clients,
  selectedClientId,
  onClientCreated,
  onShipmentReady,
}: UploadShipmentPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const [clientId, setClientId] = useState(selectedClientId || clients[0]?.id || '');
  const [newClientName, setNewClientName] = useState('');
  const [newClientTaxCode, setNewClientTaxCode] = useState('');
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [referenceNo, setReferenceNo] = useState('');
  const [direction, setDirection] = useState<Direction>('IMPORT');
  const [regimeCode, setRegimeCode] = useState<RegimeCode>('A11');
  const [incoterms, setIncoterms] = useState('CIF');
  const [currency, setCurrency] = useState('USD');

  const [queuedFiles, setQueuedFiles] = useState<UnpackedFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [xmlText, setXmlText] = useState('');

  useEffect(() => {
    if (selectedClientId) {
      setClientId(selectedClientId);
    } else if (!clientId && clients[0]?.id) {
      setClientId(clients[0].id);
    }
  }, [selectedClientId, clients]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, []);

  async function handleQuickCreateClient(e: FormEvent) {
    e.preventDefault();
    if (!newClientName.trim() || !newClientTaxCode.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { client } = await api.createClient({
        name: newClientName.trim(),
        taxCode: newClientTaxCode.trim(),
      });
      onClientCreated?.(client);
      setClientId(client.id);
      setNewClientName('');
      setNewClientTaxCode('');
      setShowCreateClient(false);
      setNotice(`Đã tạo khách hàng mới: ${client.name} (${client.taxCode}).`);
    } catch (err) {
      setError(
        toFriendlyError(err, 'Chưa tạo được khách hàng mới. Vui lòng kiểm tra lại tên và mã số thuế.'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function ingestFileList(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setNotice(null);

    const nextFiles: UnpackedFile[] = [];
    for (const file of Array.from(fileList)) {
      const buf = new Uint8Array(await file.arrayBuffer());
      if (file.name.toLowerCase().endsWith('.zip')) {
        try {
          const unpacked = await unpackArchiveSafe(buf, file.name, {
            maxDepth: 3,
            maxTotalBytes: 50_000_000,
          });
          nextFiles.push(...unpacked);
        } catch (err) {
          if (err instanceof ArchiveSecurityError) {
            setError(toFriendlyArchiveError(err.code, file.name));
            return;
          }
          setError(
            toFriendlyError(
              err,
              `Không mở được file nén "${file.name}". Vui lòng kiểm tra file .zip hoặc tải lên từng chứng từ riêng.`,
            ),
          );
          return;
        }
      } else {
        nextFiles.push({
          path: file.name,
          name: file.name,
          bytes: buf,
          sizeBytes: buf.byteLength,
          contentType: file.type || 'application/octet-stream',
        });
      }
    }

    setQueuedFiles((prev) => [...prev, ...nextFiles]);
    setNotice(`Đã nhận ${nextFiles.length} file chứng từ (đã tự động mở file nén .zip).`);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    void ingestFileList(e.dataTransfer.files);
  }

  async function handleCreateAndAnalyze() {
    const activeClientId = clientId || clients[0]?.id;
    if (!activeClientId) {
      setError('Vui lòng tạo hoặc chọn khách hàng trước khi tải chứng từ.');
      return;
    }
    if (!referenceNo.trim()) {
      setError('Vui lòng nhập số tham chiếu lô hàng.');
      return;
    }
    if (queuedFiles.length === 0) {
      setError('Vui lòng chọn ít nhất 1 chứng từ (PDF, Excel, ảnh hoặc tệp .zip).');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    setProgress({ percent: 15, message: 'Đang tạo lô hàng...' });

    try {
      const shipment = await api.createShipment({
        clientId: activeClientId,
        referenceNo: referenceNo.trim(),
        direction,
        regimeCode,
        incoterms,
        currency,
      });

      setProgress({ percent: 40, message: `Đang tải ${queuedFiles.length} chứng từ lên hệ thống...` });
      await api.uploadDocuments(shipment.id, queuedFiles);

      setProgress({ percent: 65, message: 'Đang đọc chứng từ và gợi ý mã HS...' });
      pollTimerRef.current = window.setInterval(() => {
        void api
          .getShipmentStatus(shipment.id)
          .then((statusRes) => {
            setProgress({
              percent: statusRes.percent || 65,
              message: statusRes.message || 'Đang phân tích chứng từ...',
            });
          })
          .catch(() => {
            // Transient polling errors do not abort the active analysis call
          });
      }, 1500);

      await api.analyzeShipment(shipment.id);

      const st = await api.getShipmentStatus(shipment.id);
      setProgress({ percent: st.percent || 100, message: st.message });
      onShipmentReady(shipment.id);
    } catch (err) {
      setError(
        toFriendlyError(err, 'Chưa hoàn tất được việc tạo hồ sơ và phân tích. Vui lòng thử lại.'),
      );
      setProgress(null);
    } finally {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      setBusy(false);
    }
  }

  async function handleImportXml() {
    const activeClientId = clientId || clients[0]?.id;
    if (!activeClientId) {
      setError('Vui lòng chọn khách hàng trước khi nhập XML.');
      return;
    }
    if (!xmlText.trim()) {
      setError('Vui lòng dán nội dung XML Portklar.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.importPortklarXml(activeClientId, xmlText);
      setNotice(`Đã nhập lô hàng từ XML (${res.lineCount} dòng hàng, ${res.warningCount} cảnh báo).`);
      onShipmentReady(res.shipmentId);
    } catch (err) {
      setError(
        toFriendlyError(
          err,
          'Chưa đọc được file Portklar (.xml). Vui lòng kiểm tra lại nội dung đã dán.',
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Tạo hồ sơ mới">
      <header className="topbar">
        <div className="topbar-title">
          <h1>Tạo hồ sơ mới</h1>
          <p className="topbar-sub">
            1. Chọn khách hàng → 2. Kéo thả file chứng từ / file .zip → 3. Bấm Phân tích
          </p>
        </div>
      </header>

      <div className="content">
        {error && (
          <div className="banner banner-block" role="alert">
            <strong>Lỗi xử lý</strong>
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="banner banner-clear" role="status">
            <span>{notice}</span>
          </div>
        )}

        <div className="panel">
          <div className="panel-head">
            <h2>1. Thông tin lô hàng</h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowCreateClient((prev) => !prev)}
            >
              {showCreateClient ? 'Đóng' : '+ Tạo khách hàng'}
            </button>
          </div>
          <div className="panel-body">
            {showCreateClient && (
              <form
                onSubmit={handleQuickCreateClient}
                className="filter-bar"
                style={{
                  padding: 12,
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: 'var(--radius-sm)',
                  marginBottom: 14,
                }}
              >
                <input
                  type="text"
                  className="input"
                  placeholder="Tên doanh nghiệp"
                  required
                  value={newClientName}
                  onChange={(e) => setNewClientName(e.target.value)}
                />
                <input
                  type="text"
                  className="input mono"
                  placeholder="Mã số thuế (MST)"
                  required
                  value={newClientTaxCode}
                  onChange={(e) => setNewClientTaxCode(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  Lưu khách hàng
                </button>
              </form>
            )}
            <div className="field-grid">
              <div className="field-row">
                <label htmlFor="upload-client">Khách hàng</label>
                <select
                  id="upload-client"
                  className="select"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  {clients.length === 0 && <option value="">Chưa có khách hàng</option>}
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.taxCode})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-row">
                <label htmlFor="upload-ref">Số tham chiếu lô hàng</label>
                <input
                  id="upload-ref"
                  className="input mono"
                  placeholder="VD: PK-2026-042"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                />
              </div>
              <div className="field-row">
                <label htmlFor="upload-direction">Chiều XNK</label>
                <select
                  id="upload-direction"
                  className="select"
                  value={direction}
                  onChange={(e) => {
                    const nextDir = e.target.value as Direction;
                    setDirection(nextDir);
                    setRegimeCode(nextDir === 'IMPORT' ? 'A11' : 'B11');
                  }}
                >
                  <option value="IMPORT">Nhập khẩu</option>
                  <option value="EXPORT">Xuất khẩu</option>
                </select>
              </div>
              <div className="field-row">
                <label htmlFor="upload-regime">Mã loại hình</label>
                <select
                  id="upload-regime"
                  className="select mono"
                  value={regimeCode}
                  onChange={(e) => setRegimeCode(e.target.value as RegimeCode)}
                >
                  {direction === 'IMPORT' ? (
                    <>
                      <option value="A11">A11 - Nhập kinh doanh tiêu dùng</option>
                      <option value="A12">A12 - Nhập kinh doanh sản xuất</option>
                    </>
                  ) : (
                    <option value="B11">B11 - Xuất kinh doanh</option>
                  )}
                </select>
              </div>
              <div className="field-row">
                <label htmlFor="upload-incoterms">Điều kiện giao hàng (Incoterms)</label>
                <input
                  id="upload-incoterms"
                  className="input mono"
                  value={incoterms}
                  onChange={(e) => setIncoterms(e.target.value.toUpperCase())}
                />
              </div>
              <div className="field-row">
                <label htmlFor="upload-currency">Tiền tệ</label>
                <input
                  id="upload-currency"
                  className="input mono"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h2>2. Kéo thả file chứng từ / file .zip</h2>
            {queuedFiles.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setQueuedFiles([])}
              >
                Xóa tất cả
              </button>
            )}
          </div>
          <div className="panel-body">
            <div
              className={`dropzone ${dragOver ? 'dragover' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
            >
              <strong>Kéo thả chứng từ hoặc file .zip vào đây</strong>
              <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>
                Hỗ trợ PDF, Excel, ảnh chụp và file .zip nén nhiều lớp (tối đa 50 MB, giữ nguyên tên file tiếng Việt)
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => void ingestFileList(e.target.files)}
              />
            </div>

            {queuedFiles.length > 0 && (
              <div className="table-wrap" style={{ marginTop: 14 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Tên file</th>
                      <th>Vị trí trong file nén</th>
                      <th>Định dạng</th>
                      <th className="num">Dung lượng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queuedFiles.map((f, idx) => (
                      <tr key={`${f.path}-${idx}`}>
                        <td>
                          <strong>{f.name}</strong>
                        </td>
                        <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                          {f.path}
                        </td>
                        <td style={{ fontSize: 12.5 }}>
                          {friendlyFileType(f.contentType, f.name)}
                        </td>
                        <td className="num">{formatBytes(f.sizeBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {progress && (
              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 13, marginBottom: 6, fontWeight: 500 }}>
                  {progress.message} ({progress.percent}%)
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
                </div>
              </div>
            )}

            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={handleCreateAndAnalyze}
              >
                {busy ? 'Đang xử lý...' : 'Tạo hồ sơ & Phân tích'}
              </button>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h2>Mở lại hồ sơ từ file Portklar (.xml)</h2>
          </div>
          <div className="panel-body">
            <p style={{ marginTop: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
              Không bắt buộc: dùng khi bạn muốn mở lại một hồ sơ đã lưu dưới dạng file Portklar (.xml).
            </p>
            <div className="field-row">
              <label htmlFor="xml-import-box">Nội dung file Portklar (.xml)</label>
              <textarea
                id="xml-import-box"
                className="textarea mono"
                rows={4}
                placeholder="Dán nội dung từ file .xml đã lưu..."
                value={xmlText}
                onChange={(e) => setXmlText(e.target.value)}
              />
            </div>
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleImportXml}
              >
                Mở hồ sơ từ file .xml
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
