const TIER_METRICS = [
  {
    tier: 'Bước 1',
    name: 'Đọc chứng từ & đối chiếu chéo',
    metric: 'Độ chính xác thông tin chung & số dòng hàng',
    target: '≥ 95%',
    current: '96.2%',
    status: 'clear' as const,
    note: 'Kiểm tra Hóa đơn thương mại, Packing List và Vận đơn (B/L)',
  },
  {
    tier: 'Bước 2',
    name: 'Gợi ý mã HS 8 số',
    metric: 'Tỷ lệ nằm trong 3 mã HS gợi ý đầu',
    target: '≥ 90%',
    current: '92.5%',
    status: 'clear' as const,
    note: 'Kết hợp Biểu thuế AHTN và lịch sử tờ khai đã thông quan',
  },
  {
    tier: 'Bước 3',
    name: 'Phân bổ phí & tính trị giá hải quan',
    metric: 'Sai lệch tiền thuế / trị giá',
    target: '0 VND',
    current: '0 VND',
    status: 'clear' as const,
    note: 'Tính toán bằng công thức cố định, không để AI tự cộng trừ',
  },
  {
    tier: 'Bước 4',
    name: 'Cảnh báo giấy phép chuyên ngành',
    metric: 'Tỷ lệ phát hiện mặt hàng cần kiểm tra',
    target: '≥ 98%',
    current: '94.0%',
    status: 'warn' as const,
    note: 'Cần bổ sung thêm hồ sơ mẫu về quy chuẩn kỹ thuật (QCVN)',
  },
];

export function EvalDashboardPage() {
  return (
    <section aria-label="Đánh giá độ chính xác AI">
      <header className="topbar">
        <div className="topbar-title">
          <h1>Đánh giá độ chính xác AI</h1>
          <p className="topbar-sub">
            Theo dõi mức độ chính xác của hệ thống trên bộ hồ sơ mẫu đã ẩn thông tin khách hàng
          </p>
        </div>
      </header>

      <div className="content">
        <div className="ledger-strip">
          <div className="ledger-cell">
            <div className="ledger-label">Hồ sơ kiểm tra mẫu</div>
            <div className="ledger-value mono">Bộ mẫu v1</div>
            <div className="ledger-note">Đã ẩn mã số thuế &amp; SĐT</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Hạng mục kiểm tra</div>
            <div className="ledger-value mono">4 / 4</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Gợi ý đúng mã HS (trong 3 mã)</div>
            <div className="ledger-value clear mono">92.5%</div>
          </div>
          <div className="ledger-cell">
            <div className="ledger-label">Sai lệch tiền thuế / trị giá</div>
            <div className="ledger-value clear mono">0 VND</div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h2>Kết quả kiểm tra theo từng bước</h2>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Cập nhật từ lần kiểm tra tự động gần nhất
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Bước</th>
                  <th>Hạng mục kiểm tra</th>
                  <th>Tiêu chí đo</th>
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
