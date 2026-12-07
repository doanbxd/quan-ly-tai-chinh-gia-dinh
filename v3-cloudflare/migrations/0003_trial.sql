-- QLTC v3.3 — migration 0003: gói dùng thử Pro miễn phí 30 ngày.
-- plan: 'free' | 'pro' | 'lifetime'. pro_until: ngày hết hạn Pro (YYYY-MM-DD).
-- trial_used: 1 = đã dùng (hoặc đang dùng) lượt dùng thử miễn phí.
-- Tài khoản ĐÃ CÓ được hưởng dùng thử Pro 30 ngày tính từ ngày chạy migration này.
-- Tài khoản ĐĂNG KÝ MỚI được cấp dùng thử ngay lúc đăng ký (xem register() trong
-- functions/api/[[path]].js) — không qua migration này.

ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN pro_until TEXT;
ALTER TABLE users ADD COLUMN trial_used INTEGER NOT NULL DEFAULT 0;

UPDATE users SET plan = 'pro', pro_until = date('now', '+30 days'), trial_used = 1;
