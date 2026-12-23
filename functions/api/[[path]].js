// QLTC v3 — handler duy nhất cho mọi API /api/*.
// Pages Functions catch-all: context.params.path là mảng các đoạn sau /api/.
// Không dùng file-routing lồng nhau để tránh xung đột tên.

import {
  json,
  err,
  sessionCookieHeader,
  clearSessionCookieHeader,
  createSession,
  getUserFromRequest,
  deleteSession,
  currentSessionToken,
  deleteOtherSessions,
  loginLockRemainingMinutes,
  recordFailedLogin,
  clearFailedLogin,
  LOGIN_MAX_FAILS,
  hashPassword,
  verifyPassword,
  requireMember,
  getFamily,
  isAdminEmail,
  isValidEmail,
  normalizePhoneVN,
  ensurePhoneColumn,
  PHONE_REQUIRED_MSG,
  isValidDate,
  isPositiveInt,
  isNonNegInt,
  parseJsonBody,
  getCategories,
  genInviteCode,
  publicUser,
  publicTransaction,
  DEFAULT_CATEGORIES,
  TRIAL_DAYS,
  PRO_REQUIRED_MSG,
  LOCKED_MSG,
  todayUTC,
  addDaysUTC,
  getPlanStatus,
  getEffectivePlanStatus,
  getUserEffectiveStatus,
  countApprovedMembers,
  MAX_FAMILY_MEMBERS,
  FAMILY_FULL_MSG,
  SECURITY_HEADERS,
  isValidNewPassword,
  PASSWORD_TOO_SHORT_MSG,
  ensureSecuritySchema,
  clientIp,
  rateLockRemainingMinutes,
  recordRateHit,
  logAudit,
  sha256Hex,
  genTotpSecret,
  verifyTotpCode,
  storeTotpSecret,
  readTotpSecret,
  genRecoveryCodes,
  normalizeRecoveryCode,
  runBackup,
  listBackups,
  getBackupJson,
} from "../_lib.js";
import { adminMcpKeys, adminMcpRequestDecide } from "../_mcp.js";

// Băm giả để đăng nhập email không tồn tại cũng tốn thời gian như email
// thật (chống dò tài khoản qua thời gian phản hồi). Không phải mật khẩu ai.
const DUMMY_PASS_HASH =
  "pbkdf2$100000$UJ8DvzEuJfPqGMEmgeR0Yw==$9sQFG0UHuPBJGipb13ufVQBC+4M0LfaxjdMj+h8W5KM=";
const TWOFA_COOKIE = "qltc_2fa";
const TWOFA_PENDING_MAX_AGE = 5 * 60; // 5 phút nhập mã bước 2

export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const seg = (params.path || []).map((s) => decodeURIComponent(s));

  try {
    return await route(env, request, url, method, seg, context);
  } catch (e) {
    console.error("API error:", e);
    return err("Đã có lỗi xảy ra, vui lòng thử lại.", 500);
  }
}

async function route(env, request, url, method, seg, context) {
  // Đảm bảo cột users.phone đã có trên DB live trước mọi API (v3.8.8).
  await ensurePhoneColumn(env);
  // Bảng/cột bảo mật v3.9.11 (giới hạn IP, nhật ký, 2FA, sao lưu).
  await ensureSecuritySchema(env);
  // Chống CSRF lớp 2 (ngoài SameSite=Lax): yêu cầu ghi dữ liệu từ
  // trang khác tên miền thì chặn. Trình duyệt luôn gửi Origin với POST.
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin) {
      let originHost = null;
      try { originHost = new URL(origin).host; } catch (e) { /* origin hỏng */ }
      if (originHost !== url.host) return err("Yêu cầu không hợp lệ.", 403);
    }
    const len = Number(request.headers.get("Content-Length") || 0);
    if (len > 5 * 1024 * 1024) return err("Dữ liệu gửi lên quá lớn.", 413);
  }
  // ---------- Auth (không cần đăng nhập) ----------
  if (seg[0] === "auth") {
    if (seg[1] === "register" && method === "POST") return register(env, request, context);
    if (seg[1] === "login" && method === "POST") return login(env, request, context);
    if (seg[1] === "logout" && method === "POST") return logout(env, request);
    if (seg[1] === "me" && method === "GET") return me(env, request);
    if (seg[1] === "forgot-password" && method === "POST") return forgotPassword(env, request);
    if (seg[1] === "login-2fa" && method === "POST") return loginTwoFactor(env, request, context);
    if (seg[1] === "2fa") {
      const user = await getUserFromRequest(env, request);
      if (!user) return err("Bạn chưa đăng nhập.", 401);
      if (seg[2] === "status" && method === "GET") return twoFactorStatus(env, user);
      if (seg[2] === "setup" && method === "POST") return twoFactorSetup(env, request, user);
      if (seg[2] === "confirm" && method === "POST") return twoFactorConfirm(env, request, user);
      if (seg[2] === "disable" && method === "POST") return twoFactorDisable(env, request, user);
      return err("Không tìm thấy.", 404);
    }
    if (seg[1] === "phone" && method === "POST") {
      const user = await getUserFromRequest(env, request);
      if (!user) return err("Bạn chưa đăng nhập.", 401);
      return updatePhone(env, request, user);
    }
    if (seg[1] === "change-password" && method === "POST") {
      const user = await getUserFromRequest(env, request);
      if (!user) return err("Bạn chưa đăng nhập.", 401);
      return changePassword(env, request, user);
    }
    return err("Không tìm thấy.", 404);
  }

  // ---------- Quản trị (mới ở v3.4) ----------
  // Chỉ tài khoản có email trùng ADMIN_EMAIL (wrangler.toml [vars]).
  // Kiểm tra phía server — không chỉ giấu giao diện.
  if (seg[0] === "admin") {
    const adminUser = await getUserFromRequest(env, request);
    if (!adminUser) return err("Bạn chưa đăng nhập.", 401);
    if (!isAdminEmail(env, adminUser.email)) {
      return err("Chỉ quản trị viên mới xem được mục này.", 403);
    }
    if (seg[1] === "users" && method === "GET") return adminListUsers(env, url);
    if (seg[1] === "activate" && method === "POST") return adminActivate(env, request);
    if (seg[1] === "revoke" && method === "POST") return adminRevoke(env, request);
    if (seg[1] === "reset-password" && method === "POST") return adminResetPassword(env, request);
    if (seg[1] === "audit" && method === "GET") return adminAuditLog(env, url);
    if (seg[1] === "mcp-keys") return adminMcpKeys(env, request, method, seg, adminUser);
    if (seg[1] === "mcp-requests" && seg[2] === "decide" && method === "POST")
      return adminMcpRequestDecide(env, request, adminUser);
    if (seg[1] === "backups" && seg.length === 2 && method === "GET") return adminListBackups(env);
    if (seg[1] === "backups" && seg[2] === "run" && method === "POST") return adminRunBackup(env, request, adminUser);
    if (seg[1] === "backups" && seg.length === 4 && seg[3] === "download" && method === "GET") {
      return adminDownloadBackup(env, request, adminUser, seg[2]);
    }
    return err("Không tìm thấy.", 404);
  }

  // Mọi API còn lại đều cần đăng nhập.
  const user = await getUserFromRequest(env, request);
  if (!user) return err("Bạn chưa đăng nhập.", 401);

  if (seg[0] !== "families") return err("Không tìm thấy.", 404);

  // GET /api/families/by-code?code=XXXX — ai đăng nhập cũng được
  if (seg[1] === "by-code" && method === "GET") return familyByCode(env, request, url, user);

  // GET /api/families — danh sách gia đình của mình. Người bị khóa hẳn
  // (không thuộc gia đình Pro nào) thì 403 như luật v3.6; người nhà của
  // gia đình Pro thì qua được để thấy danh sách.
  if (seg.length === 1 && method === "GET") {
    const eff = await getUserEffectiveStatus(env, user.id);
    if (eff.locked) return err(LOCKED_MSG, 403);
    return listFamilies(env, user);
  }
  // POST /api/families — tạo gia đình: cần gói riêng còn hiệu lực
  // (người bị khóa hẳn thì không tạo gia đình mới được).
  if (seg.length === 1 && method === "POST") {
    const own = await getPlanStatus(env, user.id);
    if (own.locked) return err(LOCKED_MSG, 403);
    return createFamily(env, request, user);
  }

  // Từ đây seg[1] là familyId
  const familyId = seg[1];
  if (!familyId) return err("Không tìm thấy.", 404);
  const family = await getFamily(env, familyId);
  if (!family) return err("Không tìm thấy gia đình.", 404);

  // POST /api/families/:id/join — xin vào (chỉ cần biết mã, chưa cần là thành viên).
  // Không chặn theo gói riêng ở đây: người hết hạn vẫn được xin vào gia đình
  // của Chủ hộ đang Pro để dùng chung. Giới hạn 4 người chặn trong joinFamily.
  if (seg[2] === "join" && seg.length === 3 && method === "POST") {
    return joinFamily(env, request, user, family);
  }

  // Các route còn lại yêu cầu là thành viên approved.
  const role = await requireMember(env, familyId, user.id);
  if (!role) return err("Bạn không phải thành viên của gia đình này.", 403);
  const isOwner = role === "owner";
  const canWrite = role === "owner" || role === "member";

  // Luật gói theo gia đình (mới ở v3.8): chặn khóa dựa trên gói hiệu lực
  // CỦA GIA ĐÌNH NÀY — Chủ hộ Pro thì cả nhà qua; Chủ hộ hết hạn thì mỗi
  // người tự theo gói riêng của mình. Luật khóa hẳn v3.6 vẫn áp cho tài
  // khoản không thuộc gia đình Pro nào.
  const effPlan = await getEffectivePlanStatus(env, user.id, familyId);
  if (effPlan.locked) return err(LOCKED_MSG, 403);

  // GET /api/families/:id
  if (seg.length === 2 && method === "GET") return getFamilyDetail(env, family, role);

  // /members — Chủ hộ đặt lại mật khẩu cho thành viên trong gia đình mình
  if (seg[2] === "members" && seg.length === 5 && seg[4] === "reset-password" && method === "POST") {
    if (!isOwner) return err("Chỉ chủ hộ mới đặt lại được mật khẩu cho thành viên.", 403);
    return resetMemberPassword(env, request, familyId, seg[3]);
  }

  // /requests
  if (seg[2] === "requests") {
    if (seg.length === 3 && method === "GET") {
      if (!isOwner) return err("Chỉ chủ hộ mới xem được đơn xin vào.", 403);
      return listRequests(env, familyId);
    }
    if (seg.length === 4 && method === "POST") {
      if (!isOwner) return err("Chỉ chủ hộ mới duyệt đơn xin vào.", 403);
      return reviewRequest(env, request, user, familyId, seg[3]);
    }
    return err("Không tìm thấy.", 404);
  }

  // /transactions
  if (seg[2] === "transactions") {
    if (seg.length === 3 && method === "GET") return listTransactions(env, url, familyId);
    if (seg.length === 3 && method === "POST") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return createTransaction(env, request, user, familyId);
    }
    if (seg.length === 4 && method === "PUT") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return updateTransaction(env, request, familyId, seg[3]);
    }
    if (seg.length === 4 && method === "DELETE") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return deleteTransaction(env, familyId, seg[3]);
    }
    return err("Không tìm thấy.", 404);
  }

  // /budgets — chỉ Pro mới dùng (xem/ghi/xóa đều chặn tài khoản không Pro).
  // Gói hiệu lực tính theo gia đình (mới ở v3.8): Chủ hộ Pro thì cả nhà dùng.
  if (seg[2] === "budgets") {
    if (!effPlan.is_pro) return err(PRO_REQUIRED_MSG, 403);
    if (seg.length === 3 && method === "GET") return listBudgets(env, familyId);
    if (seg.length === 3 && method === "POST") {
      if (!isOwner) return err("Chỉ chủ hộ mới sửa được ngân sách.", 403);
      return upsertBudget(env, request, familyId);
    }
    if (seg.length === 4 && method === "DELETE") {
      if (!isOwner) return err("Chỉ chủ hộ mới xóa được ngân sách.", 403);
      return deleteBudget(env, familyId, seg[3]);
    }
    return err("Không tìm thấy.", 404);
  }

  // /recurring — chỉ Pro mới dùng (xem/ghi/ghi tháng/ xóa đều chặn tài khoản không Pro).
  // Gói hiệu lực tính theo gia đình (mới ở v3.8): Chủ hộ Pro thì cả nhà dùng.
  if (seg[2] === "recurring") {
    if (!effPlan.is_pro) return err(PRO_REQUIRED_MSG, 403);
    if (seg.length === 3 && seg[2] === "recurring" && method === "GET") return listRecurring(env, familyId);
    if (seg.length === 3 && method === "POST") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return createRecurring(env, request, user, familyId);
    }
    if (seg.length === 4 && seg[3] === "apply" && method === "POST") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return applyRecurring(env, user, familyId);
    }
    if (seg.length === 4 && method === "DELETE") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return deleteRecurring(env, familyId, seg[3]);
    }
    return err("Không tìm thấy.", 404);
  }

  // /settings
  if (seg[2] === "settings") {
    if (seg.length === 3 && method === "GET") return getSettings(family);
    if (seg.length === 3 && method === "PUT") {
      if (!isOwner) return err("Chỉ chủ hộ mới sửa được cài đặt.", 403);
      return updateSettings(env, request, familyId, user.id, effPlan);
    }
    return err("Không tìm thấy.", 404);
  }

  // /categories
  if (seg[2] === "categories") {
    if (seg.length === 3 && method === "GET") return listCategories(env, familyId);
    if (seg.length === 3 && method === "POST") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return createCategory(env, request, familyId);
    }
    if (seg.length === 5 && method === "DELETE") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return deleteCategory(env, familyId, seg[3], seg[4]);
    }
    if (seg.length === 5 && method === "PUT") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return renameCategory(env, request, familyId, seg[3], seg[4]);
    }
    return err("Không tìm thấy.", 404);
  }

  // /member-labels
  if (seg[2] === "member-labels") {
    if (seg.length === 3 && method === "GET") return listMemberLabels(env, familyId);
    if (seg.length === 3 && method === "POST") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return createMemberLabel(env, request, familyId);
    }
    if (seg.length === 4 && method === "DELETE") {
      if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
      return deleteMemberLabel(env, familyId, seg[3]);
    }
    return err("Không tìm thấy.", 404);
  }

  // /import
  if (seg[2] === "import" && seg.length === 3 && method === "POST") {
    if (!canWrite) return err("Bạn chỉ có quyền xem.", 403);
    return importData(env, request, user, familyId, effPlan);
  }

  // /export
  if (seg[2] === "export" && seg.length === 3 && method === "GET") {
    return exportData(env, request, url, family, familyId);
  }

  return err("Không tìm thấy.", 404);
}

// ==================== Auth ====================

async function register(env, request, context) {
  // Giới hạn đăng ký theo IP: tối đa 20 lần/giờ, quá thì khóa 1 giờ.
  const regKey = "register:" + clientIp(request);
  const regLock = await rateLockRemainingMinutes(env, regKey);
  if (regLock > 0) return err(`Bạn thử đăng ký quá nhiều lần. Vui lòng thử lại sau ${regLock} phút.`, 429);
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
  // Số điện thoại bắt buộc khi đăng ký (v3.8.8, anh Đoàn chốt 16/12/2026):
  // kiểm tra phía máy chủ, chuẩn hóa +84... về 0... trước khi lưu.
  const phone = normalizePhoneVN(body.phone);
  if (!isValidEmail(email)) return err("Email không đúng định dạng.", 400);
  if (!phone) return err(PHONE_REQUIRED_MSG, 400);
  if (!isValidNewPassword(password)) return err(PASSWORD_TOO_SHORT_MSG, 400);
  if (!displayName) return err("Vui lòng nhập tên hiển thị.", 400);
  if (displayName.length > 80) return err("Tên hiển thị tối đa 80 ký tự.", 400);
  await recordRateHit(env, regKey, 20, 60 * 60 * 1000, 60 * 60 * 1000);

  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
    .bind(email)
    .first();
  if (existing) return err("Email này đã đăng ký rồi.", 400);

  const id = crypto.randomUUID();
  const passHash = await hashPassword(password);
  // Tài khoản mới được dùng thử Pro miễn phí 7 ngày ngay lúc đăng ký,
  // đủ mọi tính năng như bản trả phí (plan='pro', xem TRIAL_DAYS ở _lib.js).
  const proUntil = addDaysUTC(todayUTC(), TRIAL_DAYS);
  await env.DB.prepare(
    "INSERT INTO users (id, email, pass_hash, display_name, phone, created_at, plan, pro_until, trial_used) VALUES (?, ?, ?, ?, ?, ?, 'pro', ?, 1)",
  )
    .bind(id, email, passHash, displayName, phone, new Date().toISOString(), proUntil)
    .run();

  await logAudit(env, request, { userId: id, email, action: "register" });
  maybeAutoBackup(env, context);
  const user = { id, email, display_name: displayName, phone };
  // Đăng ký xong dùng ngay (v3.8.9, anh Đoàn chốt 16/12/2026): tự tạo sổ
  // cá nhân "Sổ của <tên>", người đăng ký là Chủ hộ — không bắt tạo gia
  // đình. Muốn cả nhà dùng chung thì mời thêm bằng mã mời sau.
  const family = await ensurePersonalBook(env, user);
  const token = await createSession(env, id);
  return json({ user, family }, 201, { "Set-Cookie": sessionCookieHeader(token, request) });
}

async function login(env, request, context) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (!email) return err("Vui lòng nhập email.", 400);
  if (typeof password === "string" && password.length > 128) {
    return err("Email hoặc mật khẩu không đúng.", 401);
  }

  // Đang bị khóa tạm vì sai quá nhiều lần thì chặn ngay, không kiểm mật khẩu.
  const lockedMinutes = await loginLockRemainingMinutes(env, email);
  if (lockedMinutes > 0) {
    return err(
      `Tài khoản này đang bị khóa tạm ${lockedMinutes} phút nữa do đăng nhập sai quá nhiều lần. Vui lòng thử lại sau.`,
      429,
    );
  }
  // Giới hạn thêm theo IP: 20 lần sai/15 phút từ 1 IP thì khóa IP 15 phút
  // (chống dò nhiều tài khoản từ cùng một máy).
  const ipKey = "login-ip:" + clientIp(request);
  const ipLock = await rateLockRemainingMinutes(env, ipKey);
  if (ipLock > 0) {
    return err(`Đăng nhập sai quá nhiều lần từ mạng này. Vui lòng thử lại sau ${ipLock} phút.`, 429);
  }

  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  // Email không tồn tại vẫn chạy kiểm băm giả cho thời gian phản hồi
  // như email thật, thông báo chung chung không lộ tài khoản tồn tại.
  const passwordOk =
    typeof password === "string" &&
    (await verifyPassword(password, row ? row.pass_hash : DUMMY_PASS_HASH));
  if (!row || !passwordOk) {
    const { fails, justLocked } = await recordFailedLogin(env, email);
    await recordRateHit(env, ipKey, 20, 15 * 60 * 1000, 15 * 60 * 1000);
    await logAudit(env, request, { email, action: justLocked ? "login_locked" : "login_fail" });
    if (justLocked) {
      return err(
        `Email hoặc mật khẩu không đúng. Tài khoản đã bị khóa tạm 15 phút do đăng nhập sai ${LOGIN_MAX_FAILS} lần liên tiếp.`,
        401,
      );
    }
    return err(
      `Email hoặc mật khẩu không đúng. (Đã sai ${fails}/${LOGIN_MAX_FAILS} lần — sai đủ ${LOGIN_MAX_FAILS} lần trong 15 phút sẽ bị khóa tạm 15 phút.)`,
      401,
    );
  }
  await clearFailedLogin(env, email);
  // Tài khoản cũ mật khẩu ngắn hơn 8 vẫn vào được, chỉ gắn cờ nhắc đổi.
  const weak = password.length < 8 ? 1 : 0;
  await env.DB.prepare("UPDATE users SET weak_password = ? WHERE id = ?").bind(weak, row.id).run();

  // Đã bật 2FA thì chưa tạo phiên: cấp vé tạm 5 phút chờ nhập mã bước 2.
  const totp = await env.DB.prepare(
    "SELECT enabled FROM user_totp WHERE user_id = ?",
  ).bind(row.id).first();
  if (totp && totp.enabled) {
    const pendingToken =
      [...crypto.getRandomValues(new Uint8Array(32))]
        .map((b) => b.toString(16).padStart(2, "0")).join("");
    const now = new Date();
    await env.DB.prepare("DELETE FROM totp_pending WHERE user_id = ?").bind(row.id).run();
    await env.DB.prepare(
      "INSERT INTO totp_pending (token_hash, user_id, attempts, expires_at, created_at) VALUES (?, ?, 0, ?, ?)",
    )
      .bind(
        await sha256Hex(pendingToken), row.id,
        new Date(now.getTime() + TWOFA_PENDING_MAX_AGE * 1000).toISOString(),
        now.toISOString(),
      )
      .run();
    await logAudit(env, request, { userId: row.id, email, action: "login_2fa_pending" });
    const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
    return json({ requires_2fa: true }, 200, {
      "Set-Cookie": `${TWOFA_COOKIE}=${pendingToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${TWOFA_PENDING_MAX_AGE}${secure}`,
    });
  }

  await logAudit(env, request, { userId: row.id, email, action: "login_ok" });
  maybeAutoBackup(env, context);
  const user = publicUser(row);
  const token = await createSession(env, row.id);
  return json({ user, weak_password: !!weak }, 200, { "Set-Cookie": sessionCookieHeader(token, request) });
}

async function changePassword(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const currentPassword = body.current_password;
  const newPassword = body.new_password;
  if (typeof currentPassword !== "string" || !currentPassword) {
    return err("Vui lòng nhập mật khẩu hiện tại.", 400);
  }
  if (!isValidNewPassword(newPassword)) return err(PASSWORD_TOO_SHORT_MSG, 400);
  if (newPassword === currentPassword) {
    return err("Mật khẩu mới phải khác mật khẩu hiện tại.", 400);
  }
  const row = await env.DB.prepare("SELECT pass_hash FROM users WHERE id = ?")
    .bind(user.id)
    .first();
  if (!row || !(await verifyPassword(currentPassword, row.pass_hash))) {
    return err("Mật khẩu hiện tại không đúng.", 400);
  }
  await env.DB.prepare("UPDATE users SET pass_hash = ?, weak_password = 0 WHERE id = ?")
    .bind(await hashPassword(newPassword), user.id)
    .run();
  // Đổi mật khẩu thì đăng xuất mọi máy khác, chỉ giữ phiên đang dùng.
  await deleteOtherSessions(env, user.id, currentSessionToken(request));
  await logAudit(env, request, { userId: user.id, email: user.email, action: "password_change" });
  return json({ ok: true });
}

async function resetMemberPassword(env, request, familyId, targetUserId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const newPassword = body.new_password;
  if (!isValidNewPassword(newPassword)) return err(PASSWORD_TOO_SHORT_MSG, 400);
  const requester = await getUserFromRequest(env, request);
  if (requester && targetUserId === requester.id) {
    return err("Đây là tài khoản của chính anh — đổi mật khẩu ở mục Đổi mật khẩu của tôi.", 400);
  }
  const target = await env.DB.prepare(
    `SELECT fm.role FROM family_members fm WHERE fm.family_id = ? AND fm.user_id = ? AND fm.status = 'approved'`,
  )
    .bind(familyId, targetUserId)
    .first();
  if (!target) return err("Không tìm thấy thành viên này trong gia đình.", 404);
  if (target.role === "owner") {
    return err("Không đặt lại được mật khẩu của Chủ hộ khác.", 403);
  }
  await env.DB.prepare("UPDATE users SET pass_hash = ?, weak_password = 0 WHERE id = ?")
    .bind(await hashPassword(newPassword), targetUserId)
    .run();
  const requester2 = await getUserFromRequest(env, request);
  await logAudit(env, request, {
    userId: requester2 ? requester2.id : null,
    email: requester2 ? requester2.email : null,
    action: "password_reset_member", detail: "target=" + targetUserId,
  });
  // Đặt lại mật khẩu thì đăng xuất mọi phiên của người đó — họ phải
  // đăng nhập lại bằng mật khẩu mới.
  await deleteOtherSessions(env, targetUserId, null);
  return json({ ok: true });
}

async function logout(env, request) {
  const user = await getUserFromRequest(env, request);
  await deleteSession(env, request);
  if (user) await logAudit(env, request, { userId: user.id, email: user.email, action: "logout" });
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookieHeader(request) });
}

async function me(env, request) {
  const user = await getUserFromRequest(env, request);
  if (!user) return err("Bạn chưa đăng nhập.", 401);
  // Gói hiệu lực chung (mới ở v3.8): gói riêng, hoặc gói của gia đình mà
  // Chủ hộ đang Pro — lúc đó locked = false để người nhà không bị khóa sai.
  const plan = await getUserEffectiveStatus(env, user.id);
  const extra = await env.DB.prepare(
    `SELECT u.weak_password, (SELECT enabled FROM user_totp t WHERE t.user_id = u.id) AS totp_enabled
     FROM users u WHERE u.id = ?`,
  ).bind(user.id).first();
  // is_admin chỉ là cờ hiển thị — mọi API admin vẫn kiểm tra lại phía server.
  return json({
    user: publicUser(user), plan, is_admin: isAdminEmail(env, user.email),
    weak_password: !!(extra && extra.weak_password),
    totp_enabled: !!(extra && extra.totp_enabled),
  });
}

/** Bổ sung/cập nhật số điện thoại cho tài khoản cũ chưa có số (v3.8.8).
 *  Không khóa tài khoản cũ — chỉ nhắc nhập, nhập xong lưu ngay. */
async function updatePhone(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const phone = normalizePhoneVN(body.phone);
  if (!phone) return err(PHONE_REQUIRED_MSG, 400);
  await env.DB.prepare("UPDATE users SET phone = ? WHERE id = ?").bind(phone, user.id).run();
  return json({ user: { ...publicUser(user), phone } });
}

/** Quên mật khẩu (v3.8.8): khách nhập email + số điện thoại đã đăng ký.
 *  KHÔNG tự đặt lại mật khẩu chỉ vì biết số điện thoại (ai cũng biết số
 *  người khác được) và KHÔNG lộ tài khoản có tồn tại hay không: khớp hay
 *  không khớp đều trả cùng một thông báo chung. Việc xác minh thật do anh
 *  gọi lại đúng số đã đăng ký rồi cấp mật khẩu tạm trong mục Quản trị. */
async function forgotPassword(env, request) {
  const fpKey = "forgot:" + clientIp(request);
  const fpLock = await rateLockRemainingMinutes(env, fpKey);
  if (fpLock > 0) return err(`Bạn thử quá nhiều lần. Vui lòng thử lại sau ${fpLock} phút.`, 429);
  await recordRateHit(env, fpKey, 10, 60 * 60 * 1000, 60 * 60 * 1000);
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = normalizePhoneVN(body.phone);
  if (!isValidEmail(email) || !phone) {
    return err("Vui lòng nhập đúng email và số điện thoại đã đăng ký (10 số bắt đầu bằng 0).", 400);
  }
  // Kiểm tra khớp phía máy chủ nhưng không dùng kết quả để đổi thông báo
  // trả về — tránh lộ email/số nào đã đăng ký.
  await env.DB.prepare("SELECT id FROM users WHERE email = ? AND phone = ?")
    .bind(email, phone)
    .first();
  return json({
    ok: true,
    message:
      "Nếu email và số điện thoại khớp với tài khoản đã đăng ký, anh sẽ gọi lại đúng số điện thoại đó để xác minh rồi cấp mật khẩu tạm. Bạn nhắn Zalo kèm email + số điện thoại để được hỗ trợ nhé.",
  });
}

// ==================== Quản trị (mới ở v3.4) ====================
// Duyệt khách đã trả tiền: anh mở app → mục Quản trị → bấm duyệt.
// Không cần chạy SQL, không có cổng thanh toán tự động.

/** Gói hiệu lực để hiển thị: Pro đã quá hạn thì coi như khóa (hạ thật trong
 *  DB xảy ra khi chính tài khoản đó gọi getPlanStatus).
 *  Thêm cột Trạng thái (mới ở v3.5, sửa ở v3.6) để anh nhìn là biết khách nào
 *  đang dùng thử còn bao nhiêu ngày, khách nào đã khóa chờ mua. */
function adminUserRow(r, isAdminRow) {
  const today = todayUTC();
  let plan = "free";
  let status = "Đã khóa";
  let daysLeft = null;
  if (isAdminRow) {
    plan = "lifetime";
    status = "Quản trị";
  } else if (r.plan === "lifetime") {
    plan = "lifetime";
    status = "Trọn đời";
  } else if (r.plan === "pro" && r.pro_until && r.pro_until >= today) {
    plan = "pro";
    daysLeft = Math.max(
      0,
      Math.round(
        (new Date(String(r.pro_until) + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86400000,
      ),
    );
    status = (isTrialRow(r) ? "Dùng thử còn " : "Pro còn ") + daysLeft + " ngày";
  }
  // free hoặc pro đã quá hạn → "Đã khóa" (luật v3.6: không còn Free dùng mãi).
  // Riêng tài khoản admin (v3.8.7): luôn Trọn đời bất kể plan trong DB.
  const planLabelText =
    plan === "lifetime" ? "Trọn đời" : plan === "pro" ? "Pro" : "Đã khóa";
  return {
    email: r.email,
    display_name: r.display_name,
    phone: r.phone || null,
    plan,
    plan_label: planLabelText,
    status,
    days_left: daysLeft,
    pro_until: r.pro_until || null,
    trial_used: r.trial_used ? 1 : 0,
    created_at: r.created_at,
    family_name: r.family_name || null,
  };
}

async function adminListUsers(env, url) {
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const rows = await env.DB.prepare(
    `SELECT u.email, u.display_name, u.phone, u.plan, u.pro_until, u.trial_used, u.created_at,
            (SELECT f.name FROM families f JOIN family_members fm ON fm.family_id = f.id
             WHERE fm.user_id = u.id AND fm.role = 'owner' ORDER BY f.created_at LIMIT 1) AS family_name
     FROM users u ORDER BY u.created_at DESC LIMIT 200`,
  ).all();
  let users = (rows.results || []).map((r) => adminUserRow(r, isAdminEmail(env, r.email)));
  if (q) {
    // Tìm được theo số điện thoại (v3.8.8): gõ 0909... hay +84909... đều ra,
    // bỏ qua khoảng trắng/chấm/gạch khi đối chiếu số.
    const qPhone = normalizePhoneVN(q) || q.replace(/[\s.\-()]/g, "");
    users = users.filter((u) =>
      (u.email + " " + (u.display_name || "") + " " + (u.family_name || "")).toLowerCase().includes(q) ||
      (!!u.phone && (u.phone.includes(qPhone) || ("+84" + u.phone.slice(1)).includes(qPhone))),
    );
  }
  return json({ users });
}

/** Đang trong lượt dùng thử (chưa trả tiền)? trial_used vẫn = 1 sau khi mua;
 *  lượt thử kết thúc tối đa 30 ngày sau ngày đăng ký (bản cũ 30, bản mới 7). */
function isTrialRow(r) {
  const createdDate = r.created_at ? String(r.created_at).slice(0, 10) : null;
  return !!r.trial_used && !!createdDate && !!r.pro_until && String(r.pro_until) <= addDaysUTC(createdDate, 30);
}

/** Quản trị đặt lại mật khẩu cho khách quên mật khẩu (mới ở v3.8.5) —
 *  trước đây Chủ hộ quên mật khẩu thì không ai đặt lại được. Đặt xong xóa
 *  mọi phiên cũ của tài khoản đó, khách đăng nhập bằng mật khẩu mới. */
/** Mật khẩu tạm dễ đọc qua điện thoại/dễ chép (v3.8.8): dạng Nha-482913 —
 *  chữ quen + 6 số, không có ký tự dễ nhầm. Khách đăng nhập xong tự đổi
 *  mật khẩu trong app (mục Đổi mật khẩu của tôi). */
function genTempPassword() {
  const words = ["Nha", "So", "Tien", "Vui", "An", "Loc", "Phuc", "Khoe"];
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const word = words[buf[0] % words.length];
  const num = String(10000000 + (buf[1] % 90000000)); // 8 số (v3.9.11)
  return word + "-" + num;
}

async function adminResetPassword(env, request) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isValidEmail(email)) return err("Email không đúng định dạng.", 400);
  // v3.8.8: anh không phải tự nghĩ mật khẩu — máy chủ tự sinh mật khẩu tạm
  // dễ đọc/dễ chép (nếu anh tự gõ new_password thì vẫn dùng mật khẩu đó).
  let newPassword = body.new_password;
  let generated = false;
  if (typeof newPassword !== "string" || !newPassword) {
    newPassword = genTempPassword();
    generated = true;
  } else if (!isValidNewPassword(newPassword)) {
    return err(PASSWORD_TOO_SHORT_MSG, 400);
  }
  const row = await env.DB.prepare("SELECT id, email, display_name, phone FROM users WHERE email = ?")
    .bind(email).first();
  if (!row) return err("Không tìm thấy tài khoản với email này.", 404);
  const passHash = await hashPassword(newPassword);
  await env.DB.prepare("UPDATE users SET pass_hash = ?, weak_password = 0 WHERE id = ?").bind(passHash, row.id).run();
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id).run();
  await clearFailedLogin(env, email);
  const adminUser = await getUserFromRequest(env, request);
  await logAudit(env, request, {
    userId: adminUser ? adminUser.id : null, email: adminUser ? adminUser.email : null,
    action: "admin_reset_password", detail: "target=" + email,
  });
  return json({
    user: { email: row.email, display_name: row.display_name, phone: row.phone || null },
    temp_password: generated ? newPassword : null,
  });
}

async function adminActivate(env, request) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const pkg = body.package;
  if (!isValidEmail(email)) return err("Email không đúng định dạng.", 400);
  if (pkg !== "pro_1y" && pkg !== "lifetime") return err("Gói không hợp lệ.", 400);
  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!row) return err("Không tìm thấy tài khoản với email này.", 404);
  if (pkg === "pro_1y") {
    // Gia hạn sớm thì cộng tiếp từ hạn cũ, không mất ngày còn lại;
    // đang dùng thử/hết hạn thì tính 1 năm từ hôm nay.
    const today = todayUTC();
    const base = row.plan === "pro" && row.pro_until && String(row.pro_until) > today && !isTrialRow(row)
      ? String(row.pro_until) : today;
    const until = addDaysUTC(base, 365);
    await env.DB.prepare("UPDATE users SET plan = 'pro', pro_until = ? WHERE id = ?")
      .bind(until, row.id)
      .run();
    await logAudit(env, request, { email: env.ADMIN_EMAIL, action: "admin_activate_pro", detail: "target=" + email + " until=" + until });
    return json({
      user: { email: row.email, display_name: row.display_name, plan: "pro", pro_until: until, trial_used: row.trial_used ? 1 : 0 },
    });
  }
  await env.DB.prepare("UPDATE users SET plan = 'lifetime', pro_until = NULL WHERE id = ?")
    .bind(row.id)
    .run();
  await logAudit(env, request, { email: env.ADMIN_EMAIL, action: "admin_activate_lifetime", detail: "target=" + email });
  return json({
    user: { email: row.email, display_name: row.display_name, plan: "lifetime", pro_until: null, trial_used: row.trial_used ? 1 : 0 },
  });
}

async function adminRevoke(env, request) {
  // "Khóa lại" (đổi tên ở v3.6, trước là "Hạ về Free"): tài khoản về
  // plan='free' thì theo luật khóa hẳn sẽ bị khóa ngay — dùng để thu hồi
  // khi cần (khách gian lận, duyệt nhầm...). Duyệt lại là mở khóa ngay.
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isValidEmail(email)) return err("Email không đúng định dạng.", 400);
  const row = await env.DB.prepare(
    "SELECT id, email, display_name, trial_used FROM users WHERE email = ?",
  )
    .bind(email)
    .first();
  if (!row) return err("Không tìm thấy tài khoản với email này.", 404);
  await env.DB.prepare("UPDATE users SET plan = 'free', pro_until = NULL WHERE id = ?")
    .bind(row.id)
    .run();
  await logAudit(env, request, { email: env.ADMIN_EMAIL, action: "admin_revoke", detail: "target=" + email });
  return json({
    user: { email: row.email, display_name: row.display_name, plan: "free", pro_until: null, trial_used: row.trial_used ? 1 : 0 },
  });
}

// ==================== Families ====================

/** Sổ cá nhân mặc định (v3.8.9): tài khoản chưa thuộc sổ/gia đình nào thì
 *  tự tạo "Sổ của <tên>" với mình là Chủ hộ để vào ghi thu chi ngay.
 *  Đã có sổ rồi thì giữ nguyên, không tạo thêm, dữ liệu cũ không mất. */
async function ensurePersonalBook(env, user) {
  const existing = await env.DB.prepare(
    `SELECT f.id, f.name, f.invite_code, f.savings_goal, f.opening_balance, fm.role
     FROM families f JOIN family_members fm ON fm.family_id = f.id
     WHERE fm.user_id = ? AND fm.status = 'approved' ORDER BY f.created_at LIMIT 1`,
  ).bind(user.id).first();
  if (existing) return existing;
  const name = "Sổ của " + (user.display_name || "mình");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  let inviteCode = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = genInviteCode();
    try {
      await env.DB.prepare(
        "INSERT INTO families (id, name, invite_code, savings_goal, opening_balance, created_by, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)",
      ).bind(id, name, code, user.id, now).run();
      inviteCode = code;
      break;
    } catch (e) {
      if (!/UNIQUE constraint failed: families.invite_code/.test(String(e && e.message))) throw e;
    }
  }
  if (!inviteCode) throw new Error("Không tạo được mã mời cho sổ cá nhân.");
  await env.DB.prepare(
    "INSERT INTO family_members (family_id, user_id, role, status) VALUES (?, ?, 'owner', 'approved')",
  ).bind(id, user.id).run();
  return { id, name, invite_code: inviteCode, savings_goal: 0, opening_balance: 0, role: "owner" };
}

async function listFamilies(env, user) {
  // Tài khoản cũ chưa tham gia gia đình nào (vd Thái Sơn) đăng nhập lại
  // cũng tự có sổ cá nhân, không kẹt ở màn chọn gia đình (v3.8.9).
  await ensurePersonalBook(env, user);
  const rows = await env.DB.prepare(
    `SELECT f.id, f.name, f.invite_code, f.savings_goal, f.opening_balance, fm.role,
            (SELECT COUNT(*) FROM family_members fm2 WHERE fm2.family_id = f.id AND fm2.status = 'approved') AS member_count
     FROM families f JOIN family_members fm ON fm.family_id = f.id
     WHERE fm.user_id = ? AND fm.status = 'approved' ORDER BY f.created_at`,
  )
    .bind(user.id)
    .all();
  return json({
    families: (rows.results || []).map((r) => ({
      id: r.id,
      name: r.name,
      invite_code: r.invite_code,
      role: r.role,
      savings_goal: r.savings_goal,
      opening_balance: r.opening_balance,
      member_count: Number(r.member_count) || 0,
      max_members: MAX_FAMILY_MEMBERS,
    })),
  });
}

async function createFamily(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return err("Vui lòng nhập tên gia đình.", 400);
  if (name.length > 80) return err("Tên gia đình tối đa 80 ký tự.", 400);
  const savingsGoal = body.savings_goal === undefined ? 0 : body.savings_goal;
  const openingBalance = body.opening_balance === undefined ? 0 : body.opening_balance;
  if (!isNonNegInt(savingsGoal)) return err("Mục tiêu tiết kiệm phải là số nguyên không âm.", 400);
  if (!isNonNegInt(openingBalance)) return err("Số dư đầu kỳ phải là số nguyên không âm.", 400);

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  let inviteCode = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = genInviteCode();
    try {
      await env.DB.prepare(
        "INSERT INTO families (id, name, invite_code, savings_goal, opening_balance, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(id, name, code, savingsGoal, openingBalance, user.id, now)
        .run();
      inviteCode = code;
      break;
    } catch (e) {
      if (!/UNIQUE constraint failed: families.invite_code/.test(String(e && e.message))) throw e;
    }
  }
  if (!inviteCode) return err("Không tạo được mã mời, vui lòng thử lại.", 500);

  await env.DB.prepare(
    "INSERT INTO family_members (family_id, user_id, role, status) VALUES (?, ?, 'owner', 'approved')",
  )
    .bind(id, user.id)
    .run();

  return json(
    {
      family: {
        id,
        name,
        invite_code: inviteCode,
        savings_goal: savingsGoal,
        opening_balance: openingBalance,
      },
    },
    201,
  );
}

async function familyByCode(env, request, url, user) {
  const code = (url.searchParams.get("code") || "").trim().toUpperCase();
  if (!code) return err("Vui lòng nhập mã mời.", 400);
  // Chống dò mã mời: sai 10 lần/15 phút (theo tài khoản) thì khóa tạm.
  const key = "invite:" + user.id;
  const lock = await rateLockRemainingMinutes(env, key);
  if (lock > 0) return err(`Bạn nhập sai mã mời quá nhiều lần. Vui lòng thử lại sau ${lock} phút.`, 429);
  const row = await env.DB.prepare("SELECT id, name FROM families WHERE invite_code = ?")
    .bind(code)
    .first();
  if (!row) {
    await recordRateHit(env, key, 10, 15 * 60 * 1000, 15 * 60 * 1000);
    return err("Không tìm thấy gia đình với mã mời này.", 404);
  }
  return json({ id: row.id, name: row.name });
}

async function getFamilyDetail(env, family, role) {
  const rows = await env.DB.prepare(
    `SELECT fm.user_id, fm.role, fm.status, u.display_name, u.email
     FROM family_members fm JOIN users u ON u.id = fm.user_id
     WHERE fm.family_id = ? ORDER BY fm.role, u.display_name`,
  )
    .bind(family.id)
    .all();
  const members = (rows.results || []).map((r) => ({
    user_id: r.user_id,
    display_name: r.display_name,
    email: r.email,
    role: r.role,
    status: r.status,
  }));
  return json({
    family: {
      id: family.id,
      name: family.name,
      invite_code: family.invite_code,
      savings_goal: family.savings_goal,
      opening_balance: family.opening_balance,
      member_count: members.filter((m) => m.status === "approved").length,
      max_members: MAX_FAMILY_MEMBERS,
    },
    my_role: role,
    members,
  });
}

async function joinFamily(env, request, user, family) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const code = typeof body.invite_code === "string" ? body.invite_code.trim().toUpperCase() : "";
  if (!code || code !== family.invite_code) {
    await recordRateHit(env, "invite:" + user.id, 10, 15 * 60 * 1000, 15 * 60 * 1000);
    return err("Mã mời không đúng.", 400);
  }
  const existingMember = await env.DB.prepare(
    "SELECT status FROM family_members WHERE family_id = ? AND user_id = ?",
  )
    .bind(family.id, user.id)
    .first();
  if (existingMember && existingMember.status === "approved") {
    return err("Bạn đã là thành viên của gia đình này rồi.", 400);
  }
  const existing = await env.DB.prepare(
    "SELECT * FROM join_requests WHERE family_id = ? AND user_id = ?",
  )
    .bind(family.id, user.id)
    .first();
  if (existing && existing.status === "pending") {
    return json({ request: publicJoinRequest(existing) });
  }
  // Giới hạn 4 người (mới ở v3.8): đủ 4 thành viên đã duyệt thì không nhận
  // thêm đơn xin vào nữa (cả đơn mới lẫn đơn cũ bị từ chối xin gửi lại).
  // Thành viên cũ đã ở trong (nếu gia đình nào vượt 4 vì dữ liệu cũ) giữ nguyên.
  const memberCount = await countApprovedMembers(env, family.id);
  if (memberCount >= MAX_FAMILY_MEMBERS) return err(FAMILY_FULL_MSG, 400);
  const now = new Date().toISOString();
  if (existing) {
    // Đơn cũ đã bị từ chối (hoặc đã duyệt nhưng chưa vào): mở lại thành pending.
    await env.DB.prepare(
      "UPDATE join_requests SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL, created_at = ? WHERE id = ?",
    )
      .bind(now, existing.id)
      .run();
    return json({
      request: publicJoinRequest({ ...existing, status: "pending", created_at: now }),
    });
  }
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO join_requests (id, family_id, user_id, requester_name, requester_email, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
  )
    .bind(id, family.id, user.id, user.display_name, user.email, now)
    .run();
  return json(
    {
      request: {
        id,
        user_id: user.id,
        requester_name: user.display_name,
        requester_email: user.email,
        status: "pending",
        created_at: now,
      },
    },
    201,
  );
}

function publicJoinRequest(r) {
  return {
    id: r.id,
    user_id: r.user_id,
    requester_name: r.requester_name,
    requester_email: r.requester_email,
    status: r.status,
    created_at: r.created_at,
  };
}

async function listRequests(env, familyId) {
  const rows = await env.DB.prepare(
    "SELECT * FROM join_requests WHERE family_id = ? ORDER BY created_at DESC",
  )
    .bind(familyId)
    .all();
  return json({ requests: (rows.results || []).map(publicJoinRequest) });
}

async function reviewRequest(env, request, user, familyId, reqId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const action = body.action;
  if (action !== "approve" && action !== "reject") {
    return err("Hành động không hợp lệ.", 400);
  }
  const role = body.role === undefined ? "member" : body.role;
  if (action === "approve" && role !== "member" && role !== "viewer") {
    return err("Vai trò không hợp lệ.", 400);
  }
  const req = await env.DB.prepare(
    "SELECT * FROM join_requests WHERE id = ? AND family_id = ?",
  )
    .bind(reqId, familyId)
    .first();
  if (!req) return err("Không tìm thấy đơn xin vào.", 404);
  if (req.status !== "pending") return err("Đơn này đã được xử lý rồi.", 400);

  const now = new Date().toISOString();
  if (action === "approve") {
    // Giới hạn 4 người (mới ở v3.8): duyệt khi gia đình đã đủ 4 thành viên
    // thì từ chối. Người đã là thành viên rồi thì duyệt lại cho qua
    // (không tăng thêm người).
    const already = await env.DB.prepare(
      "SELECT status FROM family_members WHERE family_id = ? AND user_id = ?",
    )
      .bind(familyId, req.user_id)
      .first();
    if (!already || already.status !== "approved") {
      const memberCount = await countApprovedMembers(env, familyId);
      if (memberCount >= MAX_FAMILY_MEMBERS) return err(FAMILY_FULL_MSG, 400);
    }
    await env.DB.prepare(
      "UPDATE join_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ?",
    )
      .bind(user.id, now, reqId)
      .run();
    await env.DB.prepare(
      `INSERT INTO family_members (family_id, user_id, role, status) VALUES (?, ?, ?, 'approved')
       ON CONFLICT(family_id, user_id) DO UPDATE SET role = excluded.role, status = 'approved'`,
    )
      .bind(familyId, req.user_id, role)
      .run();
    return json({ request: publicJoinRequest({ ...req, status: "approved" }) });
  }
  await env.DB.prepare(
    "UPDATE join_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE id = ?",
  )
    .bind(user.id, now, reqId)
    .run();
  return json({ request: publicJoinRequest({ ...req, status: "rejected" }) });
}

// ==================== Transactions ====================

function validateTransactionInput(body) {
  if (!body || typeof body !== "object") return "Dữ liệu gửi lên không đúng định dạng.";
  if (body.type !== "thu" && body.type !== "chi") return "Loại giao dịch phải là thu hoặc chi.";
  if (typeof body.category !== "string" || !body.category.trim()) {
    return "Vui lòng chọn danh mục.";
  }
  if (!isPositiveInt(body.amount)) return "Số tiền phải là số nguyên lớn hơn 0.";
  const date = body.transaction_date !== undefined ? body.transaction_date : body.date;
  if (!isValidDate(date)) return "Ngày giao dịch không hợp lệ (định dạng YYYY-MM-DD).";
  if (body.member_name !== undefined && typeof body.member_name !== "string") {
    return "Tên thành viên không hợp lệ.";
  }
  if (body.content !== undefined && typeof body.content !== "string") {
    return "Nội dung không hợp lệ.";
  }
  if (body.category.trim().length > 80) return "Tên danh mục quá dài.";
  if (typeof body.member_name === "string" && body.member_name.length > 80) return "Tên thành viên quá dài.";
  if (typeof body.content === "string" && body.content.length > 500) return "Nội dung tối đa 500 ký tự.";
  return null;
}

async function listTransactions(env, url, familyId) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const type = url.searchParams.get("type");
  const category = url.searchParams.get("category");
  const member = url.searchParams.get("member");
  let sql = "SELECT * FROM transactions WHERE family_id = ?";
  const binds = [familyId];
  if (from) {
    if (!isValidDate(from)) return err("Ngày bắt đầu không hợp lệ.", 400);
    sql += " AND transaction_date >= ?";
    binds.push(from);
  }
  if (to) {
    if (!isValidDate(to)) return err("Ngày kết thúc không hợp lệ.", 400);
    sql += " AND transaction_date <= ?";
    binds.push(to);
  }
  if (type) {
    if (type !== "thu" && type !== "chi") return err("Loại giao dịch không hợp lệ.", 400);
    sql += " AND type = ?";
    binds.push(type);
  }
  if (category) {
    sql += " AND category = ?";
    binds.push(category);
  }
  if (member) {
    sql += " AND member_name = ?";
    binds.push(member);
  }
  sql += " ORDER BY transaction_date DESC, created_at DESC";
  const rows = await env.DB.prepare(sql).bind(...binds).all();
  return json({ transactions: (rows.results || []).map(publicTransaction) });
}

async function createTransaction(env, request, user, familyId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const error = validateTransactionInput(body);
  if (error) return err(error, 400);
  const date = body.transaction_date !== undefined ? body.transaction_date : body.date;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const memberName =
    typeof body.member_name === "string" && body.member_name.trim()
      ? body.member_name.trim()
      : "Chung cả nhà";
  const content = typeof body.content === "string" ? body.content : "";
  await env.DB.prepare(
    `INSERT INTO transactions (id, family_id, user_id, type, category, amount, transaction_date, member_name, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, familyId, user.id, body.type, body.category.trim(), body.amount, date, memberName, content, now)
    .run();
  const row = await env.DB.prepare("SELECT * FROM transactions WHERE id = ?").bind(id).first();
  return json({ transaction: publicTransaction(row) }, 201);
}

async function updateTransaction(env, request, familyId, txId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const existing = await env.DB.prepare(
    "SELECT * FROM transactions WHERE id = ? AND family_id = ?",
  )
    .bind(txId, familyId)
    .first();
  if (!existing) return err("Không tìm thấy giao dịch.", 404);
  // Khóa loại thu/chi khi sửa (v3.9.3): sửa một khoản không tự đổi
  // thu thành chi hay ngược lại — muốn đổi loại thì xóa rồi ghi lại
  // đúng loại. Chặn cả bản giao diện cũ còn trong bộ nhớ đệm gửi
  // type đã bị lật, tránh âm thầm làm sai sổ/tổng quan.
  if (body.type !== undefined && body.type !== existing.type) {
    return err(
      "Không đổi được khoản " + (existing.type === "thu" ? "thu" : "chi") +
        " thành khoản " + (body.type === "thu" ? "thu" : "chi") +
        " khi sửa. Bạn xóa khoản này rồi ghi lại đúng loại nhé.",
      400,
    );
  }
  // Cho phép sửa từng trường; trường nào không gửi thì giữ nguyên.
  const merged = {
    type: existing.type,
    category: body.category !== undefined ? body.category : existing.category,
    amount: body.amount !== undefined ? body.amount : existing.amount,
    transaction_date:
      body.transaction_date !== undefined
        ? body.transaction_date
        : body.date !== undefined
          ? body.date
          : existing.transaction_date,
    member_name: body.member_name !== undefined ? body.member_name : existing.member_name,
    content: body.content !== undefined ? body.content : existing.content,
  };
  const error = validateTransactionInput(merged);
  if (error) return err(error, 400);
  const memberName =
    typeof merged.member_name === "string" && merged.member_name.trim()
      ? merged.member_name.trim()
      : "Chung cả nhà";
  await env.DB.prepare(
    `UPDATE transactions SET type = ?, category = ?, amount = ?, transaction_date = ?, member_name = ?, content = ? WHERE id = ?`,
  )
    .bind(merged.type, merged.category.trim(), merged.amount, merged.transaction_date, memberName, merged.content, txId)
    .run();
  const row = await env.DB.prepare("SELECT * FROM transactions WHERE id = ?").bind(txId).first();
  return json({ transaction: publicTransaction(row) });
}

async function deleteTransaction(env, familyId, txId) {
  const res = await env.DB.prepare(
    "DELETE FROM transactions WHERE id = ? AND family_id = ?",
  )
    .bind(txId, familyId)
    .run();
  if (!res.meta || res.meta.changes === 0) return err("Không tìm thấy giao dịch.", 404);
  return json({ ok: true });
}

// ==================== Budgets ====================

async function listBudgets(env, familyId) {
  const rows = await env.DB.prepare("SELECT category, limit_amount FROM budgets WHERE family_id = ?")
    .bind(familyId)
    .all();
  const budgets = {};
  for (const r of rows.results || []) budgets[r.category] = r.limit_amount;
  return json({ budgets });
}

async function upsertBudget(env, request, familyId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const category = typeof body.category === "string" ? body.category.trim() : "";
  if (!category) return err("Vui lòng nhập danh mục.", 400);
  if (!isNonNegInt(body.limit)) return err("Hạn mức phải là số nguyên không âm.", 400);
  await env.DB.prepare(
    `INSERT INTO budgets (family_id, category, limit_amount) VALUES (?, ?, ?)
     ON CONFLICT(family_id, category) DO UPDATE SET limit_amount = excluded.limit_amount`,
  )
    .bind(familyId, category, body.limit)
    .run();
  return json({ budget: { category, limit: body.limit } });
}

async function deleteBudget(env, familyId, category) {
  const res = await env.DB.prepare("DELETE FROM budgets WHERE family_id = ? AND category = ?")
    .bind(familyId, category)
    .run();
  if (!res.meta || res.meta.changes === 0) return err("Không tìm thấy ngân sách.", 404);
  return json({ ok: true });
}

// ==================== Recurring ====================

async function listRecurring(env, familyId) {
  const rows = await env.DB.prepare(
    "SELECT id, type, name, category, amount, day_of_month AS day FROM recurring_items WHERE family_id = ? ORDER BY day_of_month, name",
  )
    .bind(familyId)
    .all();
  return json({ recurring: rows.results || [] });
}

async function createRecurring(env, request, user, familyId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  if (body.type !== "thu" && body.type !== "chi") return err("Loại khoản cố định phải là thu hoặc chi.", 400);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return err("Vui lòng nhập tên khoản cố định.", 400);
  if (name.length > 80) return err("Tên khoản cố định tối đa 80 ký tự.", 400);
  const category = typeof body.category === "string" ? body.category.trim() : "";
  if (!category) return err("Vui lòng chọn danh mục.", 400);
  if (!isPositiveInt(body.amount)) return err("Số tiền phải là số nguyên lớn hơn 0.", 400);
  const day = body.day !== undefined ? body.day : body.day_of_month;
  if (!Number.isInteger(day) || day < 1 || day > 28) {
    return err("Ngày trong tháng phải là số nguyên từ 1 đến 28.", 400);
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO recurring_items (id, family_id, type, name, category, amount, day_of_month, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, familyId, body.type, name, category, body.amount, day, user.id, now)
    .run();
  return json(
    { recurring: { id, type: body.type, name, category, amount: body.amount, day } },
    201,
  );
}

async function deleteRecurring(env, familyId, recId) {
  const res = await env.DB.prepare(
    "DELETE FROM recurring_items WHERE id = ? AND family_id = ?",
  )
    .bind(recId, familyId)
    .run();
  if (!res.meta || res.meta.changes === 0) return err("Không tìm thấy khoản cố định.", 404);
  return json({ ok: true });
}

async function applyRecurring(env, user, familyId) {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const rows = await env.DB.prepare("SELECT * FROM recurring_items WHERE family_id = ?")
    .bind(familyId)
    .all();
  let added = 0;
  let skipped = 0;
  for (const item of rows.results || []) {
    const date = `${year}-${month}-${String(item.day_of_month).padStart(2, "0")}`;
    const content = "[Cố định] " + item.name;
    const dup = await env.DB.prepare(
      "SELECT id FROM transactions WHERE family_id = ? AND transaction_date = ? AND content = ?",
    )
      .bind(familyId, date, content)
      .first();
    if (dup) {
      skipped++;
      continue;
    }
    await env.DB.prepare(
      `INSERT INTO transactions (id, family_id, user_id, type, category, amount, transaction_date, member_name, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Chung cả nhà', ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        familyId,
        user.id,
        item.type,
        item.category,
        item.amount,
        date,
        content,
        new Date().toISOString(),
      )
      .run();
    added++;
  }
  return json({ added, skipped });
}

// ==================== Settings ====================

function getSettings(family) {
  return json({
    name: family.name,
    savings_goal: family.savings_goal,
    opening_balance: family.opening_balance,
  });
}

async function updateSettings(env, request, familyId, userId, effPlan) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const updates = [];
  const binds = [];
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return err("Tên gia đình không được để trống.", 400);
    if (name.length > 80) return err("Tên gia đình tối đa 80 ký tự.", 400);
    updates.push("name = ?");
    binds.push(name);
  }
  if (body.savings_goal !== undefined) {
    if (!isNonNegInt(body.savings_goal)) return err("Mục tiêu tiết kiệm phải là số nguyên không âm.", 400);
    // Mục tiêu tiết kiệm là tính năng Pro: chỉ chặn khi ĐỔI giá trị,
    // gửi lại đúng giá trị cũ thì vẫn cho qua (để người đang dùng Pro vẫn lưu
    // được tên gia đình / số dư đầu kỳ trong cùng 1 lần bấm Lưu).
    // Gói hiệu lực tính theo gia đình (mới ở v3.8): Chủ hộ Pro thì cả nhà dùng.
    const current = await getFamily(env, familyId);
    if (Number(body.savings_goal) !== Number(current ? current.savings_goal : 0)) {
      if (!effPlan || !effPlan.is_pro) return err(PRO_REQUIRED_MSG, 403);
    }
    updates.push("savings_goal = ?");
    binds.push(body.savings_goal);
  }
  if (body.opening_balance !== undefined) {
    if (!isNonNegInt(body.opening_balance)) return err("Số dư đầu kỳ phải là số nguyên không âm.", 400);
    updates.push("opening_balance = ?");
    binds.push(body.opening_balance);
  }
  if (updates.length === 0) return err("Không có gì để cập nhật.", 400);
  binds.push(familyId);
  await env.DB.prepare(`UPDATE families SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...binds)
    .run();
  const family = await getFamily(env, familyId);
  return getSettings(family);
}

// ==================== Categories ====================

async function listCategories(env, familyId) {
  return json({ categories: await getCategories(env, familyId) });
}

async function createCategory(env, request, familyId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  if (body.type !== "thu" && body.type !== "chi") return err("Loại danh mục phải là thu hoặc chi.", 400);
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return err("Vui lòng nhập tên danh mục.", 400);
  if (name.length > 40) return err("Tên danh mục tối đa 40 ký tự.", 400);
  const existing = await getCategories(env, familyId);
  const dup = existing[body.type].find((c) => c.toLowerCase() === name.toLowerCase());
  if (dup) {
    return err("Danh mục \"" + dup + "\" đã có rồi.", 400);
  }
  await env.DB.prepare(
    "INSERT INTO custom_categories (family_id, type, name) VALUES (?, ?, ?)",
  )
    .bind(familyId, body.type, name)
    .run();
  return json({ category: { type: body.type, name } }, 201);
}

async function deleteCategory(env, familyId, type, name) {
  if (type !== "thu" && type !== "chi") return err("Loại danh mục không hợp lệ.", 400);
  if (DEFAULT_CATEGORIES[type].includes(name)) {
    return err("Danh mục mặc định không thể xóa.", 400);
  }
  const res = await env.DB.prepare(
    "DELETE FROM custom_categories WHERE family_id = ? AND type = ? AND name = ?",
  )
    .bind(familyId, type, name)
    .run();
  if (!res.meta || res.meta.changes === 0) return err("Không tìm thấy danh mục.", 404);
  return json({ ok: true });
}

async function renameCategory(env, request, familyId, type, oldName) {
  if (type !== "thu" && type !== "chi") return err("Loại danh mục không hợp lệ.", 400);
  if (DEFAULT_CATEGORIES[type].includes(oldName)) {
    return err("Danh mục mặc định không thể sửa tên.", 400);
  }
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return err("Vui lòng nhập tên danh mục.", 400);
  if (name.length > 40) return err("Tên danh mục tối đa 40 ký tự.", 400);
  const existing = await getCategories(env, familyId);
  if (!existing[type].includes(oldName)) return err("Không tìm thấy danh mục.", 404);
  const dup = existing[type].find(
    (c) => c !== oldName && c.toLowerCase() === name.toLowerCase(),
  );
  if (dup) return err("Danh mục \"" + dup + "\" đã có rồi.", 400);
  if (name === oldName) return json({ category: { type, name } });
  // Đổi tên đồng bộ mọi chỗ đang dùng tên cũ trong sổ này.
  const stmts = [
    env.DB.prepare(
      "UPDATE custom_categories SET name = ? WHERE family_id = ? AND type = ? AND name = ?",
    ).bind(name, familyId, type, oldName),
    env.DB.prepare(
      "UPDATE transactions SET category = ? WHERE family_id = ? AND type = ? AND category = ?",
    ).bind(name, familyId, type, oldName),
    env.DB.prepare(
      "UPDATE recurring_items SET category = ? WHERE family_id = ? AND type = ? AND category = ?",
    ).bind(name, familyId, type, oldName),
  ];
  if (type === "chi") {
    // Ngân sách chỉ có danh mục chi; nếu tên mới đã có ngân sách thì
    // giữ ngân sách tên mới, bỏ dòng tên cũ còn sót.
    stmts.push(
      env.DB.prepare(
        "UPDATE OR IGNORE budgets SET category = ? WHERE family_id = ? AND category = ?",
      ).bind(name, familyId, oldName),
      env.DB.prepare(
        "DELETE FROM budgets WHERE family_id = ? AND category = ?",
      ).bind(familyId, oldName),
    );
  }
  await env.DB.batch(stmts);
  return json({ category: { type, name } });
}

// ==================== Member labels ====================

async function listMemberLabels(env, familyId) {
  const rows = await env.DB.prepare(
    "SELECT id, name FROM member_labels WHERE family_id = ? ORDER BY name",
  )
    .bind(familyId)
    .all();
  return json({ labels: rows.results || [] });
}

async function createMemberLabel(env, request, familyId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return err("Vui lòng nhập tên nhãn thành viên.", 400);
  if (name.length > 80) return err("Tên nhãn tối đa 80 ký tự.", 400);
  const dup = await env.DB.prepare(
    "SELECT id FROM member_labels WHERE family_id = ? AND name = ?",
  )
    .bind(familyId, name)
    .first();
  if (dup) return err("Nhãn này đã có rồi.", 400);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO member_labels (id, family_id, name, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(id, familyId, name, new Date().toISOString())
    .run();
  return json({ label: { id, name } }, 201);
}

async function deleteMemberLabel(env, familyId, labelId) {
  const label = await env.DB.prepare(
    "SELECT * FROM member_labels WHERE id = ? AND family_id = ?",
  )
    .bind(labelId, familyId)
    .first();
  if (!label) return err("Không tìm thấy nhãn.", 404);
  const used = await env.DB.prepare(
    "SELECT id FROM transactions WHERE family_id = ? AND member_name = ? LIMIT 1",
  )
    .bind(familyId, label.name)
    .first();
  if (used) return err("Nhãn này đã có giao dịch sử dụng, không thể xóa.", 400);
  await env.DB.prepare("DELETE FROM member_labels WHERE id = ?").bind(labelId).run();
  return json({ ok: true });
}

// ==================== Import / Export ====================

async function importData(env, request, user, familyId, effPlan) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const list = body.transactions;
  if (!Array.isArray(list)) return err("Danh sách giao dịch không hợp lệ.", 400);
  if (list.length > 5000) return err("Tối đa 5000 giao dịch mỗi lần nhập.", 400);

  const errors = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    let msg = null;
    if (!t || typeof t !== "object") msg = "Dòng không hợp lệ.";
    else if (t.type !== "thu" && t.type !== "chi") msg = "Loại giao dịch phải là thu hoặc chi.";
    else if (typeof t.category !== "string" || !t.category.trim()) msg = "Thiếu danh mục.";
    else if (!isPositiveInt(t.amount)) msg = "Số tiền phải là số nguyên lớn hơn 0.";
    else if (!isValidDate(t.transaction_date)) msg = "Ngày không hợp lệ (định dạng YYYY-MM-DD).";
    if (msg) {
      errors.push({ row: i + 1, error: msg });
      if (errors.length >= 5) break;
    }
  }
  if (errors.length > 0) {
    return json(
      { error: "Dữ liệu nhập có lỗi, chưa nhập giao dịch nào.", errors },
      400,
    );
  }

  // Budgets gộp kèm (nếu có) cũng phải hợp lệ trước khi nhập.
  const budgets = body.budgets;
  if (budgets !== undefined && (typeof budgets !== "object" || Array.isArray(budgets))) {
    return err("Ngân sách nhập kèm không hợp lệ.", 400);
  }
  if (budgets) {
    for (const [cat, limit] of Object.entries(budgets)) {
      if (!isNonNegInt(limit)) {
        return json(
          {
            error: "Dữ liệu nhập có lỗi, chưa nhập giao dịch nào.",
            errors: [{ row: 0, error: `Hạn mức của danh mục "${cat}" không hợp lệ.` }],
          },
          400,
        );
      }
    }
    // Ngân sách trong file nhập là tính năng Pro: tài khoản không Pro mà
    // lọt qua cổng khóa v3.6 thì chặn cả file và báo rõ. Gói hiệu lực tính
    // theo gia đình (mới ở v3.8): Chủ hộ Pro thì cả nhà dùng.
    if (Object.keys(budgets).length > 0) {
      if (!effPlan || !effPlan.is_pro) return err("File nhập có kèm ngân sách — ngân sách chỉ có ở gói Pro. Anh nâng cấp Pro để nhập cả ngân sách, hoặc nhập file chỉ có giao dịch.", 403);
    }
  }

  const now = new Date().toISOString();
  const stmts = [];
  for (const t of list) {
    const memberName =
      typeof t.member_name === "string" && t.member_name.trim()
        ? t.member_name.trim()
        : "Chung cả nhà";
    stmts.push(
      env.DB.prepare(
        `INSERT INTO transactions (id, family_id, user_id, type, category, amount, transaction_date, member_name, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        familyId,
        user.id,
        t.type,
        t.category.trim(),
        t.amount,
        t.transaction_date,
        memberName,
        typeof t.content === "string" ? t.content : "",
        now,
      ),
    );
  }
  if (budgets) {
    for (const [cat, limit] of Object.entries(budgets)) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO budgets (family_id, category, limit_amount) VALUES (?, ?, ?)
           ON CONFLICT(family_id, category) DO UPDATE SET limit_amount = excluded.limit_amount`,
        ).bind(familyId, cat, limit),
      );
    }
  }
  if (stmts.length > 0) await env.DB.batch(stmts);
  return json({ imported: list.length });
}

async function exportData(env, request, url, family, familyId) {
  const format = (url.searchParams.get("format") || "json").toLowerCase();
  const txRows = await env.DB.prepare(
    "SELECT * FROM transactions WHERE family_id = ? ORDER BY transaction_date DESC, created_at DESC",
  )
    .bind(familyId)
    .all();
  const transactions = (txRows.results || []).map(publicTransaction);

  if (format === "csv") {
    const header = "Ngày,Loại,Danh mục,Số tiền,Thành viên,Nội dung thu chi";
    const esc = (v) => {
      const s = String(v ?? "");
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = transactions.map((t) =>
      [
        t.transaction_date,
        t.type === "thu" ? "Thu" : "Chi",
        t.category,
        t.amount,
        t.member_name,
        t.content,
      ]
        .map(esc)
        .join(","),
    );
    const csv = "\uFEFF" + [header, ...lines].join("\n");
    return new Response(csv, {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="quan-ly-tai-chinh-${familyId}.csv"`,
      },
    });
  }

  const members = await env.DB.prepare(
    `SELECT u.display_name, fm.role FROM family_members fm JOIN users u ON u.id = fm.user_id
     WHERE fm.family_id = ? AND fm.status = 'approved' ORDER BY u.display_name`,
  )
    .bind(familyId)
    .all();
  const labels = await env.DB.prepare(
    "SELECT name FROM member_labels WHERE family_id = ? ORDER BY name",
  )
    .bind(familyId)
    .all();
  const recurring = await env.DB.prepare(
    "SELECT id, type, name, category, amount, day_of_month AS day FROM recurring_items WHERE family_id = ? ORDER BY day_of_month, name",
  )
    .bind(familyId)
    .all();
  const budgetRows = await env.DB.prepare(
    "SELECT category, limit_amount FROM budgets WHERE family_id = ?",
  )
    .bind(familyId)
    .all();
  const budgets = {};
  for (const r of budgetRows.results || []) budgets[r.category] = r.limit_amount;

  const data = {
    version: 3,
    app: "quan-ly-tai-chinh-gia-dinh-v3",
    exported_at: new Date().toISOString(),
    settings: {
      familyName: family.name,
      savingsGoal: family.savings_goal,
      openingBalance: family.opening_balance,
    },
    members: (members.results || []).map((m) => ({ name: m.display_name, role: m.role })),
    labels: (labels.results || []).map((l) => l.name),
    categories: await getCategories(env, familyId),
    recurring: recurring.results || [],
    transactions,
    budgets,
  };
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="quan-ly-tai-chinh-${familyId}.json"`,
    },
  });
}

// ==================== 2FA TOTP (v3.9.11) ====================
// Mặc định chưa bật. Cài: nhập mật khẩu → nhận khóa bí mật + 8 mã dự
// phòng (chỉ hiện 1 lần) → nhập đúng mã 6 số đầu tiên mới bật bắt buộc
// khi đăng nhập. Đăng nhập bước 2 nhận mã TOTP hoặc mã dự phòng.

function parseCookieHeader(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      return decodeURIComponent(part.slice(i + 1).trim());
    }
  }
  return null;
}

async function verifyUserPassword(env, userId, password) {
  if (typeof password !== "string" || !password || password.length > 128) return false;
  const row = await env.DB.prepare("SELECT pass_hash FROM users WHERE id = ?").bind(userId).first();
  return !!row && (await verifyPassword(password, row.pass_hash));
}

/** Kiểm 1 mã bước 2 (TOTP hoặc dự phòng) cho user đã bật 2FA.
 *  Đúng thì đánh dấu đã dùng (chống dùng lại) và trả true. */
async function checkSecondFactor(env, userId, code) {
  const clean = String(code || "").trim();
  if (/^\d{6}$/.test(clean.replace(/\s/g, ""))) {
    const row = await env.DB.prepare(
      "SELECT secret, enabled, last_used_step FROM user_totp WHERE user_id = ?",
    ).bind(userId).first();
    if (!row || !row.enabled) return false;
    const secret = await readTotpSecret(env, row.secret);
    if (!secret) return false;
    const step = await verifyTotpCode(secret, clean);
    if (step < 0 || step <= (row.last_used_step || 0)) return false;
    await env.DB.prepare("UPDATE user_totp SET last_used_step = ? WHERE user_id = ?")
      .bind(step, userId).run();
    return true;
  }
  const normalized = normalizeRecoveryCode(clean);
  if (normalized.length !== 12) return false;
  const hash = await sha256Hex(normalized);
  const rec = await env.DB.prepare(
    "SELECT id FROM totp_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
  ).bind(userId, hash).first();
  if (!rec) return false;
  await env.DB.prepare("UPDATE totp_recovery_codes SET used_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), rec.id).run();
  return true;
}

async function loginTwoFactor(env, request, context) {
  const pendingToken = parseCookieHeader(request, TWOFA_COOKIE);
  if (!pendingToken) return err("Phiên nhập mã đã hết hạn. Bạn đăng nhập lại nhé.", 401);
  const tokenHash = await sha256Hex(pendingToken);
  const pending = await env.DB.prepare(
    "SELECT user_id, attempts, expires_at FROM totp_pending WHERE token_hash = ?",
  ).bind(tokenHash).first();
  const clearCookie =
    `${TWOFA_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` +
    (new URL(request.url).protocol === "https:" ? "; Secure" : "");
  if (!pending || new Date(pending.expires_at).getTime() <= Date.now()) {
    if (pending) await env.DB.prepare("DELETE FROM totp_pending WHERE token_hash = ?").bind(tokenHash).run();
    return json({ error: "Phiên nhập mã đã hết hạn. Bạn đăng nhập lại nhé." }, 401, { "Set-Cookie": clearCookie });
  }
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const userRow = await env.DB.prepare(
    "SELECT id, email, display_name, phone, weak_password FROM users WHERE id = ?",
  ).bind(pending.user_id).first();
  if (!userRow) return err("Phiên nhập mã đã hết hạn. Bạn đăng nhập lại nhé.", 401);

  const ok = await checkSecondFactor(env, pending.user_id, body.code);
  if (!ok) {
    const attempts = (pending.attempts || 0) + 1;
    await logAudit(env, request, { userId: userRow.id, email: userRow.email, action: "login_2fa_fail" });
    if (attempts >= 5) {
      await env.DB.prepare("DELETE FROM totp_pending WHERE token_hash = ?").bind(tokenHash).run();
      return json(
        { error: "Nhập sai mã 5 lần. Bạn đăng nhập lại từ đầu nhé." },
        401, { "Set-Cookie": clearCookie },
      );
    }
    await env.DB.prepare("UPDATE totp_pending SET attempts = ? WHERE token_hash = ?")
      .bind(attempts, tokenHash).run();
    return err(`Mã không đúng. (Đã sai ${attempts}/5 lần.)`, 401);
  }
  await env.DB.prepare("DELETE FROM totp_pending WHERE token_hash = ?").bind(tokenHash).run();
  await logAudit(env, request, { userId: userRow.id, email: userRow.email, action: "login_ok_2fa" });
  maybeAutoBackup(env, context);
  const token = await createSession(env, userRow.id);
  // Hai Set-Cookie: xóa vé 2FA + đặt phiên thật.
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...SECURITY_HEADERS,
  });
  headers.append("Set-Cookie", clearCookie);
  headers.append("Set-Cookie", sessionCookieHeader(token, request));
  return new Response(
    JSON.stringify({ user: publicUser(userRow), weak_password: !!userRow.weak_password }),
    { status: 200, headers },
  );
}

async function twoFactorStatus(env, user) {
  const row = await env.DB.prepare(
    "SELECT enabled, confirmed_at FROM user_totp WHERE user_id = ?",
  ).bind(user.id).first();
  const rec = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM totp_recovery_codes WHERE user_id = ? AND used_at IS NULL",
  ).bind(user.id).first();
  return json({
    enabled: !!(row && row.enabled),
    confirmed_at: row ? row.confirmed_at : null,
    recovery_codes_left: rec ? Number(rec.n) || 0 : 0,
  });
}

async function twoFactorSetup(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  if (!(await verifyUserPassword(env, user.id, body.password))) {
    return err("Mật khẩu hiện tại không đúng.", 400);
  }
  const existing = await env.DB.prepare(
    "SELECT enabled FROM user_totp WHERE user_id = ?",
  ).bind(user.id).first();
  if (existing && existing.enabled) {
    return err("Tài khoản đã bật xác thực 2 bước. Muốn cài lại thì tắt trước nhé.", 400);
  }
  const secret = genTotpSecret();
  const now = new Date().toISOString();
  const recoveryCodes = genRecoveryCodes();
  const stmts = [
    env.DB.prepare(
      `INSERT INTO user_totp (user_id, secret, enabled, last_used_step, created_at, confirmed_at)
       VALUES (?, ?, 0, 0, ?, NULL)
       ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, enabled = 0,
         last_used_step = 0, created_at = excluded.created_at, confirmed_at = NULL`,
    ).bind(user.id, await storeTotpSecret(env, secret), now),
    env.DB.prepare("DELETE FROM totp_recovery_codes WHERE user_id = ?").bind(user.id),
  ];
  for (const code of recoveryCodes) {
    stmts.push(
      env.DB.prepare(
        "INSERT INTO totp_recovery_codes (id, user_id, code_hash, used_at, created_at) VALUES (?, ?, ?, NULL, ?)",
      ).bind(crypto.randomUUID(), user.id, await sha256Hex(normalizeRecoveryCode(code)), now),
    );
  }
  await env.DB.batch(stmts);
  await logAudit(env, request, { userId: user.id, email: user.email, action: "totp_setup_started" });
  const label = encodeURIComponent("QLTC Gia đình:" + user.email);
  return json({
    secret,
    secret_grouped: secret.replace(/(.{4})/g, "$1 ").trim(),
    otpauth_url: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("QLTC Gia đình")}&digits=6&period=30`,
    recovery_codes: recoveryCodes,
  });
}

async function twoFactorConfirm(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const row = await env.DB.prepare(
    "SELECT secret, enabled FROM user_totp WHERE user_id = ?",
  ).bind(user.id).first();
  if (!row) return err("Bạn chưa bắt đầu cài xác thực 2 bước.", 400);
  if (row.enabled) return json({ ok: true, enabled: true });
  const secret = await readTotpSecret(env, row.secret);
  const step = secret ? await verifyTotpCode(secret, body.code) : -1;
  if (step < 0) return err("Mã 6 số không đúng. Bạn kiểm tra lại ứng dụng xác thực rồi nhập mã mới nhất nhé.", 400);
  await env.DB.prepare(
    "UPDATE user_totp SET enabled = 1, confirmed_at = ?, last_used_step = ? WHERE user_id = ?",
  ).bind(new Date().toISOString(), step, user.id).run();
  await logAudit(env, request, { userId: user.id, email: user.email, action: "totp_enabled" });
  return json({ ok: true, enabled: true });
}

async function twoFactorDisable(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  if (!(await verifyUserPassword(env, user.id, body.password))) {
    return err("Mật khẩu hiện tại không đúng.", 400);
  }
  const row = await env.DB.prepare(
    "SELECT enabled FROM user_totp WHERE user_id = ?",
  ).bind(user.id).first();
  if (!row || !row.enabled) return json({ ok: true, enabled: false });
  if (!(await checkSecondFactor(env, user.id, body.code))) {
    return err("Mã xác thực không đúng (mã 6 số hoặc mã dự phòng).", 400);
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM user_totp WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM totp_recovery_codes WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM totp_pending WHERE user_id = ?").bind(user.id),
  ]);
  await deleteOtherSessions(env, user.id, currentSessionToken(request));
  await logAudit(env, request, { userId: user.id, email: user.email, action: "totp_disabled" });
  return json({ ok: true, enabled: false });
}

// ==================== Quản trị: nhật ký + sao lưu (v3.9.11) ====================

async function adminAuditLog(env, url) {
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "50", 10) || 50));
  const rows = await env.DB.prepare(
    "SELECT email, action, detail, ip, created_at FROM audit_log ORDER BY created_at DESC LIMIT ?",
  ).bind(limit).all();
  return json({ entries: rows.results || [] });
}

async function adminListBackups(env) {
  return json({ backups: await listBackups(env), schedule: "Tự động mỗi ngày khi có người đăng nhập (nếu bản gần nhất đã quá 24 giờ), giữ 14 bản" });
}

async function adminRunBackup(env, request, adminUser) {
  const result = await runBackup(env, "admin-manual");
  await logAudit(env, request, {
    userId: adminUser.id, email: adminUser.email, action: "backup_run",
    detail: "rows=" + result.total_rows + " bytes=" + result.size_bytes,
  });
  return json({ backup: result });
}

async function adminDownloadBackup(env, request, adminUser, backupId) {
  const found = await getBackupJson(env, backupId);
  if (!found || !found.text) return err("Không tìm thấy bản sao lưu này.", 404);
  await logAudit(env, request, {
    userId: adminUser.id, email: adminUser.email, action: "backup_download",
    detail: "backup=" + backupId,
  });
  const stamp = String(found.meta.created_at).slice(0, 10);
  return new Response(found.text, {
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="qltc-sao-luu-${stamp}.json"`,
    },
  });
}

/** Sao lưu tự động kiểu "lười" (v3.9.11): tài khoản Cloudflare Free đã
 *  dùng hết 5 lịch cron nên không thêm lịch cứng được. Thay vào đó, mỗi
 *  lần đăng nhập thành công mà bản sao lưu gần nhất đã quá 24 giờ (hoặc
 *  chưa có bản nào) thì chạy sao lưu nền — dữ liệu chỉ đổi khi có người
 *  dùng nên cách này vẫn có bản sao mỗi ngày có hoạt động. Worker
 *  qltc-backup đã sẵn sàng, gắn lịch cron cứng được ngay khi có suất. */
function maybeAutoBackup(env, context) {
  if (!context || typeof context.waitUntil !== "function") return;
  context.waitUntil((async () => {
    try {
      const last = await env.DB.prepare(
        "SELECT created_at FROM backups ORDER BY created_at DESC LIMIT 1",
      ).first();
      const ageMs = last ? Date.now() - new Date(last.created_at).getTime() : Infinity;
      if (ageMs < 24 * 60 * 60 * 1000) return;
      // Cờ chống chạy trùng trong 1 giờ.
      const flag = await rateLockRemainingMinutes(env, "backup-auto-running");
      if (flag > 0) return;
      await recordRateHit(env, "backup-auto-running", 1, 60 * 60 * 1000, 60 * 60 * 1000);
      const result = await runBackup(env, "auto-login");
      await logAudit(env, null, {
        action: "backup_cron",
        detail: "auto-login rows=" + result.total_rows + " bytes=" + result.size_bytes,
      });
    } catch (e) {
      console.error("auto backup failed:", e && e.message);
    }
  })());
}
