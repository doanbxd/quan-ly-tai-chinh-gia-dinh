// QLTC backup worker (v3.9.11) — sao lưu tự động D1 qltc-db hằng ngày
// 02:00 giờ Việt Nam. Chỉ chạy theo lịch cron, không có địa chỉ web
// công khai (fetch trả 404). Logic xuất bản sao giữ đồng bộ với
// runBackup() trong functions/_lib.js của app chính.

const BACKUP_KEEP = 14;
const BACKUP_TABLES = [
  "users", "families", "family_members", "join_requests", "transactions",
  "budgets", "recurring_items", "custom_categories", "member_labels",
  "user_totp", "totp_recovery_codes", "audit_log",
];

async function ensureTables(env) {
  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS backups (
         id TEXT PRIMARY KEY, created_at TEXT NOT NULL, source TEXT NOT NULL,
         row_counts TEXT NOT NULL, total_rows INTEGER NOT NULL,
         size_bytes INTEGER NOT NULL, chunk_count INTEGER NOT NULL)`,
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS backup_chunks (
         backup_id TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL,
         PRIMARY KEY (backup_id, idx))`,
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS audit_log (
         id TEXT PRIMARY KEY, user_id TEXT, email TEXT, action TEXT NOT NULL,
         detail TEXT, ip TEXT, created_at TEXT NOT NULL)`,
    ),
  ]);
}

async function runBackup(env) {
  await ensureTables(env);
  const data = {
    app: "quan-ly-tai-chinh-gia-dinh", version: "3.9.11",
    created_at: new Date().toISOString(), tables: {},
  };
  const rowCounts = {};
  let total = 0;
  for (const table of BACKUP_TABLES) {
    try {
      const rows = await env.DB.prepare(`SELECT * FROM ${table}`).all();
      data.tables[table] = rows.results || [];
    } catch (e) {
      data.tables[table] = []; // bảng chưa tạo (vd chưa ai bật 2FA)
    }
    rowCounts[table] = data.tables[table].length;
    total += rowCounts[table];
  }
  const jsonText = JSON.stringify(data);
  const id = crypto.randomUUID();
  const chunkSize = 400000;
  const chunks = [];
  for (let i = 0; i < jsonText.length; i += chunkSize) {
    chunks.push(jsonText.slice(i, i + chunkSize));
  }
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO backups (id, created_at, source, row_counts, total_rows, size_bytes, chunk_count) VALUES (?, ?, 'cron', ?, ?, ?, ?)",
    ).bind(id, data.created_at, JSON.stringify(rowCounts), total, jsonText.length, chunks.length),
    ...chunks.map((c, idx) =>
      env.DB.prepare("INSERT INTO backup_chunks (backup_id, idx, data) VALUES (?, ?, ?)").bind(id, idx, c),
    ),
    env.DB.prepare(
      "INSERT INTO audit_log (id, user_id, email, action, detail, ip, created_at) VALUES (?, NULL, NULL, 'backup_cron', ?, NULL, ?)",
    ).bind(crypto.randomUUID(), "rows=" + total + " bytes=" + jsonText.length, data.created_at),
  ]);
  const old = await env.DB.prepare(
    "SELECT id FROM backups ORDER BY created_at DESC LIMIT -1 OFFSET ?",
  ).bind(BACKUP_KEEP).all();
  for (const r of old.results || []) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM backup_chunks WHERE backup_id = ?").bind(r.id),
      env.DB.prepare("DELETE FROM backups WHERE id = ?").bind(r.id),
    ]);
  }
  return { id, total, size: jsonText.length };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runBackup(env));
  },
  async fetch() {
    return new Response("Không tìm thấy.", { status: 404 });
  },
};
