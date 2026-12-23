// Cổng MCP cho trợ lý AI (anh Đoàn chốt 23/12/2026) — Tài chính gia đình.
// Khóa riêng từng agent, máy chủ chỉ lưu băm SHA-256, thu hồi từng khóa.
// Phạm vi read = số liệu vận hành tổng hợp (không tên/email/số tiền của khách);
// family_summary chỉ chạy khi khóa được cấp account_scope đúng 1 gia đình và chỉ trả số đếm.
// Việc nhạy cảm (tiền/xóa/gửi tin/đổi giá) không tự làm: khóa write tạo yêu cầu chờ duyệt.
import { json, err, sha256Hex, todayUTC, addDaysUTC, logAudit, parseJsonBody } from "./_lib.js";

let schemaReady = false;
export async function ensureMcpSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mcp_keys (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'read', account_scope TEXT DEFAULT '',
      revoked INTEGER DEFAULT 0, created_at TEXT, last_used_at TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mcp_audit (
      id TEXT PRIMARY KEY, key_id TEXT, tool TEXT, ok INTEGER, detail TEXT, created_at TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mcp_requests (
      id TEXT PRIMARY KEY, key_id TEXT, title TEXT, detail TEXT,
      status TEXT DEFAULT 'pending', created_at TEXT, decided_at TEXT, decided_by TEXT)`),
  ]);
  schemaReady = true;
}

const clip = (v, n) => String(v ?? "").slice(0, n);
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nowISO = () => new Date().toISOString();

async function mcpAudit(env, keyId, tool, ok, detail) {
  try {
    await env.DB.prepare("INSERT INTO mcp_audit VALUES (?,?,?,?,?,?)")
      .bind(uid("ma"), keyId || null, clip(tool, 80), ok ? 1 : 0, clip(detail || "", 300), nowISO()).run();
    await env.DB.prepare("DELETE FROM mcp_audit WHERE id NOT IN (SELECT id FROM mcp_audit ORDER BY created_at DESC LIMIT 2000)").run();
  } catch (e) { /* nhật ký lỗi không chặn việc chính */ }
}

async function one(env, sql, ...binds) {
  const r = await env.DB.prepare(sql).bind(...binds).first();
  return r ? r.n : 0;
}

export async function mcpCounts(env) {
  const today = todayUTC(), in7 = addDaysUTC(today, 7);
  const trialWhere = "plan='pro' AND pro_until>=? AND trial_used=1 AND pro_until<=date(created_at,'+30 days')";
  const lastBk = await env.DB.prepare("SELECT created_at,total_rows,size_bytes FROM backups ORDER BY created_at DESC LIMIT 1").first().catch(() => null);
  return {
    users_total: await one(env, "SELECT COUNT(*) AS n FROM users"),
    users_lifetime: await one(env, "SELECT COUNT(*) AS n FROM users WHERE plan='lifetime'"),
    users_pro_active: await one(env, "SELECT COUNT(*) AS n FROM users WHERE plan='pro' AND pro_until>=?", today),
    users_pro_expired: await one(env, "SELECT COUNT(*) AS n FROM users WHERE plan='pro' AND (pro_until IS NULL OR pro_until<?)", today),
    users_free: await one(env, "SELECT COUNT(*) AS n FROM users WHERE plan='free'"),
    trial_active: await one(env, `SELECT COUNT(*) AS n FROM users WHERE ${trialWhere}`, today),
    trial_expiring_7d: await one(env, `SELECT COUNT(*) AS n FROM users WHERE ${trialWhere} AND pro_until<=?`, today, in7),
    users_new_7d: await one(env, "SELECT COUNT(*) AS n FROM users WHERE created_at>=datetime('now','-7 days')"),
    users_new_30d: await one(env, "SELECT COUNT(*) AS n FROM users WHERE created_at>=datetime('now','-30 days')"),
    families_total: await one(env, "SELECT COUNT(*) AS n FROM families"),
    members_approved: await one(env, "SELECT COUNT(*) AS n FROM family_members WHERE status='approved'"),
    members_pending: await one(env, "SELECT COUNT(*) AS n FROM family_members WHERE status='pending'"),
    join_requests_pending: await one(env, "SELECT COUNT(*) AS n FROM join_requests WHERE status='pending'"),
    transactions_30d_count: await one(env, "SELECT COUNT(*) AS n FROM transactions WHERE created_at>=datetime('now','-30 days')"),
    mcp_keys_active: await one(env, "SELECT COUNT(*) AS n FROM mcp_keys WHERE revoked=0"),
    mcp_requests_pending: await one(env, "SELECT COUNT(*) AS n FROM mcp_requests WHERE status='pending'"),
    last_backup: lastBk ? { at: lastBk.created_at, total_rows: lastBk.total_rows, size_bytes: lastBk.size_bytes } : null,
  };
}

async function mcpAuth(env, request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const h = await sha256Hex("qltc-mcp:" + m[1].trim());
  const row = await env.DB.prepare("SELECT id,name,scope,account_scope,revoked FROM mcp_keys WHERE key_hash=?").bind(h).first();
  if (!row || row.revoked) return null;
  await env.DB.prepare("UPDATE mcp_keys SET last_used_at=? WHERE id=?").bind(nowISO(), row.id).run();
  return row;
}

export async function handleMcp(env, request) {
  await ensureMcpSchema(env);
  let body = null;
  try { body = await request.json(); } catch (e) { /* báo lỗi dưới */ }
  const id = body && body.id !== undefined ? body.id : null;
  const reply = (result) => json({ jsonrpc: "2.0", id, result });
  const rpcErr = (code, message) => json({ jsonrpc: "2.0", id, error: { code, message } });
  if (!body || body.jsonrpc !== "2.0" || !body.method)
    return rpcErr(-32600, "Yêu cầu MCP chưa đúng định dạng JSON-RPC 2.0.");
  if (body.method === "initialize")
    return reply({
      protocolVersion: "2024-11-05", capabilities: { tools: {} },
      serverInfo: { name: "Tai Chinh Gia Dinh Xuan Doan AI", version: "1.0.0" },
      instructions: "Khóa read chỉ xem số liệu vận hành tổng hợp, không xem dữ liệu riêng/số tiền của gia đình nào. family_summary chỉ chạy khi khóa được cấp đúng phạm vi một gia đình và chỉ trả số đếm. Việc nhạy cảm (tiền, xóa, gửi tin, đổi giá) không làm qua MCP: dùng approval_request_create (khóa write) để tạo yêu cầu chờ anh Đoàn duyệt.",
    });
  if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
  if (body.method === "ping") return reply({});
  const key = await mcpAuth(env, request);
  if (!key) {
    await mcpAudit(env, null, body.method, 0, "khóa sai/thu hồi");
    return rpcErr(-32001, "Khóa kết nối chưa đúng hoặc đã bị thu hồi. Gắn khóa riêng của agent vào tiêu đề Authorization dạng Bearer.");
  }
  const canWrite = key.scope === "write";
  const tools = [
    ["system_status", "Trạng thái hệ thống Tài chính gia đình: tổng tài khoản/gia đình, yêu cầu vào nhà chờ, sao lưu gần nhất, khóa MCP đang hoạt động. Không chứa dữ liệu riêng.", {}],
    ["ops_summary", "Số liệu vận hành tổng hợp: tài khoản Trọn đời/Pro còn hạn/hết hạn/Free, dùng thử còn hạn và sắp hết 7 ngày, tài khoản mới 7/30 ngày, gia đình, thành viên, yêu cầu chờ, số giao dịch 30 ngày (chỉ đếm, không số tiền).", {}],
    ["pending_work", "Việc đang chờ xử lý: yêu cầu xin vào gia đình chờ duyệt, thành viên chờ, dùng thử sắp hết 7 ngày, yêu cầu MCP chờ duyệt (mã, tiêu đề, agent, lúc tạo).", {}],
    ["family_summary", "Số đếm của đúng một gia đình mà khóa được cấp phạm vi (thành viên, giao dịch tháng này, ngân sách, khoản định kỳ). Khóa không có phạm vi gia đình thì bị chặn; không trả tên/số tiền.", { family_id: { type: "string", description: "Bỏ trống = gia đình của khóa; ghi khác sẽ bị chặn" } }],
    ["approval_requests_list", "Danh sách yêu cầu chờ duyệt do chính khóa này tạo (mới nhất trước, tối đa 20).", {}],
  ];
  if (canWrite) tools.push(["approval_request_create", "Tạo yêu cầu việc nhạy cảm chờ anh Đoàn duyệt (tiền/xóa/gửi tin/đổi giá không tự làm qua MCP). Trả mã yêu cầu, trạng thái pending.", { title: { type: "string" }, detail: { type: "string" } }]);
  if (body.method === "tools/list")
    return reply({ tools: tools.map(([name, description, props]) => ({ name, description, inputSchema: { type: "object", properties: props } })) });
  if (body.method !== "tools/call") return rpcErr(-32601, "Chưa hỗ trợ yêu cầu này: " + body.method);
  const name = body.params && body.params.name, args = (body.params && body.params.arguments) || {};
  const text = (o) => reply({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o, null, 2) }] });
  const fail = async (msg) => { await mcpAudit(env, key.id, name, 0, msg); return reply({ content: [{ type: "text", text: msg }], isError: true }); };
  try {
    let out = null;
    if (name === "system_status") {
      const c = await mcpCounts(env);
      out = { app: "Tài chính gia đình", host: "tc.thiennhanland.vn", time: nowISO(), agent: key.name, scope: key.scope,
        account_scope: key.account_scope ? "đã cấp 1 gia đình" : "không",
        users_total: c.users_total, families_total: c.families_total,
        join_requests_pending: c.join_requests_pending, mcp_keys_active: c.mcp_keys_active,
        mcp_requests_pending: c.mcp_requests_pending, last_backup: c.last_backup };
    } else if (name === "ops_summary") out = await mcpCounts(env);
    else if (name === "pending_work") {
      const c = await mcpCounts(env);
      const reqs = await env.DB.prepare(
        "SELECT r.id,r.title,r.created_at,k.name AS agent FROM mcp_requests r LEFT JOIN mcp_keys k ON k.id=r.key_id WHERE r.status='pending' ORDER BY r.created_at DESC LIMIT 20").all();
      out = { join_requests_pending: c.join_requests_pending, members_pending: c.members_pending,
        trial_expiring_7d: c.trial_expiring_7d, mcp_requests_pending: reqs.results || [] };
    } else if (name === "family_summary") {
      if (!key.account_scope)
        return fail("Khóa này không được cấp phạm vi gia đình nào nên không xem được số liệu của gia đình. Nhờ quản trị cấp khóa có phạm vi đúng gia đình đó.");
      if (args.family_id && String(args.family_id) !== key.account_scope)
        return fail("Ngoài phạm vi khóa: khóa chỉ được xem gia đình đã cấp, không xem gia đình khác.");
      const f = key.account_scope;
      out = {
        members_approved: await one(env, "SELECT COUNT(*) AS n FROM family_members WHERE family_id=? AND status='approved'", f),
        members_pending: await one(env, "SELECT COUNT(*) AS n FROM family_members WHERE family_id=? AND status='pending'", f),
        transactions_this_month_count: await one(env, "SELECT COUNT(*) AS n FROM transactions WHERE family_id=? AND substr(transaction_date,1,7)=substr(date('now'),1,7)", f),
        budgets_count: await one(env, "SELECT COUNT(*) AS n FROM budgets WHERE family_id=?", f),
        recurring_count: await one(env, "SELECT COUNT(*) AS n FROM recurring_items WHERE family_id=?", f),
        join_requests_pending: await one(env, "SELECT COUNT(*) AS n FROM join_requests WHERE family_id=? AND status='pending'", f),
        note: "Chỉ số đếm của gia đình được cấp phạm vi; không có tên/số tiền.",
      };
    } else if (name === "approval_requests_list") {
      const r = await env.DB.prepare("SELECT id,title,detail,status,created_at,decided_at FROM mcp_requests WHERE key_id=? ORDER BY created_at DESC LIMIT 20").bind(key.id).all();
      out = r.results || [];
    } else if (name === "approval_request_create") {
      if (!canWrite) return fail("Khóa read không tạo được yêu cầu. Cần khóa write do quản trị cấp.");
      const title = clip(String(args.title || "").trim(), 200);
      if (title.length < 5) return fail("Tiêu đề yêu cầu quá ngắn, ghi rõ việc cần duyệt giúp em.");
      const rid = uid("yc");
      await env.DB.prepare("INSERT INTO mcp_requests VALUES (?,?,?,?,?,?,NULL,NULL)")
        .bind(rid, key.id, title, clip(String(args.detail || ""), 2000), "pending", nowISO()).run();
      out = { id: rid, status: "pending", note: "Đã tạo yêu cầu chờ anh Đoàn duyệt trong Quản trị. MCP không tự làm việc nhạy cảm." };
    } else return fail("Chưa có công cụ này: " + name + ". Gọi tools/list để xem công cụ khóa này được dùng.");
    await mcpAudit(env, key.id, name, 1, "");
    return text(out);
  } catch (e) { return fail("Lỗi: " + ((e && e.message) || e)); }
}

// ---------- Quản trị khóa MCP (gọi từ /api/admin/* sau cổng quản trị) ----------
export async function adminMcpKeys(env, request, method, seg, adminUser) {
  await ensureMcpSchema(env);
  if (seg.length === 2 && method === "GET") {
    const keys = await env.DB.prepare("SELECT id,name,scope,account_scope,revoked,created_at,last_used_at FROM mcp_keys ORDER BY created_at DESC").all();
    const reqs = await env.DB.prepare("SELECT r.id,r.title,r.detail,r.status,r.created_at,k.name AS agent FROM mcp_requests r LEFT JOIN mcp_keys k ON k.id=r.key_id ORDER BY r.created_at DESC LIMIT 30").all();
    const audit = await env.DB.prepare("SELECT a.tool,a.ok,a.detail,a.created_at,k.name AS agent FROM mcp_audit a LEFT JOIN mcp_keys k ON k.id=a.key_id ORDER BY a.created_at DESC LIMIT 30").all();
    return json({ ok: true, keys: keys.results || [], requests: reqs.results || [], audit: audit.results || [] });
  }
  if (seg.length === 2 && method === "POST") {
    const body = await parseJsonBody(request);
    const name = clip(String((body && body.name) || "").trim(), 80);
    if (name.length < 2) return err("Xin ghi tên agent để nhận diện khóa.", 400);
    const scope = body && body.scope === "write" ? "write" : "read";
    const acct = clip(String((body && body.account_scope) || "").trim(), 80);
    if (acct) {
      const fam = await env.DB.prepare("SELECT id FROM families WHERE id=?").bind(acct).first();
      if (!fam) return err("Mã phạm vi gia đình chưa đúng (không thấy gia đình này).", 400);
    }
    const raw = "tcmcp_" + [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, "0")).join("");
    const kid = uid("mk");
    await env.DB.prepare("INSERT INTO mcp_keys VALUES (?,?,?,?,?,0,?,NULL)")
      .bind(kid, name, await sha256Hex("qltc-mcp:" + raw), scope, acct, nowISO()).run();
    await logAudit(env, request, { userId: adminUser.id, email: adminUser.email, action: "mcp_key_create", detail: name + " " + scope + (acct ? " pham-vi-1-gia-dinh" : "") });
    return json({ ok: true, id: kid, name, scope, account_scope: acct, key: raw, note: "Khóa chỉ hiện lần này, sao chép gửi riêng cho agent. Máy chủ chỉ lưu bản băm." });
  }
  if (seg[2] === "revoke" && method === "POST") {
    const body = await parseJsonBody(request);
    const row = await env.DB.prepare("SELECT name FROM mcp_keys WHERE id=?").bind(String((body && body.id) || "")).first();
    if (!row) return err("Không thấy khóa này.", 404);
    await env.DB.prepare("UPDATE mcp_keys SET revoked=1 WHERE id=?").bind(String(body.id)).run();
    await logAudit(env, request, { userId: adminUser.id, email: adminUser.email, action: "mcp_key_revoke", detail: row.name });
    return json({ ok: true });
  }
  return err("Không tìm thấy.", 404);
}

export async function adminMcpRequestDecide(env, request, adminUser) {
  await ensureMcpSchema(env);
  const body = await parseJsonBody(request);
  const row = await env.DB.prepare("SELECT title,status FROM mcp_requests WHERE id=?").bind(String((body && body.id) || "")).first();
  if (!row) return err("Không thấy yêu cầu này.", 404);
  if (row.status !== "pending") return err("Yêu cầu này đã xử lý rồi.", 400);
  const st = body && body.decision === "approve" ? "approved" : "rejected";
  await env.DB.prepare("UPDATE mcp_requests SET status=?,decided_at=?,decided_by=? WHERE id=?")
    .bind(st, nowISO(), adminUser.email || "quản trị", String(body.id)).run();
  await logAudit(env, request, { userId: adminUser.id, email: adminUser.email, action: "mcp_request_" + st, detail: row.title });
  return json({ ok: true, status: st });
}
