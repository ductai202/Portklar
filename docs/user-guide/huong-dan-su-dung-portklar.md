# Hướng dẫn sử dụng Portklar

Chào mừng bạn đến với **Portklar** — công cụ hỗ trợ kiểm tra chứng từ, gợi ý **tên hàng chuẩn hải quan**, **mã HS 8 số**, **loại hình XNK** (`A11`, `A12`, `B11`) và **cảnh báo vướng mắc** trước khi bạn lên tờ khai trên **ECUS5VNACCS**.

- **Đường dẫn sử dụng:** https://portklar.pages.dev
- **Phạm vi hỗ trợ hiện tại:** Hàng **nhập khẩu kinh doanh (`A11`, `A12`)** và **xuất khẩu kinh doanh (`B11`)**.

---

## 1. Đăng nhập & Đăng ký tài khoản đại lý

1. Mở trình duyệt và truy cập **https://portklar.pages.dev**.
2. Nếu lần đầu sử dụng, bấm **"Chưa có tài khoản? Đăng ký mới"**, điền:
   - **Tên đại lý / công ty**
   - **Email** và **Mật khẩu** (tối thiểu 8 ký tự)
3. Những lần sau chỉ cần nhập Email và Mật khẩu rồi bấm **"Đăng nhập"**.

> **Bảo mật dữ liệu:** Dữ liệu hồ sơ, khách hàng và lịch sử tờ khai của mỗi đại lý được cách ly hoàn toàn, đại lý khác không thể xem được.

![Màn hình đăng nhập Portklar](images/portklar-01-dang-nhap.png)

---

## 2. Quy trình làm việc hằng ngày (3 bước gọn nhẹ)

Sau khi đăng nhập, thanh menu bên trái có **5 mục chính**:
1. **Bàn duyệt nghiệp vụ** — xem cảnh báo, chỉnh sửa tên hàng/mã HS và xuất file nạp ECUS.
2. **Danh sách lô hàng** — theo dõi và tìm kiếm tất cả hồ sơ đã tạo.
3. **Tạo hồ sơ mới** — tải chứng từ gốc (PDF, Excel, ảnh hoặc cả file `.zip`).
4. **Bộ nhớ & Biểu thuế** — nạp tờ khai đã thông quan từ ECUS để hệ thống nhớ dần mặt hàng của khách + tra cứu mã HS.
5. **Đánh giá độ chính xác AI** — xem kết quả kiểm thử chất lượng gợi ý.

### Bước 1 — Tạo hồ sơ mới & Tải chứng từ

Mở mục **Tạo hồ sơ mới** và làm theo đúng 3 bước trên màn hình:

1. **Chọn khách hàng ủy thác** (nếu chưa có khách hàng mới, bấm nút tạo nhanh khách hàng ngay trên form).
2. **Nhập số tham chiếu lô hàng** (ví dụ: `CAI26110145`) và chọn chiều **Nhập khẩu** hoặc **Xuất khẩu**.
3. **Kéo thả toàn bộ chứng từ vào khung tải lên** — có thể thả cùng lúc nhiều file PDF, Excel, ảnh **hoặc ném thẳng cả file `.zip`**. Hệ thống tự:
   - Giải nén an toàn ngay trên trình duyệt (giữ nguyên tên file tiếng Việt có dấu).
   - Tự phân loại chứng từ:
     - **Chứng từ hàng hóa:** `Invoice`, `Packing List`, `B/L` / `HAWB`, `C/O`, `Arrival Notice`
     - **Hóa đơn phí cước / local charge (`1C26TYY_*.pdf`):** tách riêng để phân bổ cộng vào trị giá tính thuế
     - **Chứng từ không cần phân tích (`MV.pdf`, tờ khai thông quan `QDTQ`, hóa đơn xuất `6C26NYY`):** tự lọc bỏ để không bị đọc trùng dòng hàng
4. Bấm **Phân tích tờ khai** và chờ ~25–50 giây để hệ thống xử lý xong.

> **Mẹo:** Bạn cũng có thể bấm **"Nhập từ file Portklar (.xml)"** nếu đồng nghiệp đã duyệt sẵn hồ sơ trên Portklar và gửi file `.xml` cho bạn.

![Màn hình tạo hồ sơ mới](images/portklar-04-tao-ho-so-moi.png)

---

### Bước 2 — Theo dõi Danh sách lô hàng

Mở mục **Danh sách lô hàng** để:
- Tìm nhanh theo **số tham chiếu**, **loại hình**, hoặc **tên khách hàng**.
- Lọc theo chiều **Nhập khẩu / Xuất khẩu** hoặc trạng thái (*Sẵn sàng duyệt*, *Đã phê duyệt*, *Đã xuất ECUS*, *Đang phân tích*).
- Bấm **"Mở bàn duyệt"** tại lô hàng cần kiểm tra.

![Màn hình danh sách lô hàng](images/portklar-02-danh-sach-lo.png)

---

### Bước 3 — Duyệt nghiệp vụ & Xuất file sang ECUS5VNACCS

Đây là màn hình chính giúp bạn tiết kiệm nhiều thời gian nhất trước khi truyền tờ khai:

1. **Đọc Banner Cảnh báo trên cùng:**
   - **Cảnh báo lệch số liệu** giữa các chứng từ (ví dụ: tổng trị giá hóa đơn lệch tổng dòng hàng, trọng lượng tịnh lớn hơn trọng lượng cả bì, thiếu tỷ giá quy đổi khi có phí local charge…).
   - **Cảnh báo kiểm tra chuyên ngành / chính sách** (ví dụ: đèn LED nhóm `9405` cần lưu ý `QCVN 19:2019/BKHCN`, ghi nhãn hàng hóa `NĐ 43/2017/NĐ-CP`…).
   - **Cảnh báo mã HS ngoài biểu thuế:** nếu AI đề xuất mã không tồn tại trong biểu thuế AHTN hiện hành, hệ thống sẽ gắn cờ đỏ để bạn chọn lại mã đúng.
2. **Thông tin chung (có nút Copy nhanh 1 click):**
   - Hiển thị loại hình đề xuất (`A11`, `A12`, `B11`), số hóa đơn, số vận đơn, Incoterms, tiền tệ, tỷ giá… kèm nút **Copy** từng ô để dán nhanh sang tab *Thông tin chung* của ECUS.
3. **Bảng phí cước / địa phương (Local Charge):**
   - Hiển thị các khoản phí đã đọc từ hóa đơn VAT phí cước và cách phân bổ vào trị giá tính thuế của từng dòng hàng.
4. **Bảng dòng hàng chi tiết:**
   - Sửa trực tiếp **Tên hàng tiếng Việt** nếu muốn chỉnh câu chữ.
   - Bấm chọn nhanh trong **Top 3 mã HS 8 số** do AI gợi ý (kèm độ tự tin và lý do).
   - Lưu chỉnh sửa từng dòng ngay trên bảng.
5. **Phê duyệt & Xuất file:**
   - Bấm **Duyệt hồ sơ**: lưu lại lựa chọn đã chốt của bạn vào **Bộ nhớ riêng của đại lý** — những lô hàng sau có mặt hàng tương tự sẽ gợi ý ngày càng sát thực tế.
   - Bấm **Xuất Excel ECUS**: tải về 1 file Excel đúng chuẩn cột ECUS5VNACCS:
     - **Nhập khẩu:** 25 cột `A..Y` (không cần tách file 50 dòng).
     - **Xuất khẩu:** 15 cột `A..O`.
     - Trong ECUS5VNACCS, mở tờ khai → sang tab **Danh sách hàng** → bấm **`F6`** → chọn file Excel vừa tải là nạp xong toàn bộ dòng hàng.
   - Bấm **Xuất XML Portklar**: tải về file `.xml` mở chứa đầy đủ *Thông tin chung + Dòng hàng + Phí địa phương + Cảnh báo* để lưu trữ nội bộ hoặc gửi cho đồng nghiệp mở lại trên Portklar.

![Màn hình bàn duyệt nghiệp vụ](images/portklar-03-ban-duyet.png)

---

## 3. Bộ nhớ lịch sử & Tra cứu biểu thuế

Mở mục **Bộ nhớ & Biểu thuế** để:
- **Nạp tờ khai cũ đã thông quan từ ECUS:** chọn các file Excel `ToKhaiHQ7N_QDTQ_*.xlsx` (nhập khẩu) hoặc `ToKhaiHQ7X_QDTQ_*.xlsx` (xuất khẩu) — hệ thống tự đọc đủ cả thông tin chung lẫn danh sách hàng + mã HS đã thông quan để làm giàu bộ nhớ riêng cho khách hàng của bạn.
- **Tra cứu nhanh mã HS 8 số:** nhập mã HS (có hoặc không có dấu chấm, ví dụ `9405.11.91` hoặc `94051191`) để xem mô tả, thuế suất MFN, VAT và các cảnh báo chuyên ngành liên quan.

![Màn hình Bộ nhớ và Biểu thuế](images/portklar-05-bo-nho-bieu-thue.png)

---

## 4. Đánh giá độ chính xác AI

Mở mục **Đánh giá độ chính xác AI** để xem tổng quan chất lượng gợi ý trên các tiêu chí: độ chính xác bóc tách số liệu, độ chính xác phân cấp mã HS (`HS2 → HS4 → HS6 → HS8`), độ phủ cảnh báo chuyên ngành và chất lượng mô tả tên hàng tiếng Việt.

![Màn hình Đánh giá độ chính xác AI](images/portklar-06-danh-gia-ai.png)

---

## 5. Câu hỏi thường gặp (FAQ)

- **Lô hàng có nhiều file (PDF scan, Excel, ảnh) trong 1 thư mục nén `.zip` có tải thẳng lên được không?**
  Có. Bạn chỉ cần kéo thả file `.zip` vào mục **Tạo hồ sơ mới**, trình duyệt sẽ tự giải nén an toàn rồi gửi lên hệ thống.
- **Tại sao khi nạp danh sách hàng nhiều hơn 50 dòng vẫn chỉ xuất 1 file Excel?**
  Khi truyền tờ khai trên ECUS5VNACCS, phần mềm tự tách theo quy định. Portklar xuất trọn bộ trong 1 file để bạn bấm `F6` một lần cho gọn.
- **Gợi ý mã HS và cảnh báo kiểm tra chuyên ngành có thay thế người khai không?**
  Không. Portklar đóng vai trò trợ lý tiền khai báo, luôn hiển thị lý do, độ tự tin và nhắc kiểm tra lại Thông tư/Nghị định mới nhất trước khi người khai quyết định truyền tờ khai chính thức.
- **Khi gặp lỗi hoặc kết quả chưa sát thực tế thì báo lại thế nào?**
  Ghi lại **Số tham chiếu lô hàng**, ảnh chụp màn hình và mô tả ngắn lỗi (hoặc mã HS đúng) gửi lại cho người phụ trách để đội kỹ thuật kiểm tra và cải thiện ngay.
