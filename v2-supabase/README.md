# Quản lý tài chính gia đình — v2.0 dùng chung 1 gia đình

Mỗi người trong nhà có 1 tài khoản riêng (email + mật khẩu), cùng dùng
**chung 1 sổ** của gia đình. Ai ghi thì cả nhà thấy ngay.

Khác bản v1 (1 người, lưu ở trình duyệt): bản này dữ liệu lưu thật trên
Supabase, mở máy khác / điện thoại vẫn thấy sổ chung.

Khác bản đa gia đình cũ: **không có admin hệ thống, không duyệt tài
khoản**. Người tạo gia đình là Chủ hộ; người nhà xin vào bằng mã mời,
Chủ hộ duyệt.

## Cấu trúc dùng chung

- 1 gia đình = 1 sổ chung (`family_id` gắn vào mọi giao dịch, ngân sách,
  khoản cố định, danh mục tự thêm).
- Tài khoản: mỗi người đăng ký riêng, đăng nhập riêng.
- Vai trò: **Chủ hộ** (đổi tên gia đình, đặt ngân sách, quản lý thành viên,
  xóa gia đình), **Thành viên** (ghi/sửa/xóa giao dịch, thêm khoản cố định),
  **Người xem** (chỉ xem, không ghi được).
- Trong sổ mỗi khoản vẫn ghi rõ là của ai (ô Thành viên), nên lọc được
  từng người mà tổng nhà vẫn tính chung một lần.

## Trong thư mục này có gì

- `index.html` — giao diện tiếng Việt, giữ nguyên toàn bộ bản v1: form Thêm
  giao dịch ở đầu trang, Sổ giao dịch, tổng kết Tuần / Tháng / Năm / Tất cả /
  Tùy chọn ngày, biểu đồ 6 tháng, cơ cấu chi, chi theo thành viên, so sánh
  kỳ trước, cảnh báo ngân sách từ 80%, mục tiêu tiết kiệm tháng.
- `app.js` — toàn bộ logic bằng Supabase JS qua CDN, không cần build.
- `config.js` — chỉ chứa placeholder. **Chưa có key thật nào trong này.**
- `config.example.js` — mẫu để sao chép thành `config.js`.
- `supabase/schema.sql` — toàn bộ bảng và Row Level Security (RLS).
- `netlify.toml` — cấu hình tối thiểu cho site tĩnh.

## Bước 1 — Tạo project Supabase miễn phí

1. Vào https://supabase.com, đăng nhập / đăng ký tài khoản Supabase.
2. Bấm **New project**, đặt tên project, đặt mật khẩu database (ghi lại),
   chọn Region gần Việt Nam nhất, ví dụ **Singapore (Southeast Asia)**.
3. Đợi project tạo xong (thường 1–2 phút).

## Bước 2 — Chạy schema.sql

1. Trong Supabase Dashboard, vào **SQL Editor** > **New query**.
2. Mở file `supabase/schema.sql` trong thư mục này, sao chép toàn bộ,
   dán vào SQL Editor, bấm **Run**.
3. Kiểm tra: vào **Table Editor**, anh phải thấy các bảng `profiles`,
   `families`, `family_members`, `join_requests`, `transactions`,
   `budgets`, `recurring_items`, `custom_categories`. Nếu bảng nào thiếu,
   xem lại thông báo lỗi của SQL Editor.

**RLS tóm tắt:**

- Chỉ thành viên đã duyệt của đúng gia đình đó mới đọc được sổ.
- Không có tài khoản nào ngoài gia đình đọc được giao dịch qua app.
- Người xem chỉ đọc, không ghi giao dịch / ngân sách / khoản cố định.
- Chỉ Chủ hộ sửa được ngân sách, cài đặt gia đình, vai trò thành viên.

## Bước 3 — Tắt xác minh email cho giai đoạn thử (khuyên dùng)

Mặc định Supabase có thể bật **Confirm email**. Để thử nhanh:

1. Vào **Authentication** > **Providers** > **Email**.
2. Tắt **Confirm email** (để bật lại sau nếu muốn sản phẩm thật yêu cầu
   xác minh email).

## Bước 4 — Lấy key và điền vào config.js

1. Trong Supabase Dashboard, vào **Project Settings** > **API**.
2. Sao chép **Project URL** và **anon public key**.
3. Mở file `config.js`, thay 2 giá trị placeholder bằng 2 giá trị thật đó.

**Tuyệt đối không dùng `service_role` key ở đây.** An toàn của app dựa
vào RLS, không dựa vào việc giấu anon key (anon key vốn đã hiển thị ở
trình duyệt).

## Bước 5 — Đưa lên Netlify Drop (miễn phí)

1. Giữ nguyên cấu trúc thư mục.
2. Vào https://app.netlify.com/drop (đăng nhập tài khoản Netlify miễn phí
   nếu chưa có).
3. Kéo thả **cả thư mục** vào khung Drop. Đợi deploy xong, Netlify cấp
   link dạng `https://ten-ngau-nhien.netlify.app`.
4. Gửi link đó cho người nhà.

Lưu ý: mỗi lần sửa code local, anh phải kéo thả lại lên Netlify thì link
mới cập nhật. Bản đã deploy không tự cập nhật theo file local.

## Bước 6 — Dùng chung trong nhà

1. **Anh (Chủ hộ):** mở link, bấm **Đăng ký**, nhập họ tên + email +
   mật khẩu. Đăng nhập xong bấm **Tạo gia đình**, đặt tên nhà.
   App hiện mã mời 8 ký tự — gửi mã này cho người nhà.
2. **Người nhà:** mở link, bấm **Đăng ký** bằng email riêng, đăng nhập,
   nhập mã mời rồi bấm **Gửi đơn xin vào gia đình**.
3. **Anh duyệt:** đăng nhập tài khoản Chủ hộ, vào mục **Gia đình &
   thành viên**, bấm **Duyệt vào gia đình** cho đơn đó.
4. Từ đây, ai ghi giao dịch thì cả nhà thấy ngay trên cùng sổ.
   Quên mật khẩu thì bấm **Quên mật khẩu** ở màn hình đăng nhập, Supabase
   gửi email đặt lại.

## Chuyển dữ liệu từ bản v1 sang

Bản v1 lưu ở trình duyệt, bản v2 lưu trên Supabase nên không tự chuyển.
Cách chuyển: ở bản v1 bấm **Sao lưu JSON**, rồi ở bản v2 (đã vào sổ chung)
bấm **Nhập JSON** và chọn file đó. Giao dịch, ngân sách và khoản cố định
sẽ vào sổ chung; dữ liệu cũ trong sổ chung vẫn giữ nguyên.

## Luồng kiểm tra từng bước

1. **Đăng ký + tạo gia đình:** tài khoản đầu tiên đăng ký xong vào được
   ngay, không chờ ai duyệt. Tạo gia đình xong thấy mã mời.
2. **Người thứ hai xin vào:** đăng ký tài khoản khác, nhập mã mời, chỉ
   thấy trạng thái chờ, chưa thấy sổ.
3. **Chủ hộ duyệt:** vào mục Gia đình & thành viên, duyệt đơn. Tài khoản
   thứ hai đăng nhập lại sẽ thấy sổ.
4. **Ghi chung:** tài khoản thứ hai nhập 1 giao dịch trên điện thoại,
   tài khoản Chủ hộ mở trên máy tính phải thấy giao dịch đó ngay.
5. **Người xem:** Chủ hộ đổi 1 tài khoản thành Người xem, tài khoản đó
   đăng nhập lại chỉ xem được, không thấy form thêm giao dịch.
6. **Sao lưu / nhập lại:** bấm Sao lưu JSON, Xuất CSV; thử Nhập JSON
   bằng file v1 (xem Bước chuyển dữ liệu ở trên).

## Những gì bản này chưa làm

- Chưa có thông báo tự động khi có đơn chờ duyệt — Chủ hộ phải tự mở
  mục Gia đình & thành viên để xem.
- Chưa có thanh toán, đồng bộ ngân hàng hay quét hóa đơn (OCR).
- Chưa tự động sao lưu lên Supabase Storage — sao lưu là tải file
  JSON/CSV về máy người dùng.
- Supabase miễn phí có thể tạm dừng project sau 7 ngày không hoạt động —
  nếu lâu không mở app mà vào thấy lỗi kết nối, anh mở Supabase Dashboard
  bấm Resume project là chạy lại.

## Xử lý lỗi thường gặp

- **Mở app chỉ thấy "Chưa cấu hình Supabase":** `config.js` vẫn còn
  placeholder, hoặc file `config.js` không nằm cùng thư mục với
  `index.html` khi up lên Netlify.
- **Đăng ký xong không thấy hồ sơ:** kiểm tra trigger `handle_new_user`
  đã tạo trong SQL Editor chưa; đăng xuất rồi đăng nhập lại sau vài giây.
- **Đăng ký xong bắt xác minh email mãi:** xem lại Bước 3, tắt Confirm
  email, hoặc kiểm tra hộp thư (cả Spam) để bấm link xác minh.
- **Nhập mã mời báo không tìm thấy:** kiểm tra lại mã mời do Chủ hộ gửi
  (8 ký tự, không phân biệt hoa thường khi nhập).
- **Người nhà đã duyệt mà vẫn chưa thấy sổ:** kiểm tra vai trò trong
  `family_members` — phải là `approved`; tải lại trang để app tải lại
  vai trò mới nhất.

## Giao diện v2.1 (07/12/2026)

- Thẻ **Hôm nay & tháng này** ngay sau form nhập: hôm nay đã chi bao nhiêu,
  tháng này còn lại bao nhiêu, tiết kiệm đạt bao nhiêu % mục tiêu, và 1 câu
  gợi ý (còn bao nhiêu ngày nữa hết tháng, trung bình chi/ngày, dự báo chi
  cả tháng nếu giữ tốc độ này).
- Ngày trong sổ hiển thị dạng 06/12/2026; số tiền thu có dấu + màu xanh lá,
  chi có dấu − màu đỏ; mỗi danh mục có chấm màu riêng; thanh ngân sách hiện
  % đã dùng; biểu đồ 6 tháng có nhãn giá trị và vẽ đúng cỡ màn hình điện
  thoại; nút Thêm giao dịch đổi sang đỏ khi đang nhập khoản chi.
