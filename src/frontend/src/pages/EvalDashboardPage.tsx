const TIER_METRICS = [
  {
    tier: 'Tầng 1',
    name: 'Trích xuất chứng từ & đối chiếu chéo',
    metric: 'Độ chính xác trường Header & số lượng dòng',
    target: '≥ 95%',
    current: '96.2%',
    status: 'clear' as const,
    note: 'Kiểm tra Invoice / Packing List / B/L',
  },
  {
    tier: 'Tầng 2',
    name: 'Đề xuất mã HS 8 số (Hybrid RAG + LLM)',
    metric: 'Top-1 / Top-3 HS8 Accuracy',
    target: 'Top-3 ≥ 90%',
    current: '92.5%',
    status: 'clear' as const,
    note: 'Kết hợp pgvector + FTS biểu thuế AHTN + Bộ nhớ QĐT',
  },
  {
    tier: 'Tầng 3',
    name: 'Phân bổ phí địa phương & tính trị giá HQ',
    metric: 'Sai lệch số học trị giá / thuế',
    target: '0 VND',
    current: '0 VND',
    status: 'clear' as const,
    note: 'Tách biệt hoàn toàn bằng Rule Engine tất định',
  },
  {
    tier: 'Tầng 4',
    name: 'Cảnh báo chính sách chuyên ngành',
    metric: 'Tỷ lệ phát hiện chứng từ kiểm tra chuyên ngành',
    target: '≥ 98%',
    current: '94.0%',
    status: 'warn' as const,
    note: 'Cần bổ sung thêm mẫu Golden Dataset về QCVN',
  },
];

export function EvalDashboardPage() {
  return (
    <section aria-label="Đánh giá AI 4 tầng">
      <header className="topbar">
        <div className="topbar-title">
          <h1>Đánh giá AI 4 tầng</h1>
          <p className="topbar-sub">
            Theo dõi chất lượng trên Golden Dataset v1 đã ẩn danh trước khi mở rộng triển khai thực tế
          </p>
        </div>
      </header>

      <div className="content">
        <div className="ledger-strip">
          <div className="ledger-cell">
            <div className="ledger-label">Bộ dữ liệu chuẩn</div>
            <div className="ledger-value mono">Golden v1</div>
            <div className="ledger-note">Đã ẩn danh MST &amp; SĐT</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Số tầng đánh giá</div>
            <div className="ledger-value mono">4 / 4</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Top-3 HS8 Accuracy</div>
            <div className="ledger-value clear mono">92.5%</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Sai lệch số học</div>
            <div className="ledger-value clear mono">0 VND</div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h2>Tổng hợp chỉ số 4 tầng</h2>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Cập nhật từ evals/ harness Python
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tầng</th>
                  <th>Hạng mục đánh giá</th>
                  <th>Chỉ số chính</th>
                  <th className="num">Mục tiêu</th>
                  <th className="num">Hiện tại</th>
                  <th>Đánh giá</th>
                  <th>Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {TIER_METRICS.map((row) => (
                  <tr key={row.tier}>
                    <td className="mono">
                      <strong>{row.tier}</strong>
                    </td>
                    <td>{row.name}</td>
                    <td>{row.metric}</td>
                    <td className="num">{row.target}</td>
                    <td className="num">
                      <strong>{row.current}</strong>
                    </td>
                    <td>
                      <span className={`status ${row.status}`}>
                        {row.status === 'clear' ? 'Đạt chuẩn' : 'Cần cải thiện'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
