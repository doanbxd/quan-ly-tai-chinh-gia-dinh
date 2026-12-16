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

/** Headers bảo mật gắn mọi phản hồi API (v3.9.11). Trang tĩnh dùng
 *  public/_headers cùng bộ này. App không dùng GA4/thư viện ngoài nên
 *  CSP chặt được: chỉ tài nguyên cùng tên miền + script/style nội tuyến
 *  sẵn có trong index.html. frame-ancestors 'none' chống nhúng lừa đảo. */
export const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

/** Mật khẩu mới tối thiểu 8 ký tự (v3.9.11, anh Đoàn duyệt 17/12/2026).
 *  Tài khoản cũ mật khẩu ngắn vẫn đăng nhập được, chỉ bị nhắc đổi.
 *  Trần 128 ký tự chống gửi chuỗi khổng lồ làm nặng máy chủ. */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const PASSWORD_TOO_SHORT_MSG = "Mật khẩu phải có ít nhất 8 ký tự.";
export function isValidNewPassword(pw) {
  return typeof pw === "string" && pw.length >= MIN_PASSWORD_LENGTH && pw.length <= MAX_PASSWORD_LENGTH;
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

export function clearSessionCookieHeader(request) {
  const secure =
    request && new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

function newSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Băm SHA-256 dạng hex (v3.9.11): máy chủ chỉ lưu BĂM của token phiên,
 *  mã dự phòng 2FA... Lộ cơ sở dữ liệu cũng không dùng lại được token. */
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createSession(env, userId) {
  const token = newSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_MAX_AGE * 1000);
  await env.DB.prepare(
    "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(await sha256Hex(token), userId, expires.toISOString(), now.toISOString())
    .run();
  return token;
}

export async function getUserFromRequest(env, request) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const hashed = await sha256Hex(token);
  let row = await env.DB.prepare(
    "SELECT user_id, expires_at FROM sessions WHERE token = ?",
  )
    .bind(hashed)
    .first();
  if (!row) {
    // Phiên tạo trước v3.9.11 còn lưu token thô: nhận diện rồi chuyển
    // sang băm ngay tại chỗ, khách không bị đăng xuất khi nâng cấp.
    row = await env.DB.prepare(
      "SELECT user_id, expires_at FROM sessions WHERE token = ?",
    )
      .bind(token)
      .first();
    if (row) {
      await env.DB.prepare("UPDATE sessions SET token = ? WHERE token = ?")
        .bind(hashed, token)
        .run();
    }
  }
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token IN (?, ?)")
      .bind(hashed, token)
      .run();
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
    await env.DB.prepare("DELETE FROM sessions WHERE token IN (?, ?)")
      .bind(await sha256Hex(token), token)
      .run();
  }
}

export function currentSessionToken(request) {
  return parseCookies(request)[SESSION_COOKIE] || null;
}

export async function deleteOtherSessions(env, userId, keepToken) {
  if (keepToken) {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token NOT IN (?, ?)")
      .bind(userId, await sha256Hex(keepToken), keepToken)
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
  // Loại bỏ lệch modulo: chỉ nhận byte < 252 (= 36*7) để mọi ký tự
  // có xác suất như nhau.
  let out = "";
  while (out.length < 8) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < 252 && out.length < 8) out += chars[b % chars.length];
    }
  }
  return out;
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

// ---------- Nâng cấp bảo mật v3.9.11 (17/12/2026) ----------
// Token deploy không có quyền D1 nên app tự tạo bảng/cột còn thiếu khi
// chạy (như ensurePhoneColumn ở v3.8.8). Migration 0005_security.sql ghi
// cùng schema để sau này chạy wrangler d1 migrations apply cũng khớp.

let securitySchemaReady = null;
export function ensureSecuritySchema(env) {
  if (!securitySchemaReady) {
    securitySchemaReady = (async () => {
      const info = await env.DB.prepare("PRAGMA table_info(users)").all();
      const cols = (info.results || []).map((r) => r.name);
      if (!cols.includes("weak_password")) {
        try {
          await env.DB.prepare(
            "ALTER TABLE users ADD COLUMN weak_password INTEGER NOT NULL DEFAULT 0",
          ).run();
        } catch (e) {
          const again = await env.DB.prepare("PRAGMA table_info(users)").all();
          if (!(again.results || []).some((r) => r.name === "weak_password")) throw e;
        }
      }
      await env.DB.batch([
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS rate_limits (
             key TEXT PRIMARY KEY, hit_count INTEGER NOT NULL DEFAULT 0,
             window_start TEXT NOT NULL, locked_until TEXT)`,
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS audit_log (
             id TEXT PRIMARY KEY, user_id TEXT, email TEXT, action TEXT NOT NULL,
             detail TEXT, ip TEXT, created_at TEXT NOT NULL)`,
        ),
        env.DB.prepare(
          "CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log (created_at DESC)",
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS user_totp (
             user_id TEXT PRIMARY KEY, secret TEXT NOT NULL,
             enabled INTEGER NOT NULL DEFAULT 0, last_used_step INTEGER NOT NULL DEFAULT 0,
             created_at TEXT NOT NULL, confirmed_at TEXT)`,
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS totp_recovery_codes (
             id TEXT PRIMARY KEY, user_id TEXT NOT NULL, code_hash TEXT NOT NULL,
             used_at TEXT, created_at TEXT NOT NULL)`,
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS totp_pending (
             token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
             attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL,
             created_at TEXT NOT NULL)`,
        ),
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
      ]);
      try {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0005_security.sql')",
        ).run();
      } catch (e) { /* DB chưa có bảng d1_migrations thì thôi */ }
    })().catch((e) => { securitySchemaReady = null; throw e; });
  }
  return securitySchemaReady;
}

/** Địa chỉ IP khách qua Cloudflare (CF-Connecting-IP do Cloudflare đặt,
 *  khách không giả được). Chạy local không có thì dùng X-Forwarded-For. */
export function clientIp(request) {
  const cf = request.headers.get("CF-Connecting-IP");
  if (cf) return cf.trim();
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim();
  return "unknown";
}

/** Giới hạn theo IP/khóa tùy ý: quá max lần trong cửa sổ thì khóa tạm.
 *  Trả số phút còn khóa (>0) hoặc 0. Dùng cho đăng nhập sai theo IP,
 *  đăng ký, quên mật khẩu, dò mã mời. */
export async function rateLockRemainingMinutes(env, key) {
  const row = await env.DB.prepare("SELECT locked_until FROM rate_limits WHERE key = ?")
    .bind(key)
    .first();
  if (!row || !row.locked_until) return 0;
  const remain = new Date(row.locked_until).getTime() - Date.now();
  return remain > 0 ? Math.ceil(remain / 60000) : 0;
}

export async function recordRateHit(env, key, maxHits, windowMs, lockMs) {
  const now = new Date();
  const row = await env.DB.prepare(
    "SELECT hit_count, window_start FROM rate_limits WHERE key = ?",
  )
    .bind(key)
    .first();
  if (!row || now.getTime() - new Date(row.window_start).getTime() > windowMs) {
    await env.DB.prepare(
      `INSERT INTO rate_limits (key, hit_count, window_start, locked_until) VALUES (?, 1, ?, NULL)
       ON CONFLICT(key) DO UPDATE SET hit_count = 1, window_start = excluded.window_start, locked_until = NULL`,
    )
      .bind(key, now.toISOString())
      .run();
    return { hits: 1, lockedMinutes: 0 };
  }
  const hits = (row.hit_count || 0) + 1;
  if (hits >= maxHits) {
    const lockedUntil = new Date(now.getTime() + lockMs).toISOString();
    await env.DB.prepare(
      "UPDATE rate_limits SET hit_count = ?, locked_until = ? WHERE key = ?",
    )
      .bind(hits, lockedUntil, key)
      .run();
    return { hits, lockedMinutes: Math.ceil(lockMs / 60000) };
  }
  await env.DB.prepare("UPDATE rate_limits SET hit_count = ? WHERE key = ?")
    .bind(hits, key)
    .run();
  return { hits, lockedMinutes: 0 };
}

/** Nhật ký đăng nhập/quản trị tối thiểu để truy vết (v3.9.11).
 *  Tuyệt đối không ghi mật khẩu/token/mã 2FA vào đây. Lỗi ghi nhật ký
 *  không được làm hỏng luồng chính. */
export async function logAudit(env, request, { userId = null, email = null, action, detail = null }) {
  try {
    await env.DB.prepare(
      "INSERT INTO audit_log (id, user_id, email, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(
        crypto.randomUUID(),
        userId,
        email,
        action,
        detail ? String(detail).slice(0, 300) : null,
        request ? clientIp(request) : null,
        new Date().toISOString(),
      )
      .run();
  } catch (e) {
    console.error("audit log failed:", e && e.message);
  }
}

// ---------- 2FA TOTP tự chứa (v3.9.11, RFC 6238) ----------
// Mặc định CHƯA bật với mọi tài khoản. Người dùng tự vào cài, nhập đúng
// mã đầu tiên mới bật bắt buộc khi đăng nhập. Không tự khóa ai.

const BASE32_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(bytes) {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_CHARS[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_CHARS[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32_CHARS.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function genTotpSecret() {
  const bytes = new Uint8Array(20); // 160 bit
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

async function totpCodeAtStep(secretBase32, step) {
  const key = await crypto.subtle.importKey(
    "raw", base32Decode(secretBase32), { name: "HMAC", hash: "SHA-1" }, false, ["sign"],
  );
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(step / 4294967296));
  view.setUint32(4, step >>> 0);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const code =
    (((sig[offset] & 0x7f) << 24) | (sig[offset + 1] << 16) |
      (sig[offset + 2] << 8) | sig[offset + 3]) % 1000000;
  return String(code).padStart(6, "0");
}

/** Kiểm mã TOTP, lệch giờ cho phép ±1 bước 30 giây. Trả bước khớp
 *  (để chống dùng lại cùng mã) hoặc -1 nếu sai. */
export async function verifyTotpCode(secretBase32, code) {
  const clean = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return -1;
  const step = Math.floor(Date.now() / 30000);
  for (const s of [step, step - 1, step + 1]) {
    if ((await totpCodeAtStep(secretBase32, s)) === clean) return s;
  }
  return -1;
}

/** Mã hóa khóa bí mật TOTP bằng AES-GCM với khóa ở biến bí mật
 *  TOTP_ENC_KEY của Pages (không nằm trong mã nguồn/cơ sở dữ liệu).
 *  Chưa đặt biến đó thì lưu dạng "plain:" để app vẫn chạy — báo cáo
 *  ghi rõ trạng thái này. */
async function totpEncKey(env) {
  const raw = typeof env.TOTP_ENC_KEY === "string" ? env.TOTP_ENC_KEY.trim() : "";
  if (!raw) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt", "decrypt",
  ]);
}
export async function storeTotpSecret(env, secretBase32) {
  const key = await totpEncKey(env);
  if (!key) return "plain:" + secretBase32;
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(secretBase32),
  );
  return "enc:" + b64encode(iv) + ":" + b64encode(new Uint8Array(cipher));
}
export async function readTotpSecret(env, stored) {
  if (!stored) return null;
  if (stored.startsWith("plain:")) return stored.slice(6);
  if (stored.startsWith("enc:")) {
    const key = await totpEncKey(env);
    if (!key) return null;
    try {
      const [, ivB64, dataB64] = stored.split(":");
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: b64decode(ivB64) }, key, b64decode(dataB64),
      );
      return new TextDecoder().decode(plain);
    } catch {
      return null;
    }
  }
  return stored; // dữ liệu cũ không tiền tố
}

/** 8 mã dự phòng dùng 1 lần, dạng XXXX-XXXX-XXXX, chỉ hiện 1 lần khi
 *  cài 2FA. Máy chủ chỉ lưu băm SHA-256 của mã đã chuẩn hóa. */
export function genRecoveryCodes() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // bỏ ký tự dễ nhầm
  const codes = [];
  for (let i = 0; i < 8; i++) {
    let raw = "";
    while (raw.length < 12) {
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      for (const b of bytes) {
        if (b < 248 && raw.length < 12) raw += chars[b % chars.length];
      }
    }
    codes.push(raw.slice(0, 4) + "-" + raw.slice(4, 8) + "-" + raw.slice(8, 12));
  }
  return codes;
}
export function normalizeRecoveryCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ---------- Sao lưu tự động D1 (v3.9.11) ----------
// Xuất toàn bộ bảng dữ liệu thành JSON, cắt mảnh 400.000 ký tự lưu vào
// chính D1 (bảng backups/backup_chunks, không công khai — chỉ Quản trị
// xem/tải được). Worker cron qltc-backup chạy mỗi ngày; Quản trị cũng
// bấm "Sao lưu ngay" được. Giữ 14 bản gần nhất. Không sao lưu phiên
// đăng nhập/bộ đếm giới hạn (không cần khôi phục, tránh giữ token thừa).

export const BACKUP_KEEP = 14;
export const BACKUP_TABLES = [
  "users", "families", "family_members", "join_requests", "transactions",
  "budgets", "recurring_items", "custom_categories", "member_labels",
  "user_totp", "totp_recovery_codes", "audit_log",
];

export async function runBackup(env, source) {
  const data = { app: "quan-ly-tai-chinh-gia-dinh", version: "3.9.11", created_at: new Date().toISOString(), tables: {} };
  const rowCounts = {};
  let total = 0;
  for (const table of BACKUP_TABLES) {
    const rows = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    data.tables[table] = rows.results || [];
    rowCounts[table] = data.tables[table].length;
    total += rowCounts[table];
  }
  const jsonText = JSON.stringify(data);
  const id = crypto.randomUUID();
  const chunkSize = 400000;
  const chunks = [];
  for (let i = 0; i < jsonText.length; i += chunkSize) chunks.push(jsonText.slice(i, i + chunkSize));
  const stmts = [
    env.DB.prepare(
      "INSERT INTO backups (id, created_at, source, row_counts, total_rows, size_bytes, chunk_count) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, data.created_at, source, JSON.stringify(rowCounts), total, jsonText.length, chunks.length),
    ...chunks.map((c, idx) =>
      env.DB.prepare("INSERT INTO backup_chunks (backup_id, idx, data) VALUES (?, ?, ?)").bind(id, idx, c),
    ),
  ];
  await env.DB.batch(stmts);
  // Giữ BACKUP_KEEP bản gần nhất, xóa bản cũ hơn.
  const old = await env.DB.prepare(
    "SELECT id FROM backups ORDER BY created_at DESC LIMIT -1 OFFSET ?",
  )
    .bind(BACKUP_KEEP)
    .all();
  for (const r of old.results || []) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM backup_chunks WHERE backup_id = ?").bind(r.id),
      env.DB.prepare("DELETE FROM backups WHERE id = ?").bind(r.id),
    ]);
  }
  return { id, created_at: data.created_at, row_counts: rowCounts, total_rows: total, size_bytes: jsonText.length };
}

export async function listBackups(env) {
  const rows = await env.DB.prepare(
    "SELECT id, created_at, source, row_counts, total_rows, size_bytes FROM backups ORDER BY created_at DESC LIMIT 20",
  ).all();
  return (rows.results || []).map((r) => ({
    id: r.id,
    created_at: r.created_at,
    source: r.source,
    row_counts: JSON.parse(r.row_counts || "{}"),
    total_rows: r.total_rows,
    size_bytes: r.size_bytes,
  }));
}

export async function getBackupJson(env, backupId) {
  const meta = await env.DB.prepare("SELECT id, created_at FROM backups WHERE id = ?")
    .bind(backupId)
    .first();
  if (!meta) return null;
  const chunks = await env.DB.prepare(
    "SELECT data FROM backup_chunks WHERE backup_id = ? ORDER BY idx",
  )
    .bind(backupId)
    .all();
  return { meta, text: (chunks.results || []).map((c) => c.data).join("") };
}
