-- QLTC v3.8.8 — migration 0004: số điện thoại của tài khoản.
-- Anh Đoàn chốt 16/12/2026: đăng ký mới bắt buộc kèm số điện thoại
-- (để đối chiếu khi khách nhắn Zalo báo chuyển khoản / quên mật khẩu).
-- Tài khoản cũ giữ nguyên dữ liệu, phone để trống (NULL) và được nhắc
-- bổ sung khi đăng nhập — không khóa tài khoản cũ.

ALTER TABLE users ADD COLUMN phone TEXT;
