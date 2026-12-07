-- QLTC v3 — migration 0002: chống dò mật khẩu đăng nhập
-- Đếm lần đăng nhập sai theo email, khóa tạm 15 phút sau 5 lần sai
-- trong 15 phút. Bảng này không chứa mật khẩu, chỉ đếm + mốc thời gian.

CREATE TABLE IF NOT EXISTS login_attempts (
  email TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  first_fail_at TEXT NOT NULL,
  locked_until TEXT
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_locked
  ON login_attempts (locked_until);
