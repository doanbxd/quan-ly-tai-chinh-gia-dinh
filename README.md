# Quản lý tài chính gia đình

Ứng dụng quản lý thu chi cho gia đình, tiếng Việt.

## Các bản

- **v1 — 1 gia đình, dùng 1 mình** (`v1/quan-ly-tai-chinh-gia-dinh-v1.html`):
  1 file HTML duy nhất, không đăng nhập, không máy chủ. Dữ liệu lưu trong
  trình duyệt (localStorage), sao lưu bằng JSON/CSV.
- **v2-supabase — dùng chung 1 gia đình** (`v2-supabase/`): mỗi người
  1 tài khoản riêng, chung 1 sổ. Dữ liệu lưu trên Supabase. Người tạo gia
  đình là Chủ hộ; người nhà xin vào bằng mã mời, Chủ hộ duyệt. Không có
  admin hệ thống, không duyệt tài khoản. Xem `v2-supabase/README.md`
  để biết cách tạo project Supabase, chạy `supabase/schema.sql`, điền
  `config.js` và đưa lên Netlify Drop.
- **v3-cloudflare — dùng chung 1 gia đình, dữ liệu trên web** (`v3-cloudflare/`,
  bản v3.1): Cloudflare Pages + Functions + D1 (`qltc-db`), không cần Supabase.
  Đăng nhập email + mật khẩu (mã hóa PBKDF2), đổi mật khẩu, Chủ hộ đặt lại mật
  khẩu cho người nhà, khóa tạm sau 5 lần sai. Chung 1 sổ, mã mời 8 ký tự,
  Chủ hộ duyệt, vai trò Chủ hộ/Thành viên/Người xem. Xem `v3-cloudflare/README.md`
  để biết cách tạo D1, chạy migration và deploy. Live: https://qltcgd.pages.dev/

## Chuyển dữ liệu v1 sang v2

Ở v1 bấm **Sao lưu JSON**, sang v2 bấm **Nhập JSON** và chọn file đó.

## Lưu ý

- `config.js` trong repo chỉ chứa placeholder, không có key thật.
  Tuyệt đối không điền `service_role` key vào file này.
- Bản trên máy anh Đoàn (`D:\0Brain\Apps\`) là bản chuẩn; GitHub không
  được mới hơn máy anh.

## Giao diện mới (07/12/2026, v1.1 / v2.1)

- Thẻ tổng quan **Hôm nay & tháng này** sau form nhập: hôm nay đã chi, tháng
  này còn lại, % mục tiêu tiết kiệm, câu gợi ý (còn bao nhiêu ngày hết tháng,
  trung bình chi/ngày, dự báo chi cả tháng).
- Ngày dạng 06/12/2026; thu +xanh lá, chi −đỏ; danh mục có chấm màu riêng;
  ngân sách hiện % đã dùng; biểu đồ có nhãn giá trị, đọc được trên điện thoại.
- Không đổi tên trường, cấu trúc dữ liệu hay key lưu trữ (v1 vẫn `qltc_gd_v1`).
