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
} from "../_lib.js";

export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const seg = (params.path || []).map((s) => decodeURIComponent(s));

  try {
    return await route(env, request, url, method, seg);
  } catch (e) {
    console.error("API error:", e);
    return err("Đã có lỗi xảy ra, vui lòng thử lại.", 500);
  }
}

async function route(env, request, url, method, seg) {
  // Đảm bảo cột users.phone đã có trên DB live trước mọi API (v3.8.8).
  await ensurePhoneColumn(env);
  // ---------- Auth (không cần đăng nhập) ----------
  if (seg[0] === "auth") {
    if (seg[1] === "register" && method === "POST") return register(env, request);
    if (seg[1] === "login" && method === "POST") return login(env, request);
    if (seg[1] === "logout" && method === "POST") return logout(env, request);
    if (seg[1] === "me" && method === "GET") return me(env, request);
    if (seg[1] === "forgot-password" && method === "POST") return forgotPassword(env, request);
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
    return err("Không tìm thấy.", 404);
  }

  // Mọi API còn lại đều cần đăng nhập.
  const user = await getUserFromRequest(env, request);
  if (!user) return err("Bạn chưa đăng nhập.", 401);

  if (seg[0] !== "families") return err("Không tìm thấy.", 404);

  // GET /api/families/by-code?code=XXXX — ai đăng nhập cũng được
  if (seg[1] === "by-code" && method === "GET") return familyByCode(env, url);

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

async function register(env, request) {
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
  if (typeof password !== "string" || password.length < 6) {
    return err("Mật khẩu phải có ít nhất 6 ký tự.", 400);
  }
  if (!displayName) return err("Vui lòng nhập tên hiển thị.", 400);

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

  const user = { id, email, display_name: displayName, phone };
  // Đăng ký xong dùng ngay (v3.8.9, anh Đoàn chốt 16/12/2026): tự tạo sổ
  // cá nhân "Sổ của <tên>", người đăng ký là Chủ hộ — không bắt tạo gia
  // đình. Muốn cả nhà dùng chung thì mời thêm bằng mã mời sau.
  const family = await ensurePersonalBook(env, user);
  const token = await createSession(env, id);
  return json({ user, family }, 201, { "Set-Cookie": sessionCookieHeader(token, request) });
}

async function login(env, request) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (!email) return err("Vui lòng nhập email.", 400);

  // Đang bị khóa tạm vì sai quá nhiều lần thì chặn ngay, không kiểm mật khẩu.
  const lockedMinutes = await loginLockRemainingMinutes(env, email);
  if (lockedMinutes > 0) {
    return err(
      `Tài khoản này đang bị khóa tạm ${lockedMinutes} phút nữa do đăng nhập sai quá nhiều lần. Vui lòng thử lại sau.`,
      429,
    );
  }

  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!row || typeof password !== "string" || !(await verifyPassword(password, row.pass_hash))) {
    const { fails, justLocked } = await recordFailedLogin(env, email);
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
  const user = publicUser(row);
  const token = await createSession(env, row.id);
  return json({ user }, 200, { "Set-Cookie": sessionCookieHeader(token, request) });
}

async function changePassword(env, request, user) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const currentPassword = body.current_password;
  const newPassword = body.new_password;
  if (typeof currentPassword !== "string" || !currentPassword) {
    return err("Vui lòng nhập mật khẩu hiện tại.", 400);
  }
  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return err("Mật khẩu mới phải có ít nhất 6 ký tự.", 400);
  }
  if (newPassword === currentPassword) {
    return err("Mật khẩu mới phải khác mật khẩu hiện tại.", 400);
  }
  const row = await env.DB.prepare("SELECT pass_hash FROM users WHERE id = ?")
    .bind(user.id)
    .first();
  if (!row || !(await verifyPassword(currentPassword, row.pass_hash))) {
    return err("Mật khẩu hiện tại không đúng.", 400);
  }
  await env.DB.prepare("UPDATE users SET pass_hash = ? WHERE id = ?")
    .bind(await hashPassword(newPassword), user.id)
    .run();
  // Đổi mật khẩu thì đăng xuất mọi máy khác, chỉ giữ phiên đang dùng.
  await deleteOtherSessions(env, user.id, currentSessionToken(request));
  return json({ ok: true });
}

async function resetMemberPassword(env, request, familyId, targetUserId) {
  const body = await parseJsonBody(request);
  if (body === null) return err("Dữ liệu gửi lên không đúng định dạng.", 400);
  const newPassword = body.new_password;
  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return err("Mật khẩu mới phải có ít nhất 6 ký tự.", 400);
  }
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
  await env.DB.prepare("UPDATE users SET pass_hash = ? WHERE id = ?")
    .bind(await hashPassword(newPassword), targetUserId)
    .run();
  // Đặt lại mật khẩu thì đăng xuất mọi phiên của người đó — họ phải
  // đăng nhập lại bằng mật khẩu mới.
  await deleteOtherSessions(env, targetUserId, null);
  return json({ ok: true });
}

async function logout(env, request) {
  await deleteSession(env, request);
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookieHeader() });
}

async function me(env, request) {
  const user = await getUserFromRequest(env, request);
  if (!user) return err("Bạn chưa đăng nhập.", 401);
  // Gói hiệu lực chung (mới ở v3.8): gói riêng, hoặc gói của gia đình mà
  // Chủ hộ đang Pro — lúc đó locked = false để người nhà không bị khóa sai.
  const plan = await getUserEffectiveStatus(env, user.id);
  // is_admin chỉ là cờ hiển thị — mọi API admin vẫn kiểm tra lại phía server.
  return json({ user: publicUser(user), plan, is_admin: isAdminEmail(env, user.email) });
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
  const num = String(100000 + (buf[1] % 900000));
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
  } else if (newPassword.length < 6) {
    return err("Mật khẩu mới phải có ít nhất 6 ký tự.", 400);
  }
  const row = await env.DB.prepare("SELECT id, email, display_name, phone FROM users WHERE email = ?")
    .bind(email).first();
  if (!row) return err("Không tìm thấy tài khoản với email này.", 404);
  const passHash = await hashPassword(newPassword);
  await env.DB.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").bind(passHash, row.id).run();
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id).run();
  await clearFailedLogin(env, email);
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
    return json({
      user: { email: row.email, display_name: row.display_name, plan: "pro", pro_until: until, trial_used: row.trial_used ? 1 : 0 },
    });
  }
  await env.DB.prepare("UPDATE users SET plan = 'lifetime', pro_until = NULL WHERE id = ?")
    .bind(row.id)
    .run();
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

async function familyByCode(env, url) {
  const code = (url.searchParams.get("code") || "").trim().toUpperCase();
  if (!code) return err("Vui lòng nhập mã mời.", 400);
  const row = await env.DB.prepare("SELECT id, name FROM families WHERE invite_code = ?")
    .bind(code)
    .first();
  if (!row) return err("Không tìm thấy gia đình với mã mời này.", 404);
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
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="quan-ly-tai-chinh-${familyId}.json"`,
    },
  });
}
