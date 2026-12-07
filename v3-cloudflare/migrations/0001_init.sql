-- QLTC v3 — migration 0001: schema khởi tạo
-- D1 (SQLite). ID dùng crypto.randomUUID(), thời gian lưu ISO text.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  pass_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT UNIQUE NOT NULL,
  savings_goal INTEGER NOT NULL DEFAULT 0,
  opening_balance INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS family_members (
  family_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member', 'viewer')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  PRIMARY KEY (family_id, user_id)
);

CREATE TABLE IF NOT EXISTS join_requests (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (family_id, user_id)
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('thu', 'chi')),
  category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  transaction_date TEXT NOT NULL,
  member_name TEXT NOT NULL DEFAULT 'Chung cả nhà',
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budgets (
  family_id TEXT NOT NULL,
  category TEXT NOT NULL,
  limit_amount INTEGER NOT NULL,
  PRIMARY KEY (family_id, category)
);

CREATE TABLE IF NOT EXISTS recurring_items (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  amount INTEGER NOT NULL,
  day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 28),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_categories (
  family_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (family_id, type, name)
);

CREATE TABLE IF NOT EXISTS member_labels (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (family_id, name)
);

CREATE INDEX IF NOT EXISTS idx_transactions_family_date
  ON transactions (family_id, transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_families_invite_code
  ON families (invite_code);
CREATE INDEX IF NOT EXISTS idx_join_requests_family
  ON join_requests (family_id);
