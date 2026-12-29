# AI Customs Workbench — Design Specification

**Date:** 2026-12-29  
**Status:** Approved (2026-12-29)  
**Scope Size:** Project (Phase 1 MVP: AI Pre-declaration & Advisory Workbench, designed to expand into Phase 2 Full Customs/Signing)

---

## 1. Intent & The Why

Các công cụ hỗ trợ khai báo hải quan hiện tại (như ECUS5VNACCS và các tool AI OCR hiện có trên thị trường) chỉ tập trung vào nhập liệu form hoặc bóc tách OCR cơ bản. Tuy nhiên, nỗi đau thực tế của nhân viên khai báo hải quan và đại lý forwarder không nằm ở việc gõ các ô cố định (việc này nhập tay rất nhanh), mà ở **khâu phân tích nghiệp vụ trước khi khai báo**:

1. **Chứng từ đầu vào cực kỳ hỗn tạp**: Mỗi đối tác/nhà cung cấp gửi một định dạng khác nhau (PDF scan, PDF text, Excel nhiều sheet, ảnh chụp, catalog/spec kỹ thuật) cho Invoice, Packing List, Bill of Lading (B/L), C/O, hợp đồng.
2. **3 quyết định khó nhất mà AI thuần hiện nay làm kém**:
   - **Tên hàng chuẩn hải quan**: Mô tả đầy đủ tiếng Việt theo yêu cầu VNACCS (tên hàng, model/ký hiệu, công dụng, chất liệu/thông số, tình trạng mới/cũ).
   - **Mã HS 8 số (AHTN Việt Nam)**: Phân loại chính xác theo bản chất hàng hóa, chú giải phân cấp (GRI), kết quả phân loại (PTPL) và tiền lệ thông quan thực tế.
   - **Mã loại hình XNK**: Xác định đúng loại hình (ví dụ: A11, A12, E21, E31, B11, G11...) dựa trên bối cảnh giao dịch và hồ sơ.
3. **Phát hiện vướng mắc & quy trình cần làm**: Trước khi truyền tờ khai, người khai cần biết ngay lô hàng **đang vướng gì** (kiểm tra chất lượng, kiểm dịch, hợp quy, giấy phép bộ ngành, điều kiện hưởng ưu đãi C/O, sai lệch số liệu giữa Invoice vs Packing List vs B/L) và **cần làm theo quy trình/thủ tục nào** — thay vì phải bỏ tiền mua dữ liệu hải quan lịch sử rồi tự tra cứu thủ công.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals (MVP — Phase 1)
- **Multi-format Document Ingestion**: Tiếp nhận 1 bộ chứng từ hỗn tạp (PDF scan/text, Excel, ảnh, text) cho một lô hàng (`Shipment`).
- **Cross-Document Verification**: Tự động đối chiếu chéo các trường cốt lõi (tổng kiện, trọng lượng net/gross, tổng trị giá, số hóa đơn, số vận đơn, xuất xứ) giữa các chứng từ trong cùng lô và báo lỗi lệch kèm trích dẫn vị trí gốc.
- **Core Advisory Output**: Đề xuất có căn cứ (kèm điểm tự tin và trích dẫn nguồn) cho:
  - Tên hàng chuẩn hải quan
  - Top-K Mã HS 8 số (kèm thuế suất tham khảo theo Biểu thuế VN & C/O)
  - Mã loại hình XNK đề xuất
  - Danh sách **Vướng mắc chuyên ngành & Checklist thủ tục cần làm**
- **Dual Knowledge Architecture (Shared + Tenant Memory)**:
  - Hỗ trợ doanh nghiệp mới (SaaS) ngay lập tức bằng **Kho tri thức nền dùng chung** (Biểu thuế AHTN VN, Chính sách mặt hàng theo mã HS, Thông báo PTPL, Quy tắc loại hình).
  - Hỗ trợ đại lý hải quan / doanh nghiệp có sẵn dữ liệu bằng **Bộ nhớ lịch sử riêng theo từng Tenant** (nạp từ tờ khai cũ xuất từ ECUS/Excel, cách ly tuyệt đối giữa các tenant).
- **Human-in-the-Loop & ECUS Export**: Giao diện web cho phép nhân viên duyệt, chỉnh sửa, ghi nhận phản hồi (feedback loop để làm giàu bộ nhớ tenant) và xuất file Excel/XML tương thích để import vào ECUS5VNACCS.
- **4-Tier Evaluation Harness**: Hệ thống đánh giá tự động chất lượng AI trước khi thay đổi prompt/model/retrieval.
- **Zero-Infra-Cost Early Testing**: Triển khai bản test sớm cho nhóm người dùng thực tế với chi phí hạ tầng **0đ** (chỉ trả phí API LLM).

### Non-Goals (Deferred to Phase 2+)
- Không truyền nhận trực tiếp lên cổng VNACCS/VCIS hoặc Dịch vụ công Hải quan (cần thủ tục đăng ký VAN/đầu nối Tổng cục Hải quan).
- Không tích hợp ký số USB Token / Local Signer Agent (`ECUSSIGN_PRO` replacement) trong MVP.
- Không làm phân hệ Thanh khoản/Báo cáo quyết toán SXXK/Gia công/Chế xuất (TT38/TT128) trong MVP.
- Không đóng gói thành Desktop App nặng trong MVP (Desktop chỉ dùng ở Phase 2 như một Local Signer Tray Agent nhẹ cho USB Token).

### Anti-Goals (Failure Modes to Prevent)
- **Hallucinated HS Codes / Regulations**: Tuyệt đối không để LLM tự bịa mã HS không có trong Biểu thuế AHTN VN hiện hành hoặc bịa quy định chuyên ngành không có căn cứ. Mọi mã HS và cảnh báo phải được xác thực đối chiếu với DB Biểu thuế / Chính sách.
- **False Negative trên Vướng mắc chuyên ngành**: Bỏ sót yêu cầu kiểm tra chuyên ngành hoặc giấy phép gây kẹt hàng/phạt hải quan nguy hiểm hơn nhiều so với cảnh báo dư (false positive).
- **Data Leakage giữa các Tenant**: Lịch sử tờ khai, giá mua bán, nhà cung cấp của Tenant A tuyệt đối không bao giờ lọt vào kết quả gợi ý của Tenant B.
- **Black-box Output**: Không chỉ trả về 1 mã HS trơ trọi; luôn phải hiển thị lý do, căn cứ (từ lịch sử tenant hay từ Biểu thuế/PTPL) và mức độ tự tin để người khai kiểm chứng nhanh.

---

## 3. Constraints

- **Tech Stack (Updated 2026-12-29 for $0 24/7 Cloud Hosting):**
  - Backend API + Rules Engine + AI Orchestrator: **TypeScript on Cloudflare Workers (Hono)** — Modular Monolith
  - Frontend: **TypeScript (React 19 + Vite 6)** on **Cloudflare Pages** (client-side safe `.zip`/`.rar` unpacking before upload)
  - Database: **Neon.tech PostgreSQL 16 + `pgvector`** (`@neondatabase/serverless`)
  - Object Storage: **Cloudflare R2** (Free 10GB, 0 egress)
  - AI Provider (Default, swappable via `LLMProvider`): **Gemini 2.5 Flash** (native multimodal PDF extraction + Tier 1) + **Gemini 2.5 Pro** (Tier 2 Deep Search on confidence < 0.78) + `gemini-embedding-001`
  - Local Eval Harness: **Python 3.12+** (4-tier CI/CLI evaluation)
  - Local ECUS Autofill Helper (Task 11): **Python Windows UI Automation (`pywinauto`)** reading Portklar Open XML + triggering `F6` Excel import in ECUS5VNACCS
- **Domain Standard**: Chuẩn biểu thuế XNK Việt Nam (AHTN 8 số), bảng mã loại hình XNK theo quy định Tổng cục Hải quan VN.
- **Early Testing Budget**: Chi phí hạ tầng triển khai test sớm = \$0 (không tính chi phí gọi AI provider API).

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **1. C# Modular Monolith + Python AI Worker (Pipeline + Deterministic Rules Engine)** *(Selected)* | C# quản lý nghiệp vụ, Multi-tenant, Master Data, Rules Engine, Export ECUS. PostgreSQL + `pgvector` làm cả relational DB và vector store. RabbitMQ đẩy job sang 1 Python Worker để parse tài liệu đa định dạng (Docling/VLM/Excel), Hybrid RAG + LLM reasoning và chạy Eval 4 tầng. | Thêm 1 runtime Python nhưng cách ly hoàn toàn qua RabbitMQ; tận dụng tối đa hệ sinh thái OCR/PDF/Eval của Python, tốc độ nhanh, chi phí LLM dễ kiểm soát. |
| **2. Pure C# Modular Monolith + Cloud OCR/VLM** | Toàn bộ backend và AI pipeline bằng C# (`Microsoft.Extensions.AI`), gọi trực tiếp Cloud OCR/VLM API. | Chỉ 1 ngôn ngữ backend, deploy gọn nhất; nhưng kém linh hoạt với Excel đa sheet/PDF scan phức tạp, phụ thuộc chi phí Cloud OCR và tự viết harness Eval bằng C# tốn công. |
| **3. C# Core + Full Multi-Agent Deep Search (`HSCodeComp`-style)** | Dùng vòng lặp Multi-Agent (Extractor → HS Tree Navigator → Compliance Reviewer) cho mọi dòng hàng. | Tiềm năng cao nhất trên hàng hóa cực khó, nhưng độ trễ cao (30–90s/lô), tốn nhiều token và khó debug ở MVP. |

### Selected Strategy: Approach 1 + Tiered Escalation to Approach 3
Xây dựng xương sống theo **Approach 1**. Riêng bước phân loại HS trong Python Worker thiết kế theo cơ chế **2 tầng (tiered)**:
- **Tier 1 (Fast Path)**: Hybrid Search (Tenant History + Shared Tariff/PTPL) + Rerank + Structured LLM Output. Nếu tìm thấy khớp lịch sử tin cậy cao hoặc độ tự tin ≥ ngưỡng cấu hình → trả kết quả ngay.
- **Tier 2 (Deep Search Escalation)**: Chỉ những dòng hàng **độ tự tin thấp (low confidence)** hoặc mặt hàng mới chưa từng khai mới kích hoạt vòng lặp tra cứu sâu theo cây phân cấp HS (Chương → Nhóm → Phân nhóm → Chú giải GRI).

---

## 5. System Architecture & Module Design

### 5.1. C# (.NET) Modular Monolith Modules
Các module tách biệt rõ namespace, boundary và schema/prefix bảng trong PostgreSQL (sẵn sàng tách microservice sau này nếu cần):

1. **`Identity & Tenancy`**: Multi-tenant isolation (`TenantId` bắt buộc trên mọi bảng giao dịch/lịch sử), xác thực JWT, RBAC cơ bản (`Admin`, `Declarant`, `Reviewer`).
2. **`MasterData & Knowledge`**:
   - Kho dùng chung (`shared`): Biểu thuế AHTN 8 số (mô tả, thuế suất MFN, ưu đãi FTA theo loại C/O), Bảng mã loại hình XNK + điều kiện áp dụng, Chính sách mặt hàng / Kiểm tra chuyên ngành theo mã HS, Thông báo PTPL, Danh mục chuẩn (`SHAIQUAN`, `SNUOC`, `SDVT`, `SLOAI_CO`, `SPTVT`).
   - Kho riêng từng tenant (`tenant_memory`): Lịch sử mặt hàng & tờ khai đã thông quan nạp từ file Excel/XML ECUS (tên hàng gốc → tên hàng chuẩn HQ → mã HS 8 số → loại hình → ghi chú), có chỉ mục vector (`pgvector`) lọc cứng theo `TenantId`.
3. **`Shipment & Document Management`**:
   - Tạo lô hàng (`Shipment`), upload nhiều file chứng từ (lưu object storage hoặc local/S3-compatible storage), phân loại loại chứng từ (`Invoice`, `PackingList`, `BillOfLading`, `CO`, `SpecSheet`, `Other`).
   - Quản lý trạng thái phân tích: `Uploaded` → `Parsing` → `Analyzing` → `ReviewRequired` → `Approved` → `Exported`.
4. **`Rules & Compliance Engine` (Deterministic C#)**:
   - Không giao toàn bộ việc kiểm tra số học/luật cứng cho LLM.
   - **Cross-check chứng từ**: Kiểm tra tổng số lượng, trọng lượng (Net ≤ Gross), tổng trị giá Invoice vs tổng dòng hàng, khớp số container/vận đơn, khớp xuất xứ trên Invoice vs C/O.
   - **Tariff & Policy Validation**: Xác thực 100% mã HS AI đề xuất có tồn tại trong bảng Biểu thuế AHTN hiện hành; tự động tra cứu danh sách kiểm tra chuyên ngành/giấy phép bắt buộc theo mã HS đã xác thực.
5. **`Export & Integration`**:
   - Xuất bảng kê hàng hóa & thông tin tờ khai ra định dạng Excel mẫu tương thích import vào **ECUS5VNACCS** (giữ điểm mở rộng cho XML/VNACCS ở Phase 2).
   - Lưu lịch sử chỉnh sửa của người dùng (Human-in-the-loop) vào `tenant_memory` khi lô hàng chuyển trạng thái `Approved`.

### 5.2. Asynchronous Flow (RabbitMQ + Redis + SignalR)
1. User upload bộ chứng từ lên **TypeScript Frontend** → gọi C# API → C# lưu metadata vào PostgreSQL, lưu file gốc, tạo `AnalysisJob` và publish message `shipment.analyze.requested` vào **RabbitMQ**.
2. **Python AI Worker** consume message:
   - Cập nhật tiến độ từng bước vào **Redis** (và publish event tiến độ để C# đẩy realtime qua SignalR/WebSocket về UI).
   - **Stage 1 (Ingest & Normalize)**: Parse PDF/ảnh/Excel thành cấu trúc chuẩn (Markdown/JSON + tọa độ trang/sheet).
   - **Stage 2 (Extract & Align)**: Trích xuất header lô hàng & danh sách dòng hàng kèm provenance (file nào, trang/dòng nào).
   - **Stage 3 (Hybrid Retrieve + Classify)**: Query `pgvector` + Full-text search trên `tenant_memory` (filter `TenantId`) và `shared` (AHTN + PTPL) → Rerank → LLM đề xuất `TenHangChuan`, `TopK_HSCode`, `LoaiHinh`, `VuongMac`, `ConfidenceScore`, `Reasoning`. Nếu `ConfidenceScore < threshold` → chạy Tier 2 Deep Search.
   - Publish `shipment.analyze.completed` (hoặc `.failed`) kèm payload JSON kết quả về **RabbitMQ**.
3. **C# Core** consume kết quả → chạy **`Rules & Compliance Engine`** (xác thực HS tồn tại, chạy cross-check số học, gắn policy chuyên ngành bắt buộc từ DB) → lưu vào PostgreSQL → thông báo hoàn tất về Frontend.

### 5.3. TypeScript Frontend (Human-in-the-Loop Workbench)
- **Màn hình 1 — Upload & Processing**: Kéo thả nhiều file hỗn tạp của 1 lô hàng, chọn bối cảnh cơ bản nếu có (Nhập/Xuất, có C/O hay không), xem tiến độ xử lý realtime.
- **Màn hình 2 — Advisory & Review Workspace** (màn hình quan trọng nhất):
  - **Banner Cảnh báo & Vướng mắc (trên cùng)**: Liệt kê rõ các lỗi lệch chứng từ (Invoice vs PL vs B/L) và vướng mắc chuyên ngành/giấy phép cần xử lý trước khi khai.
  - **Đề xuất Loại hình & Thông tin chung**: Hiển thị mã loại hình gợi ý kèm lý do.
  - **Bảng Dòng hàng (Line Items)**: Mỗi dòng hiển thị Tên hàng gốc → Tên hàng chuẩn đề xuất (sửa trực tiếp) → Mã HS 8 số (kèm Top-3 ứng viên, thuế suất, độ tự tin, nguồn căn cứ: *Lịch sử công ty* hay *Biểu thuế/PTPL*) → Cờ cảnh báo chuyên ngành theo từng dòng.
  - **Nút Duyệt & Xuất ECUS**: Khi bấm Duyệt, hệ thống ghi nhận các lựa chọn đã chốt vào `tenant_memory` và xuất file Excel mẫu ECUS.
- **Màn hình 3 — Tenant History Import**: Upload file Excel tờ khai cũ xuất từ ECUS để nạp nhanh vào `tenant_memory`.

---

## 6. 4-Tier Evaluation Framework (Python Eval Harness)

Dựa theo phương pháp của **`HSCodeComp`** (phân cấp HS + luật GRI) và **`ExtractBench`** (bóc tách schema có trích dẫn), xây dựng bộ Eval chạy độc lập bằng Python (CI/CLI) trên **Golden Dataset** (khởi đầu 30–50 lô hàng thật đã ẩn danh thông tin nhạy cảm + các ca PTPL mẫu):

1. **Tier 1 — Extraction & Cross-check Accuracy**: Field-level exact/numeric match (số lượng, đơn giá, tổng trị giá, trọng lượng, xuất xứ) + tỷ lệ phát hiện đúng lỗi lệch chứng từ cố tình cài vào tập test.
2. **Tier 2 — Hierarchical HS Accuracy**: Đo riêng biệt độ chính xác ở từng cấp **HS2 (Chương) / HS4 (Nhóm) / HS6 (Phân nhóm) / HS8 (AHTN VN)** và **Top-3 Recall@3** (vì UI cho phép chọn trong Top-3).
3. **Tier 3 — Regime & Compliance Recall**: Exact match mã loại hình + Precision/Recall danh sách vướng mắc/kiểm tra chuyên ngành (**ưu tiên Recall ≥ 95%, phạt nặng False Negative**).
4. **Tier 4 — Commodity Description Quality**: LLM-as-a-Judge chấm điểm 1–5 theo rubric VNACCS (đủ tên tiếng Việt, model/ký hiệu, công dụng, thông số, tình trạng mới/cũ).

---

## 7. Early Testing & Zero-Infra-Cost Deployment Strategy

Để nhóm người dùng thực tế (bạn của bạn) test sớm mà **không tốn phí hạ tầng** (chỉ tính phí gọi API AI provider):

- **Khuyến nghị số 1 cho giai đoạn Closed Beta (1–2 tuần đầu): Self-host Docker Compose + Cloudflare Tunnel (`cloudflared`)**
  - Chạy toàn bộ stack (`C# API`, `Python AI Worker`, `PostgreSQL + pgvector`, `RabbitMQ`, `Redis`, `MinIO/Local Volume`) bằng 1 file `docker-compose.yml` ngay trên máy dev hoặc máy chủ nội bộ.
  - Mở truy cập HTTPS công khai miễn phí qua **Cloudflare Tunnel** (0đ, không cần mở port router, không bị giới hạn RAM/CPU hay cold-start khi chạy OCR/Docling).
  - Frontend deploy miễn phí trên **Cloudflare Pages** (hoặc serve trực tiếp qua tunnel).
- **Khuyến nghị số 2 cho giai đoạn Public Beta (24/7 Cloud miễn phí 0đ)**:
  - **Frontend**: Cloudflare Pages / Vercel (Free).
  - **PostgreSQL + `pgvector`**: Neon.tech hoặc Supabase (Free tier 500MB, hỗ trợ sẵn `pgvector`).
  - **Redis**: Upstash Redis (Free tier).
  - **RabbitMQ**: CloudAMQP Little Lemur (Free tier).
  - **C# API + Python Worker**: Chạy Docker trên **Oracle Cloud Always Free ARM VM** (4 OCPU, 24GB RAM — chạy gọn cả stack 24/7) hoặc **Render / Koyeb Free Tier** (chấp nhận cold-start sau 15 phút idle).
- **Vì sao KHÔNG làm Desktop App cho MVP**: Đóng gói Python OCR + Postgres + RabbitMQ vào bộ cài Windows rất nặng (nhiều GB) và dễ lỗi môi trường máy khách. Web App giúp bạn cập nhật bản vá/prompt/dữ liệu biểu thuế tức thì cho người test mà không cần gửi file cài đặt lại.

---

## 8. Decisions Made vs. Left to the Builder

### Decided (Fixed in Design — Confirmed with Real Customs Broker Data)
- **Kiến trúc tổng thể**: C# (.NET) Modular Monolith + Python AI Worker qua RabbitMQ + PostgreSQL (`pgvector`) + Redis + TypeScript Web Frontend.
- **Phạm vi nghiệp vụ MVP (đã tinh gọn theo phản hồi thực tế)**:
  - **Cả Nhập khẩu & Xuất khẩu**, tập trung **100% vào loại hình Kinh doanh (`A11`, `A12`, `B11`)**. **Bỏ qua Gia công / SXXK (`E21`, `E31`) ở MVP** (nhà máy tự làm, đại lý ít gặp).
  - Chưa làm truyền trực tiếp VNACCS hay ký USB Token (Phase 2).
- **Xử lý đầu vào thực tế (từ 10 lô hàng thật)**:
  - Hỗ trợ giải nén đệ quy **`.zip` chứa `.rar`** bên trong; hỗ trợ cả PDF text lẫn PDF scan nhiều trang (như `CO.pdf`).
  - Phân loại chứng từ làm 3 nhóm: (1) Chứng từ hàng hóa (`Invoice`, `PKL`, `HBL`/`HAWB`, `Arrival Notice`, `CO`), (2) **Hóa đơn GTGT phí cước/local charge (`1C26TYY_*.pdf`) — trích xuất phí để phân bổ cộng vào `Trị giá tính thuế` / `Đơn giá tính thuế`**, (3) Chứng từ sau thông quan (`MV.pdf`, `ToKhaiHQ7*_QDTQ_*.xlsx`).
- **Bảo mật chứng từ giai đoạn Beta**: Cho phép gửi thẳng chứng từ gốc (PDF/ảnh/Excel) lên Cloud LLM/VLM API → Stage 1 nhẹ máy, chạy tốt trên hạ tầng 0đ CPU-only.
- **Phân loại HS & Tra cứu bản chất hàng hóa**:
  - Tier 2 Deep Search hỗ trợ **tra cứu spec/catalog theo mã `P/N` + hãng SX** (như Agilent, Occhio, Kreon) để lấy chất liệu, công suất, điện áp, có đui/không đui trước khi sinh Tên hàng VNACCS & áp mã HS 8 số.
- **Định dạng Xuất/Nhập (Chặng 1 MVP → Chặng 2 Độc lập)**:
  - **Portklar Open XML (không mã hóa)**: Chuẩn XML mở của riêng Portklar chứa trọn bộ *Thông tin chung + Danh sách hàng + Phí local charge + Cảnh báo vướng mắc* để xuất/nhập lại toàn bộ tờ khai giữa các máy chạy Portklar.
  - **Xuất Excel import vào ECUS5VNACCS (đã có mẫu chuẩn, không cần tách 50 dòng/file)**: Xuất 1 file Excel duy nhất đúng cột & number format chuẩn ECUS để bấm `F6` nạp vào ECUS trong Chặng 1:
    - **Nhập khẩu (25 cột `A..Y`)**: `STT`, `Mã hàng`, `Tên hàng (mô tả chi tiết)`, `Mã HS`, `Xuất xứ`, `Lượng`, `Đơn vị tính`, `Lượng 2`, `Đơn vị tính 2`, `Đơn giá hóa đơn`, `Trị giá hóa đơn`, `Đơn giá tính thuế`, `Trị giá tính thuế`, `Mã biểu thuế NK`, `TS NK(%)`, `Tiền thuế NK`, `Mã biếu thuế TTĐB`, `Thuế suất TTĐB(%)`, `Tiền thuế TTĐB`, `Mã biểu thuế môi trường`, `Thuế suất môi trường`, `Tiền thuế môi trường`, `Mã biểu thuế VAT`, `Thuế suất VAT(%)`, `Tiền thuế VAT`.
    - **Xuất khẩu (15 cột `A..O`)**: `STT`, `Mã hàng`, `Tên hàng (mô tả chi tiết)`, `Mã HS`, `Xuất xứ`, `Lượng`, `Đơn vị tính`, `Lượng 2`, `Đơn vị tính 2`, `Đơn giá hóa đơn`, `Trị giá hóa đơn`, `Trị giá tính thuế`, `TS XK(%)`, `Tiền thuế XK`, `Đơn giá tính thuế`.
  - **Chặng 2 (Độc lập khỏi ECUS)**: Bổ sung ký số USB Token + sinh thông điệp EDI VNACCS chính thức của Tổng cục Hải quan (IDA/IDB/IDC, EDA/EDB/EDC) để truyền trực tiếp mà không phụ thuộc ECUS.
- **Nạp Lịch sử (`tenant_memory`) & Seed Golden Dataset Eval**:
  - Parser đọc trực tiếp file Excel tờ khai thông quan xuất từ ECUS (`ToKhaiHQ7N_QDTQ_*.xlsx` / `ToKhaiHQ7X_QDTQ_*.xlsx`, chuẩn 2 sheet `TKN`/`TKX` + `HANG`).
  - Dùng 10 lô hàng thực tế (42 PDF ↔ 164 dòng hàng, đã ẩn danh) làm **Seed Golden Dataset v1** cho bộ Eval 4 tầng.
- **Kho tri thức nền (`shared`) & Chính sách chuyên ngành**:
  - Biểu thuế AHTN 8 số + thuế suất MFN/FTA nạp từ file Excel Biểu thuế (mang tính tham khảo, cập nhật định kỳ).
  - Chính sách mặt hàng / KTCN nằm rải rác trong Thông tư/Nghị định → MVP xây kho quy tắc xác thực theo nhóm hàng thực tế của khách (đèn LED/thiết bị điện, thiết bị phân tích/đo lường, máy móc cũ QĐ 18/2019, nhãn hàng hóa NĐ 43/2017) kết hợp cảnh báo LLM gắn nhãn rõ *"Cần kiểm tra Thông tư/Nghị định"* để không bịa căn cứ.
- **Mô hình Tenancy & Ưu tiên pháp lý**:
  - Phân cấp `Tenant (Đại lý)` → `Client (Doanh nghiệp ủy thác)` ngay từ ngày đầu, hard filter trên PostgreSQL/`pgvector`.
  - Dữ liệu pháp lý `shared` (AHTN mới / PTPL mới) luôn cảnh báo/ghi đè nếu xung đột với lịch sử cũ trong `tenant_memory`.
- **Chiến lược Deploy test sớm**: Web App + Docker Compose (Cloudflare Tunnel cho Closed Beta / Free Cloud Managed Tiers cho Public Beta).

### Left to the Builder (Implementation Choices)
- Lựa chọn cụ thể thư viện C# (.NET 8/9, EF Core vs Dapper, MassTransit vs RabbitMQ.Client, SignalR), thư viện Frontend (React/Vite/Next.js, UI kit), và thư viện Python (Docling vs Marker vs Vision LLM trực tiếp cho PDF, FastStream/Pika/Celery).
- Lựa chọn cụ thể model LLM / Embedding provider (Gemini / Claude / OpenAI — trừu tượng hóa qua adapter interface để dễ đổi và benchmark bằng bộ Eval 4 tầng).
- Thiết kế chi tiết schema bảng PostgreSQL, format file lưu trữ tạm (Local volume vs MinIO/S3), và cấu trúc thư mục repo.
