# Portklar

**Portklar** là bàn phân tích nghiệp vụ tiền khai báo hải quan ứng dụng AI dành cho đại lý hải quan và doanh nghiệp xuất nhập khẩu tại Việt Nam (tối ưu cho **nhập/xuất kinh doanh `A11`, `A12`, `B11`** và xuất dữ liệu tương thích **ECUS5VNACCS**).

- **Web App (Live):** https://portklar.pages.dev
- **API Backend:** Cloudflare Workers (`src/worker/`)

## Tính năng nổi bật

- **Tiếp nhận chứng từ đa định dạng & lọc nhiễu tự động**: Kéo thả nguyên bộ hồ sơ hoặc file `.zip` (giải nén an toàn ngay trên trình duyệt); tự phân nhóm chứng từ hàng hóa (`Invoice`, `Packing List`, `B/L`, `C/O`), hóa đơn phí địa phương/VAT (`1C26TYY`) và loại bỏ chứng từ sau thông quan.
- **Đề xuất 3 quyết định khó nhất trước khi khai**:
  1. **Tên hàng tiếng Việt chuẩn hải quan** (đầy đủ mô tả, model/ký hiệu, thông số kỹ thuật, tình trạng hàng).
  2. **Top 3 mã HS 8 số (AHTN Việt Nam)** kèm độ tự tin, căn cứ và đối chiếu trực tiếp với biểu thuế.
  3. **Mã loại hình XNK** (`A11`, `A12`, `B11`).
- **Kiểm tra chéo & cảnh báo chuyên ngành tất định**: Tự kiểm tra trọng lượng, lệch tổng hóa đơn, phân bổ phí địa phương/VAT vào trị giá tính thuế, xác thực 100% mã HS8 tồn tại trong biểu thuế (chống AI bịa mã) và cảnh báo kiểm tra chuyên ngành (`QCVN 19`, `NĐ 43`, `QĐ 18`…).
- **Xuất file linh hoạt**:
  - **Excel nhập danh sách hàng ECUS5VNACCS** (chuẩn 25 cột Nhập `A..Y` / 15 cột Xuất `A..O`, không tách 50 dòng).
  - **Portklar Open XML** (`<PortklarDeclaration version="1.0">`) — chuẩn mở không mã hóa để lưu trữ và trao đổi giữa các máy dùng Portklar.
  - **Windows ECUS Autofill Helper** (`src/ecus-autofill/`) — hỗ trợ điền nhanh Tab *Thông tin chung* qua Windows UI Automation và gọi `F6` nạp Excel.
- **Quản trị hệ thống (Super Admin Console)**: Tab **Quản trị hệ thống** bảo vệ theo danh sách email `SUPER_ADMIN_EMAILS`, theo dõi toàn bộ đại lý, khách hàng, lô hàng, cảnh báo và bật/tắt quy tắc chuyên ngành trực tiếp.

## Kiến trúc hệ thống ($0/tháng hạ tầng)

| Thành phần | Công nghệ | Thư mục |
|---|---|---|
| **Web Frontend** | React 19 + Vite 6 + TypeScript (Cloudflare Pages) | `src/frontend/` |
| **API & AI Orchestrator** | TypeScript + Hono (Cloudflare Workers) | `src/worker/` |
| **Database & Vector Search** | Neon PostgreSQL 16 + `pgvector` (768 dims) | `src/worker/src/db/schema.sql` |
| **Object Storage** | Cloudflare R2 (`portklar-documents`) | — |
| **AI Providers** | OpenAI / Anthropic Claude / Google Gemini (`AI_PROVIDER`) | `src/worker/src/modules/ai/` |
| **Eval Harness (4 tầng)** | Python `pytest` + bộ dữ liệu mẫu đã ẩn danh | `src/eval-harness/` |
| **ECUS Autofill Helper** | Python Windows UI Automation (`pywinauto`) | `src/ecus-autofill/` |

## Chạy cục bộ & Kiểm thử

```bash
# Cài đặt dependencies
npm install

# Chạy test & kiểm tra TypeScript backend
npm --workspace src/worker test -- --run
npm --workspace src/worker run typecheck

# Chạy test & build frontend
npm --workspace src/frontend test -- --run
npm --workspace src/frontend run build

# Chạy test Python eval harness & autofill helper
pytest src/eval-harness/tests -v
pytest src/ecus-autofill/tests -v

# Chạy kiểm tra luồng đầu-cuối (in-process, không cần API key)
node scripts/smoke_e2e.mjs
```

## Triển khai miễn phí (Cloudflare + Neon)

Xem hướng dẫn từng bước tại [docs/deploy/cloudflare-neon-free-guide.md](docs/deploy/cloudflare-neon-free-guide.md).

## Tài liệu

- [Hướng dẫn triển khai Cloudflare + Neon](docs/deploy/cloudflare-neon-free-guide.md)
- [Đặc tả thiết kế hệ thống](docs/superpowers/specs/2026-12-29-ai-customs-workbench-design.md)
- [Prototype giao diện 5 màn hình](docs/design/index.html)
