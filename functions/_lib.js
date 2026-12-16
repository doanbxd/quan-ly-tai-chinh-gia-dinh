// QLTC v3 — thư viện dùng chung cho Pages Functions.
// File gạch dưới (_) không thành route. Không chứa secret nào.

export const SESSION_COOKIE = "qltc_session";
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 ngày (giây)

export const DEFAULT_CATEGORIES = {
  thu: ["Lương", "Thưởng", "Kinh doanh", "Đầu tư", "Thu nhập khác"],
  chi: [
    "Ăn uống",
    "Nhà ở / Thuê nhà",
    "Điện · Nước · Internet",
    "Đi lại / Xăng xe",
    "Giáo dục",
    "Y tế",
    "Mua sắm",
    "Giải trí",
    "Bảo hiểm",
    "Tiết kiệm",
    "Chi khác",
  ],
};

// ---------- JSON / lỗi ----------

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

export function err(message, status = 400) {
  return json({ error: message }, status);
}

// ---------- Cookie / phiên ----------

export function parseCookies(request) {
  const out = {};
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookieHeader(token, request) {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}${secure}`;
}

export function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

function newSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createSession(env, userId) {
  const token = newSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_MAX_AGE * 1000);
  await env.DB.prepare(
    "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(token, userId, expires.toISOString(), now.toISOString())
    .run();
  return token;
}

export async function getUserFromRequest(env, request) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT user_id, expires_at FROM sessions WHERE token = ?",
  )
    .bind(token)
    .first();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
    return null;
  }
  const user = await env.DB.prepare(
    "SELECT id, email, display_name, phone FROM users WHERE id = ?",
  )
    .bind(row.user_id)
    .first();
  return user || null;
}

export async function deleteSession(env, request) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (token) {
    await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
  }
}

export function currentSessionToken(request) {
  return parseCookies(request)[SESSION_COOKIE] || null;
}

export async function deleteOtherSessions(env, userId, keepToken) {
  if (keepToken) {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token != ?")
      .bind(userId, keepToken)
      .run();
  } else {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
  }
}

// ---------- Chống dò mật khẩu đăng nhập ----------
// Quá 5 lần sai trong 15 phút cho 1 email thì khóa tạm 15 phút.

export const LOGIN_MAX_FAILS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

/** Trả số phút còn bị khóa (> 0) nếu email đang bị khóa, ngược lại 0. */
export async function loginLockRemainingMinutes(env, email) {
  const row = await env.DB.prepare(
    "SELECT locked_until FROM login_attempts WHERE email = ?",
  )
    .bind(email)
    .first();
  if (!row || !row.locked_until) return 0;
  const remain = new Date(row.locked_until).getTime() - Date.now();
  return remain > 0 ? Math.ceil(remain / 60000) : 0;
}

/** Ghi 1 lần đăng nhập sai. Trả { fails, justLocked } — justLocked true
 *  khi lần sai này vừa chạm ngưỡng khóa. Lần sai được đếm cả khi email
 *  chưa có tài khoản, để không lộ tài khoản nào tồn tại. */
export async function recordFailedLogin(env, email) {
  const now = new Date();
  const row = await env.DB.prepare(
    "SELECT fail_count, first_fail_at FROM login_attempts WHERE email = ?",
  )
    .bind(email)
    .first();
  if (!row) {
    await env.DB.prepare(
      "INSERT INTO login_attempts (email, fail_count, first_fail_at, locked_until) VALUES (?, 1, ?, NULL)",
    )
      .bind(email, now.toISOString())
      .run();
    return { fails: 1, justLocked: false };
  }
  const firstFail = new Date(row.first_fail_at).getTime();
  // Hết cửa sổ 15 phút thì đếm lại từ đầu.
  if (Number.isNaN(firstFail) || now.getTime() - firstFail > LOGIN_WINDOW_MS) {
    await env.DB.prepare(
      "UPDATE login_attempts SET fail_count = 1, first_fail_at = ?, locked_until = NULL WHERE email = ?",
    )
      .bind(now.toISOString(), email)
      .run();
    return { fails: 1, justLocked: false };
  }
  const fails = (row.fail_count || 0) + 1;
  if (fails >= LOGIN_MAX_FAILS) {
    const lockedUntil = new Date(now.getTime() + LOGIN_LOCK_MS).toISOString();
    await env.DB.prepare(
      "UPDATE login_attempts SET fail_count = ?, locked_until = ? WHERE email = ?",
    )
      .bind(fails, lockedUntil, email)
      .run();
    return { fails, justLocked: true };
  }
  await env.DB.prepare(
    "UPDATE login_attempts SET fail_count = ? WHERE email = ?",
  )
    .bind(fails, email)
    .run();
  return { fails, justLocked: false };
}

/** Đăng nhập đúng thì xóa đếm sai của email đó. */
export async function clearFailedLogin(env, email) {
  await env.DB.prepare("DELETE FROM login_attempts WHERE email = ?").bind(email).run();
}

// ---------- Mật khẩu: PBKDF2-SHA256, muối riêng, 100.000 vòng ----------

const PBKDF2_ITERATIONS = 100000;

function b64encode(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64decode(str) {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    32 * 8,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64encode(salt)}$${b64encode(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, stored) {
  try {
    const parts = stored.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iterations = parseInt(parts[1], 10);
    const salt = b64decode(parts[2]);
    const expected = b64decode(parts[3]);
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      key,
      expected.length * 8,
    );
    const actual = new Uint8Array(bits);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

// ---------- Quyền ----------

/** Quản trị viên: email trùng ADMIN_EMAIL trong wrangler.toml [vars]
 *  (không phân biệt hoa thường). ADMIN_EMAIL trống/chưa đặt thì
 *  không có ai là admin — mục Quản trị ẩn với mọi tài khoản. */
export function isAdminEmail(env, email) {
  const admin = typeof env.ADMIN_EMAIL === "string" ? env.ADMIN_EMAIL.trim().toLowerCase() : "";
  return !!admin && typeof email === "string" && email.trim().toLowerCase() === admin;
}

/** Trả role ('owner'|'member'|'viewer') nếu user là thành viên approved, ngược lại null. */
export async function requireMember(env, familyId, userId) {
  const row = await env.DB.prepare(
    "SELECT role FROM family_members WHERE family_id = ? AND user_id = ? AND status = 'approved'",
  )
    .bind(familyId, userId)
    .first();
  return row ? row.role : null;
}

export async function getFamily(env, familyId) {
  return env.DB.prepare("SELECT * FROM families WHERE id = ?").bind(familyId).first();
}

// ---------- Gói dùng thử Pro (mới ở v3.3) ----------
// plan: 'free' | 'pro' | 'lifetime'. pro_until: ngày hết hạn Pro (YYYY-MM-DD).
// trial_used: 1 = đã dùng (hoặc đang dùng) lượt dùng thử miễn phí.
// Từ v3.8.5 (16/12/2026, anh Đoàn chốt): dùng thử 7 ngày, đủ mọi tính năng
// Pro như bản trả phí (plan='pro' ngay lúc đăng ký, không khóa tính năng nào).

export const TRIAL_DAYS = 7;
/** Tối đa 4 người một gia đình (mới ở v3.8, anh chốt 07/12): tính cả Chủ hộ. */
export const MAX_FAMILY_MEMBERS = 4;
export const FAMILY_FULL_MSG =
  "Gia đình đã đủ 4 người (tối đa 4 người, tính cả Chủ hộ).";
export const PRO_UPGRADE_URL = "https://zalo.me/0909889678";
export const PRO_REQUIRED_MSG =
  "Tính năng này chỉ có ở gói Pro. Muốn dùng thì chuyển khoản rồi nhắn Zalo 0909 889 678 để báo chuyển khoản, anh duyệt là dùng được ngay.";
/** Thông báo khóa hẳn (mới ở v3.6): hết thời gian dùng thử mà không mua thì
 *  khóa hẳn — không vào sổ, không ghi, không xem được dữ liệu. */
export const LOCKED_MSG =
  "Tài khoản của bạn đã hết thời gian dùng thử. Để dùng tiếp, bạn chuyển khoản rồi nhắn Zalo 0909 889 678 cho Xuân Đoàn AI để báo chuyển khoản — anh duyệt là dùng được ngay, dữ liệu cũ vẫn còn nguyên.";

export function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysUTC(dateStr, days) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Trả { plan, pro_until, trial_used, trial_days_left, is_pro, locked }.
 *  plan 'pro' mà đã qua pro_until thì tự hạ về 'free' trong DB (không cần cron).
 *  trial_days_left: số ngày Pro còn lại (tính tới hết ngày pro_until);
 *  lifetime thì null (không hết hạn).
 *  Luật khóa hẳn (mới ở v3.6): KHÔNG còn gói Free dùng mãi — tài khoản nào
 *  không Pro/Trọn đời thì locked = true (hết dùng thử mà không mua, hoặc bị
 *  admin bấm "Khóa lại"). Quản trị viên (v3.8.7) luôn là Trọn đời/Pro
 *  đầy đủ bất kể plan trong DB — chủ app không bị mời mua như khách,
 *  không bao giờ bị khóa. Đăng nhập vẫn thành công để hiện màn hình khóa. */
export async function getPlanStatus(env, userId) {
  const row = await env.DB.prepare(
    "SELECT plan, pro_until, trial_used, email, created_at FROM users WHERE id = ?",
  )
    .bind(userId)
    .first();
  const plan =
    row && (row.plan === "pro" || row.plan === "lifetime" || row.plan === "free")
      ? row.plan
      : "free";
  const proUntil = row && row.pro_until ? String(row.pro_until) : null;
  const trialUsed = row && row.trial_used ? 1 : 0;
  const admin = row && row.email ? isAdminEmail(env, row.email) : false;
  if (admin) {
    return { plan: "lifetime", pro_until: null, trial_used: trialUsed, trial_days_left: null, is_pro: true, is_trial: false, locked: false };
  }
  if (plan === "lifetime") {
    return { plan: "lifetime", pro_until: null, trial_used: trialUsed, trial_days_left: null, is_pro: true, is_trial: false, locked: false };
  }
  if (plan === "pro" && proUntil && proUntil >= todayUTC()) {
    // Số ngày Pro còn lại, tính theo ngày (không tính giờ): ngày đăng ký
    // trial thì còn đúng 7 ngày; tới ngày pro_until thì còn 0 ngày
    // nhưng vẫn dùng Pro tới hết ngày đó.
    const days = Math.max(
      0,
      Math.round(
        (new Date(proUntil + "T00:00:00Z").getTime() - new Date(todayUTC() + "T00:00:00Z").getTime()) / 86400000,
      ),
    );
    // is_trial: đang trong lượt dùng thử (chưa trả tiền). trial_used vẫn = 1
    // sau khi mua nên không dùng nó để nhận diện; lượt thử kết thúc tối đa
    // 30 ngày sau ngày đăng ký (bản cũ 30 ngày, bản mới 7 ngày), còn Pro trả
    // tiền thì pro_until xa hơn hẳn mốc đó.
    const createdDate = row && row.created_at ? String(row.created_at).slice(0, 10) : null;
    const isTrial = !!trialUsed && !!createdDate && proUntil <= addDaysUTC(createdDate, 30);
    return { plan: "pro", pro_until: proUntil, trial_used: trialUsed, trial_days_left: days, is_pro: true, is_trial: isTrial, locked: false };
  }
  if (plan === "pro") {
    // Hết hạn: tự hạ về free, giữ lại pro_until để biết đã từng dùng thử.
    await env.DB.prepare("UPDATE users SET plan = 'free' WHERE id = ?").bind(userId).run();
  }
  return { plan: "free", pro_until: proUntil, trial_used: trialUsed, trial_days_left: 0, is_pro: false, is_trial: false, locked: !admin };
}

/** Trả plan status nếu tài khoản đang Pro, ngược lại null. */
export async function requirePro(env, userId) {
  const s = await getPlanStatus(env, userId);
  return s.is_pro ? s : null;
}

/** Trả plan status nếu tài khoản KHÔNG bị khóa, ngược lại null. */
export async function requireActive(env, userId) {
  const s = await getPlanStatus(env, userId);
  return s.locked ? null : s;
}

// ---------- Gói theo gia đình (mới ở v3.8) ----------
// 1 người mua thì cả gia đình cùng dùng Pro (tối đa 4 người, tính cả
// Chủ hộ). Gói hiệu lực của 1 gia đình = gói của Chủ hộ (role='owner').
// Chủ hộ hết hạn thì mỗi người tự theo gói riêng của mình.

/** Số thành viên đã duyệt của gia đình. */
export async function countApprovedMembers(env, familyId) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM family_members WHERE family_id = ? AND status = 'approved'",
  )
    .bind(familyId)
    .first();
  return row ? Number(row.n) || 0 : 0;
}

/** Id Chủ hộ của gia đình (role='owner', đã duyệt), không có thì null. */
export async function getFamilyOwnerId(env, familyId) {
  const row = await env.DB.prepare(
    "SELECT user_id FROM family_members WHERE family_id = ? AND role = 'owner' AND status = 'approved' LIMIT 1",
  )
    .bind(familyId)
    .first();
  return row ? row.user_id : null;
}

/** Gói hiệu lực của gia đình = gói của Chủ hộ; null nếu không có Chủ hộ. */
export async function getFamilyPlanStatus(env, familyId) {
  const ownerId = await getFamilyOwnerId(env, familyId);
  if (!ownerId) return null;
  return getPlanStatus(env, ownerId);
}

/** Gói hiệu lực của user trong 1 gia đình: Chủ hộ Pro thì cả nhà Pro
 *  (trả kèm family_pro: true), ngược lại dùng gói riêng của user. */
export async function getEffectivePlanStatus(env, userId, familyId) {
  const fam = await getFamilyPlanStatus(env, familyId);
  if (fam && fam.is_pro) return { ...fam, family_pro: true };
  return getPlanStatus(env, userId);
}

/** Gói hiệu lực chung của user (cho /api/auth/me + màn hình khóa): gói
 *  riêng của mình, hoặc gói của bất kỳ gia đình nào mình là thành viên
 *  mà Chủ hộ đang Pro — lúc đó locked = false để không hiện màn khóa sai
 *  cho người nhà. Chưa vào gia đình nào thì giữ luật cũ theo gói riêng. */
export async function getUserEffectiveStatus(env, userId) {
  const own = await getPlanStatus(env, userId);
  if (!own.locked) return own;
  const fams = await env.DB.prepare(
    "SELECT family_id FROM family_members WHERE user_id = ? AND status = 'approved'",
  )
    .bind(userId)
    .all();
  for (const f of fams.results || []) {
    const fs = await getFamilyPlanStatus(env, f.family_id);
    if (fs && fs.is_pro) return { ...fs, family_pro: true, locked: false };
  }
  return own;
}

// ---------- Validate ----------

export function isValidEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function isValidDate(str) {
  if (typeof str !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isPositiveInt(v) {
  return Number.isInteger(v) && v > 0;
}

export function isNonNegInt(v) {
  return Number.isInteger(v) && v >= 0;
}

export async function parseJsonBody(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    return null; // JSON sai
  }
}

// ---------- Danh mục ----------

export async function getCategories(env, familyId) {
  const out = { thu: [...DEFAULT_CATEGORIES.thu], chi: [...DEFAULT_CATEGORIES.chi] };
  const rows = await env.DB.prepare(
    "SELECT type, name FROM custom_categories WHERE family_id = ? ORDER BY name",
  )
    .bind(familyId)
    .all();
  for (const r of rows.results || []) {
    if (r.type === "thu" || r.type === "chi") out[r.type].push(r.name);
  }
  return out;
}

// ---------- Mã mời ----------

export function genInviteCode() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => chars[b % chars.length]).join("");
}

export function publicUser(user) {
  return { id: user.id, email: user.email, display_name: user.display_name, phone: user.phone || null };
}

/** Chuẩn hóa số điện thoại Việt Nam (mới ở v3.8.8): chấp nhận dạng
 *  0xxxxxxxxx (10 số), +84xxxxxxxxx hoặc 84xxxxxxxxx, có thể kèm khoảng
 *  trắng/chấm/gạch ngang. Trả về dạng 0xxxxxxxxx, sai định dạng thì null. */
export function normalizePhoneVN(input) {
  if (typeof input !== "string") return null;
  const compact = input.trim().replace(/[\s.\-()]/g, "");
  let digits = null;
  if (/^\+84\d{9}$/.test(compact)) digits = "0" + compact.slice(3);
  else if (/^84\d{9}$/.test(compact)) digits = "0" + compact.slice(2);
  else if (/^0\d{9}$/.test(compact)) digits = compact;
  if (!digits || digits[1] === "0") return null;
  return digits;
}
/** Tự áp migration 0004_phone.sql qua binding D1 (v3.8.8): token deploy
 *  không có quyền D1 và máy anh có lúc tắt, nên app tự kiểm tra cột phone
 *  khi chạy — chưa có thì thêm cột + ghi sổ d1_migrations (để sau này chạy
 *  `wrangler d1 migrations apply --remote` sẽ bỏ qua, không lỗi trùng cột).
 *  Chỉ chạy 1 lần mỗi isolate; hai isolate chạy cùng lúc thì bên thua lỗi
 *  "duplicate column" sẽ kiểm tra lại và đi tiếp. */
let phoneColumnReady = null;
export function ensurePhoneColumn(env) {
  if (!phoneColumnReady) {
    phoneColumnReady = (async () => {
      const info = await env.DB.prepare("PRAGMA table_info(users)").all();
      const cols = (info.results || []).map((r) => r.name);
      if (!cols.includes("phone")) {
        try {
          await env.DB.prepare("ALTER TABLE users ADD COLUMN phone TEXT").run();
        } catch (e) {
          const again = await env.DB.prepare("PRAGMA table_info(users)").all();
          if (!(again.results || []).some((r) => r.name === "phone")) throw e;
        }
      }
      try {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0004_phone.sql')",
        ).run();
      } catch (e) { /* DB chưa có bảng d1_migrations thì thôi, cột đã có là đủ */ }
    })().catch((e) => { phoneColumnReady = null; throw e; });
  }
  return phoneColumnReady;
}
export const PHONE_REQUIRED_MSG =
  "Vui lòng nhập số điện thoại đúng định dạng Việt Nam (10 số bắt đầu bằng 0, ví dụ 0909 889 678).";

export function publicTransaction(row) {
  return {
    id: row.id,
    family_id: row.family_id,
    user_id: row.user_id,
    type: row.type,
    category: row.category,
    amount: row.amount,
    transaction_date: row.transaction_date,
    member_name: row.member_name,
    content: row.content,
    created_at: row.created_at,
  };
}
