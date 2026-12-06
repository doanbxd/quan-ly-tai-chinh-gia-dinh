/* Quản lý tài chính gia đình — v2.1 DÙNG CHUNG 1 GIA ĐÌNH (Supabase).
   Mỗi người 1 tài khoản riêng, cùng dùng CHUNG 1 sổ của gia đình.
   KHÔNG có admin hệ thống, KHÔNG duyệt tài khoản. Người tạo gia đình
   là Chủ hộ; người khác xin vào bằng mã mời, Chủ hộ duyệt.
   Dữ liệu: transactions, budgets, recurring, custom categories đều
   gắn family_id và chia sẻ cho mọi thành viên đã duyệt của gia đình đó. */

const DEFAULT_CATS = {
  thu: ["Lương", "Thưởng", "Kinh doanh", "Đầu tư", "Thu nhập khác"],
  chi: ["Ăn uống", "Nhà ở / Thuê nhà", "Điện · Nước · Internet", "Đi lại / Xăng xe", "Giáo dục", "Y tế", "Mua sắm", "Giải trí", "Bảo hiểm", "Tiết kiệm", "Chi khác"]
};

const cfg = (window.APP_CONFIG || {});
const CONFIGURED = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
  !String(cfg.SUPABASE_URL).includes("YOUR-PROJECT-REF") &&
  !String(cfg.SUPABASE_ANON_KEY).includes("YOUR-ANON-KEY");

let supabase = null;
if (CONFIGURED && window.supabase) {
  supabase = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
}

let currentUser = null, currentProfile = null;
let families = [], currentFamilyId = null, currentFamily = null, currentRole = null;
let transactions = [], budgets = {}, recurring = [], customCats = { thu: [], chi: [] };
let members = []; // family_members approved, with profiles
let period = "month", customFrom = "", customTo = "", editingTxId = null, showLimit = 50;
let lastDeleted = null, isRegisterMode = false;

const $ = (id) => document.getElementById(id);
const fmt = (n) => new Intl.NumberFormat("vi-VN").format(Math.round(Number(n) || 0)) + " ₫";
const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(String(iso) + "T00:00:00"); if (isNaN(d)) return String(iso); return String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear(); };
const fmtShort = (n) => { const v = Math.abs(Number(n) || 0); if (v >= 1e9) return (v / 1e9).toFixed(1).replace(/\.0$/, "") + " tỉ"; if (v >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, "") + "tr"; if (v >= 1e3) return Math.round(v / 1e3) + "k"; return String(Math.round(v)); };
const CAT_COLORS = ["#166534", "#dc2626", "#d97706", "#2563eb", "#7c3aed", "#db2777", "#0891b2", "#65a30d", "#ea580c", "#4f46e5", "#be185d", "#0f766e"];
const catColor = (name) => { let h = 0; const s = String(name || ""); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return CAT_COLORS[h % CAT_COLORS.length]; };
function paintTxType() { const b = document.getElementById("txSubmit"); if (b) b.classList.toggle("chi", document.getElementById("txType").value === "chi"); }
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const categories = () => ({ thu: [...DEFAULT_CATS.thu, ...customCats.thu], chi: [...DEFAULT_CATS.chi, ...customCats.chi] });
const memberNames = () => ["Chung cả nhà", ...members.map((m) => (m.profiles ? (m.profiles.display_name || m.profiles.email) : "")).filter(Boolean)];

function toast(msg, withUndo) {
  const el = $("toast"); el.textContent = msg;
  if (withUndo) { const b = document.createElement("button"); b.textContent = "Hoàn tác"; b.addEventListener("click", undoDelete); el.appendChild(b); }
  el.style.display = "block"; clearTimeout(el._t); el._t = setTimeout(() => { el.style.display = "none"; }, withUndo ? 10000 : 4000);
}
async function undoDelete() {
  if (!lastDeleted) return;
  const t = lastDeleted; lastDeleted = null;
  const { error } = await supabase.from("transactions").insert({ family_id: currentFamilyId, type: t.type, category: t.category, amount: t.amount, transaction_date: t.transaction_date, member_name: t.member_name, content: t.content, created_by: currentUser.id });
  if (error) toast("Không hoàn tác được: " + error.message);
  else { toast("Đã hoàn tác — giao dịch đã về lại sổ."); await loadFamilyData(); }
}
function inviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = ""; for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}
function show(id) { ["setupView", "loadingView", "authView", "noFamilyView", "appView"].forEach((x) => $(x).classList.add("hidden")); if (id) $(id).classList.remove("hidden"); }
function showMain() {
  ["setupView", "loadingView", "authView", "noFamilyView"].forEach((x) => $(x).classList.add("hidden"));
  $("appView").classList.remove("hidden");
}
function fillCategorySelects() {
  const cats = categories(); const type = $("txType").value;
  $("txCategory").innerHTML = cats[type].map((c) => `<option>${esc(c)}</option>`).join("");
  $("budgetCategory").innerHTML = cats.chi.map((c) => `<option>${esc(c)}</option>`).join("");
  $("recCategory").innerHTML = cats[$("recType").value].map((c) => `<option>${esc(c)}</option>`).join("");
  const all = [...cats.thu, ...cats.chi];
  $("filterCategory").innerHTML = `<option value="all">Mọi danh mục</option>` + all.map((c) => `<option>${esc(c)}</option>`).join("");
}
function fillMemberSelects() {
  const names = memberNames();
  $("txMember").innerHTML = names.map((m) => `<option>${esc(m)}</option>`).join("");
  $("filterMember").innerHTML = `<option value="all">Mọi thành viên</option>` + names.map((m) => `<option>${esc(m)}</option>`).join("");
}
function periodRange() {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  let start, end, label, prevStart, prevEnd;
  if (period === "today") {
    start = new Date(now); end = new Date(now); prevStart = new Date(now); prevStart.setDate(now.getDate() - 1); prevEnd = new Date(prevStart);
    label = "Hôm nay " + now.toLocaleDateString("vi-VN");
  } else if (period === "week") {
    const day = (now.getDay() + 6) % 7;
    start = new Date(now); start.setDate(now.getDate() - day);
    end = new Date(start); end.setDate(start.getDate() + 6);
    prevEnd = new Date(start); prevEnd.setDate(start.getDate() - 1); prevStart = new Date(prevEnd); prevStart.setDate(prevEnd.getDate() - 6);
    label = "Tuần " + start.toLocaleDateString("vi-VN") + " – " + end.toLocaleDateString("vi-VN");
  } else if (period === "year") {
    start = new Date(now.getFullYear(), 0, 1); end = new Date(now.getFullYear(), 11, 31);
    prevStart = new Date(now.getFullYear() - 1, 0, 1); prevEnd = new Date(now.getFullYear() - 1, 11, 31);
    label = "Năm " + now.getFullYear();
  } else if (period === "all") {
    start = new Date(2000, 0, 1); end = new Date(2100, 0, 1); prevStart = start; prevEnd = end; label = "Tất cả thời gian";
  } else if (period === "custom") {
    if (!customFrom || !customTo) return null;
    start = new Date(customFrom + "T00:00:00"); end = new Date(customTo + "T00:00:00");
    const len = Math.round((end - start) / 86400000) + 1;
    prevEnd = new Date(start); prevEnd.setDate(start.getDate() - 1); prevStart = new Date(prevEnd); prevStart.setDate(prevEnd.getDate() - (len - 1));
    label = "Từ " + start.toLocaleDateString("vi-VN") + " đến " + end.toLocaleDateString("vi-VN");
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), 1); end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1); prevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
    label = "Tháng " + (now.getMonth() + 1) + "/" + now.getFullYear();
  }
  return { start: iso(start), end: iso(end), prevStart: iso(prevStart), prevEnd: iso(prevEnd), label };
}
const inRange = (d, a, b) => d >= a && d <= b;
function csvEscape(v) { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function download(filename, content, type) {
  const blob = new Blob([content], { type: type || "application/json;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- auth ----
async function afterLogin() {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { show("authView"); return; }
    currentUser = user;
    $("whoami").textContent = user.email || "";
    $("logoutBtn").classList.remove("hidden");
    const { data: profile, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) throw error;
    if (!profile) {
      $("authMsg").textContent = "Tài khoản đã đăng nhập nhưng chưa có hồ sơ. Anh đăng xuất rồi đăng nhập lại sau vài giây (trigger tạo hồ sơ có thể chạy chậm).";
      show("authView"); return;
    }
    currentProfile = profile;
    await loadFamilies();
  } catch (err) {
    console.error(err);
    $("authMsg").textContent = "Lỗi: " + (err.message || err);
    show("authView");
  }
}

async function loadFamilies() {
  const { data: fm, error } = await supabase.from("family_members")
    .select("role, status, families(id, name, invite_code, savings_goal, opening_balance)")
    .eq("user_id", currentUser.id).eq("status", "approved")
    .order("created_at", { ascending: true });
  if (error) throw error;
  families = (fm || []).map((r) => ({ family: r.families, role: r.role }));
  if (families.length === 0) { show("noFamilyView"); await renderMyJoinRequests(); return; }
  if (!currentFamilyId || !families.some((f) => f.family.id === currentFamilyId)) currentFamilyId = families[0].family.id;
  await loadFamilyData();
  showMain();
}

async function loadFamilyData() {
  const fid = currentFamilyId;
  const fam = families.find((f) => f.family.id === fid);
  currentFamily = fam.family; currentRole = fam.role;
  const [txRes, budRes, recRes, catRes, memRes] = await Promise.all([
    supabase.from("transactions").select("*").eq("family_id", fid).order("transaction_date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("budgets").select("*").eq("family_id", fid),
    supabase.from("recurring_items").select("*").eq("family_id", fid).order("created_at", { ascending: true }),
    supabase.from("custom_categories").select("*").eq("family_id", fid),
    supabase.from("family_members").select("*, profiles(display_name, email)").eq("family_id", fid).eq("status", "approved"),
  ]);
  if (txRes.error) throw txRes.error;
  if (budRes.error) throw budRes.error;
  transactions = txRes.data || [];
  budgets = {}; (budRes.data || []).forEach((b) => { budgets[b.category] = Number(b.limit_amount); });
  recurring = recRes.data || [];
  customCats = { thu: [], chi: [] };
  (catRes.data || []).forEach((c) => customCats[c.type].push(c.name));
  members = memRes.data || [];
  fillMemberSelects(); fillCategorySelects(); paintTxType();
  $("setFamilyName").value = currentFamily.name || "";
  $("setGoal").value = Number(currentFamily.savings_goal || 0) || "";
  $("setOpening").value = Number(currentFamily.opening_balance || 0) || "";
  $("familySelectWrap").classList.toggle("hidden", families.length <= 1);
  $("familySelect").innerHTML = families.map((f) => `<option value="${f.family.id}">${esc(f.family.name)} (${f.role === "owner" ? "Chủ hộ" : f.role === "viewer" ? "Người xem" : "Thành viên"})</option>`).join("");
  $("familySelect").value = currentFamilyId;
  renderAll();
  await renderJoinRequests();
}

async function renderMyJoinRequests() {
  const { data } = await supabase.from("join_requests").select("*").eq("user_id", currentUser.id).order("created_at", { ascending: false });
  const box = $("myJoinRequests");
  if (!data || data.length === 0) { box.innerHTML = ""; return; }
  box.innerHTML = "<h3>Đơn xin vào gia đình của anh</h3>" + data.map((r) => `<p class="muted">${esc(r.status)} — ${new Date(r.created_at).toLocaleDateString("vi-VN")}${r.rejection_reason ? " — Lý do: " + esc(r.rejection_reason) : ""}</p>`).join("");
}

async function renderJoinRequests() {
  if (currentRole !== "owner") { $("joinRequestBox").innerHTML = ""; return; }
  const { data } = await supabase.from("join_requests").select("*").eq("family_id", currentFamilyId).eq("status", "pending").order("created_at", { ascending: false });
  if (!data || data.length === 0) { $("joinRequestBox").innerHTML = "<p class='muted'>Không có đơn xin vào gia đình đang chờ.</p>"; return; }
  $("joinRequestBox").innerHTML = "<h3>Đơn xin vào gia đình — chờ chủ hộ duyệt</h3>" + data.map((r) => `
    <div class="flex" style="justify-content:space-between; padding:8px 0; border-bottom:1px solid #e5e7eb">
      <span>${esc(r.requester_name || r.requester_email)} (${esc(r.requester_email)}) — ${new Date(r.created_at).toLocaleDateString("vi-VN")}</span>
      <span class="flex"><button type="button" data-approve-join="${r.id}">Duyệt vào gia đình</button><button type="button" class="secondary" data-reject-join="${r.id}">Từ chối</button></span>
    </div>`).join("");
  $("joinRequestBox").querySelectorAll("button[data-approve-join]").forEach((b) => b.addEventListener("click", async () => {
    const req = data.find((x) => x.id === b.dataset.approveJoin);
    const { error: upErr } = await supabase.from("join_requests").update({ status: "approved", reviewed_by: currentUser.id, reviewed_at: new Date().toISOString() }).eq("id", req.id);
    if (upErr) { toast("Lỗi: " + upErr.message); return; }
    const { error: memErr } = await supabase.from("family_members").insert({ family_id: currentFamilyId, user_id: req.user_id, role: "member", status: "approved" });
    if (memErr) { toast("Lỗi khi thêm thành viên: " + memErr.message); return; }
    toast("Đã duyệt vào gia đình."); await loadFamilyData();
  }));
  $("joinRequestBox").querySelectorAll("button[data-reject-join]").forEach((b) => b.addEventListener("click", async () => {
    const reason = prompt("Lý do từ chối (không bắt buộc):") || null;
    await supabase.from("join_requests").update({ status: "rejected", rejection_reason: reason, reviewed_by: currentUser.id, reviewed_at: new Date().toISOString() }).eq("id", b.dataset.rejectJoin);
    toast("Đã từ chối đơn xin vào."); await loadFamilyData();
  }));
}

// ------------------------------------------------------------ render ----
function renderAll() {
  $("familyTitle").textContent = "Quản lý tài chính gia đình" + (currentFamily && currentFamily.name ? " — " + currentFamily.name : "");
  $("roleNote").textContent = currentFamily ? `Anh đang xem sổ chung của gia đình "${currentFamily.name}". Vai trò của anh: ${currentRole === "owner" ? "Chủ hộ" : currentRole === "viewer" ? "Người xem (chỉ xem, không ghi được)" : "Thành viên"}. Mã mời: ${currentFamily.invite_code}` : "";
  $("inviteCodeLine").textContent = currentFamily ? `Mã mời của gia đình: ${currentFamily.invite_code} — gửi mã này cho người nhà, họ đăng ký tài khoản rồi nhập mã ở màn hình chưa có gia đình.` : "";
  const canWrite = currentRole === "owner" || currentRole === "member";
  $("addCard").classList.toggle("hidden", !canWrite);
  $("viewerNote").classList.toggle("hidden", canWrite);
  $("budgetForm").querySelector("button").disabled = currentRole !== "owner";
  const range = periodRange();
  $("periodLabel").textContent = range ? range.label : "Anh chọn đủ Từ ngày và Đến ngày để xem kỳ tùy chọn.";
  const txs = transactions.slice().sort((a, b) => (a.transaction_date < b.transaction_date ? 1 : -1));
  const inPeriod = range ? txs.filter((t) => inRange(t.transaction_date, range.start, range.end)) : [];
  const prev = range ? txs.filter((t) => inRange(t.transaction_date, range.prevStart, range.prevEnd)) : [];
  const sum = (list, type) => list.filter((t) => t.type === type).reduce((s, t) => s + Number(t.amount), 0);
  const tin = sum(inPeriod, "thu"), tout = sum(inPeriod, "chi");
  $("kpiIn").textContent = fmt(tin); $("kpiOut").textContent = fmt(tout);
  const bal = tin - tout; $("kpiBalance").textContent = fmt(bal); $("kpiBalance").classList.toggle("neg", bal < 0);
  $("kpiSave").textContent = tin > 0 ? ((tin - tout) / tin * 100).toFixed(1) + "%" : "—";
  const totalIn = sum(txs, "thu"), totalOut = sum(txs, "chi");
  $("kpiTotalBalance").textContent = fmt(Number(currentFamily ? currentFamily.opening_balance || 0 : 0) + totalIn - totalOut);
  const goal = Number(currentFamily ? currentFamily.savings_goal || 0 : 0);
  $("kpiGoal").textContent = goal > 0 ? fmt(goal) : "—";
  if (goal > 0) {
    const pct = Math.max(0, Math.min(100, bal / goal * 100));
    $("goalBar").style.width = pct + "%"; $("goalBar").className = bal >= goal ? "" : (pct >= 80 ? "near" : "");
    $("goalText").textContent = period === "month" ? "Đã tiết kiệm " + fmt(Math.max(0, bal)) + " / " + fmt(goal) + " (" + pct.toFixed(0) + "%) trong tháng này." : "Mục tiêu tiết kiệm tính theo tháng — anh chọn kỳ Tháng này để xem tiến độ.";
  } else { $("goalBar").style.width = "0%"; $("goalText").textContent = "Chưa đặt mục tiêu tiết kiệm tháng — Chủ hộ đặt ở mục Cài đặt gia đình."; }
  // Tổng quan nhanh: hôm nay + tháng này (luôn tính theo tháng hiện tại, không theo kỳ đang chọn).
  const _now = new Date(); const _ym = _now.getFullYear() + "-" + String(_now.getMonth() + 1).padStart(2, "0");
  const _todayStr = todayISO();
  const _monthTxs = txs.filter((t) => String(t.transaction_date).slice(0, 7) === _ym);
  const _todayOut = txs.filter((t) => t.type === "chi" && t.transaction_date === _todayStr).reduce((s, t) => s + Number(t.amount), 0);
  const _tinM = _monthTxs.filter((t) => t.type === "thu").reduce((s, t) => s + Number(t.amount), 0);
  const _toutM = _monthTxs.filter((t) => t.type === "chi").reduce((s, t) => s + Number(t.amount), 0);
  const _balM = _tinM - _toutM;
  const _daysInMonth = new Date(_now.getFullYear(), _now.getMonth() + 1, 0).getDate();
  const _day = _now.getDate(); const _daysLeft = _daysInMonth - _day;
  const _avgDay = _day > 0 ? _toutM / _day : 0;
  const _goalM = Number(currentFamily ? currentFamily.savings_goal || 0 : 0);
  $("ovToday").textContent = fmt(_todayOut);
  const _ovLeft = $("ovMonthLeft"); _ovLeft.textContent = fmt(_balM); _ovLeft.classList.toggle("neg", _balM < 0); _ovLeft.classList.toggle("amt-out", _balM < 0);
  if (_goalM > 0) {
    const _pct = Math.max(0, Math.min(100, _balM / _goalM * 100));
    $("ovSavePct").textContent = _pct.toFixed(0) + "%";
    const _bar = $("ovSaveBar"); _bar.style.width = _pct + "%"; _bar.className = _balM >= _goalM ? "" : (_pct >= 80 ? "near" : "");
  } else if (_tinM > 0) {
    $("ovSavePct").textContent = ((_balM / _tinM) * 100).toFixed(1) + "%";
    $("ovSaveBar").style.width = Math.max(0, Math.min(100, _balM / _tinM * 100)) + "%";
  } else { $("ovSavePct").textContent = "—"; $("ovSaveBar").style.width = "0%"; }
  $("ovTip").textContent = txs.length === 0 ? "Chưa có giao dịch nào — ghi khoản đầu tiên ở form phía trên nhé, chỉ mất khoảng 10 giây."
    : ("Tháng này còn " + _daysLeft + " ngày nữa là hết tháng. Trung bình đang chi " + fmt(_avgDay) + "/ngày" + (_avgDay > 0 ? ", giữ tốc độ này thì cả tháng chi khoảng " + fmt(_avgDay * _daysInMonth) + "." : ".") + (_goalM > 0 && _balM < _goalM ? " Còn thiếu " + fmt(_goalM - Math.max(0, _balM)) + " nữa mới đạt mục tiêu tiết kiệm tháng." : ""));
  $("ledgerSummary").textContent = range ? ("Hiển thị " + inPeriod.length + " giao dịch trong kỳ đang xem · Thu " + fmt(tin) + " · Chi " + fmt(tout)) : "";
  const q = ($("searchInput").value || "").toLowerCase();
  const ft = $("filterType").value, fc = $("filterCategory").value, fm = $("filterMember").value;
  let filtered = inPeriod.filter((t) => (ft === "all" || t.type === ft) && (fc === "all" || t.category === fc) && (fm === "all" || t.member_name === fm) && ((t.category + " " + (t.content || "") + " " + t.member_name).toLowerCase().includes(q)));
  if ($("sortSelect").value === "old") filtered = filtered.slice().reverse();
  if ($("sortSelect").value === "big") filtered = filtered.slice().sort((a, b) => Number(b.amount) - Number(a.amount));
  const shown = filtered.slice(0, showLimit);
  $("ledgerBody").innerHTML = shown.map((t) => `<tr><td>${fmtDate(t.transaction_date)}</td><td><span class="dot" style="background:${catColor(t.category)}"></span><b>${esc(t.category)}</b><br><span class="muted">${esc(t.content || "")}</span></td><td>${esc(t.member_name)}</td><td>${t.type === "thu" ? "Thu" : "Chi"}</td><td class="amt ${t.type === "thu" ? "amt-in" : "amt-out"}">${t.type === "thu" ? "+" : "−"}${fmt(t.amount)}</td><td>${canWrite ? `<button type="button" class="secondary" data-edit="${t.id}">Sửa</button> <button type="button" class="secondary" data-dup="${t.id}">Nhân bản</button> <button type="button" class="danger" data-del="${t.id}">Xóa</button>` : ""}</td></tr>`).join("");
  $("ledgerEmpty").style.display = filtered.length ? "none" : "";
  $("showMoreBtn").classList.toggle("hidden", filtered.length <= showLimit);
  $("showMoreBtn").textContent = "Xem thêm (" + (filtered.length - showLimit) + " giao dịch nữa)";
  $("ledgerBody").querySelectorAll("button[data-del]").forEach((b) => b.addEventListener("click", async () => {
    const t = transactions.find((x) => x.id === b.dataset.del); if (!t) return;
    if (!confirm("Xóa giao dịch " + t.category + " " + fmt(t.amount) + " ngày " + fmtDate(t.transaction_date) + "? Cả nhà sẽ không thấy giao dịch này nữa.")) return;
    lastDeleted = t;
    const { error } = await supabase.from("transactions").delete().eq("id", t.id);
    if (error) toast("Lỗi: " + error.message); else { toast("Đã xóa giao dịch.", true); await loadFamilyData(); }
  }));
  $("ledgerBody").querySelectorAll("button[data-dup]").forEach((b) => b.addEventListener("click", async () => {
    const t = transactions.find((x) => x.id === b.dataset.dup); if (!t) return;
    const { error } = await supabase.from("transactions").insert({ family_id: currentFamilyId, type: t.type, category: t.category, amount: t.amount, transaction_date: todayISO(), member_name: t.member_name, content: t.content, created_by: currentUser.id });
    if (error) toast("Lỗi: " + error.message); else { toast("Đã nhân bản — giao dịch mới ghi ngày hôm nay."); await loadFamilyData(); }
  }));
  $("ledgerBody").querySelectorAll("button[data-edit]").forEach((b) => b.addEventListener("click", () => {
    const t = transactions.find((x) => x.id === b.dataset.edit); if (!t) return;
    editingTxId = t.id; $("txType").value = t.type; fillCategorySelects(); $("txCategory").value = t.category;
    $("txAmount").value = t.amount; $("amountPreview").textContent = fmt(t.amount);
    $("txDate").value = t.transaction_date; $("txMember").value = t.member_name; $("txContent").value = t.content || "";
    $("txSubmit").textContent = "Cập nhật giao dịch"; $("txCancelEdit").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  $("createSampleBtn").style.display = transactions.length === 0 && canWrite ? "" : "none";
  $("deleteAllBtn").style.display = canWrite ? "" : "none";
  const now = new Date(); const mStart = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-01"; const mEnd = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-31";
  const monthOut = txs.filter((t) => t.type === "chi" && inRange(t.transaction_date, mStart, mEnd));
  const byCat = {}; monthOut.forEach((t) => { byCat[t.category] = (byCat[t.category] || 0) + Number(t.amount); });
  const totalMonthOut = Object.values(byCat).reduce((a, b) => a + b, 0);
  $("structure").innerHTML = totalMonthOut === 0 ? "<p class='muted empty'>Chưa có chi tiêu trong tháng này — biểu đồ sẽ hiện ra khi anh ghi khoản chi đầu tiên.</p>" :
    Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => { const pct = v / totalMonthOut * 100; return `<div style="margin:8px 0"><div class="flex" style="justify-content:space-between"><span><span class="dot" style="background:${catColor(c)}"></span>${esc(c)}</span><b>${fmt(v)} (${pct.toFixed(1)}%)</b></div><div class="bar"><div style="width:${pct}%;background:${catColor(c)}"></div></div></div>`; }).join("");
  const byMem = {}; monthOut.forEach((t) => { byMem[t.member_name] = (byMem[t.member_name] || 0) + Number(t.amount); });
  $("byMember").innerHTML = Object.keys(byMem).length === 0 ? "<p class='muted empty'>Chưa có chi tiêu trong tháng này — biểu đồ sẽ hiện ra khi anh ghi khoản chi đầu tiên.</p>" :
    Object.entries(byMem).sort((a, b) => b[1] - a[1]).map(([m, v]) => `<div style="margin:6px 0"><div class="flex" style="justify-content:space-between"><span>${esc(m)}</span><b>${fmt(v)}</b></div></div>`).join("");
  const warnings = [];
  Object.entries(budgets).forEach(([cat, limit]) => {
    const used = byCat[cat] || 0; const pct = Number(limit) > 0 ? used / Number(limit) * 100 : 0;
    if (Number(limit) > 0 && pct >= 80) warnings.push({ cat, used, limit: Number(limit), pct });
  });
  warnings.sort((a, b) => b.pct - a.pct);
  let warnHtml = "";
  if (warnings.length) warnHtml += warnings.map((w) => `<div class="${w.pct >= 100 ? "danger-box" : "warn"}"><b>${esc(w.cat)}: ${w.pct.toFixed(0)}% hạn mức</b> — đã dùng ${fmt(w.used)} / ${fmt(w.limit)} trong tháng này.${w.pct >= 100 ? " Đã vượt ngân sách, cần cắt giảm ngay." : " Sắp chạm hạn mức, nên hạn chế chi thêm ở mục này."}</div>`).join("");
  if (tin > 0 && (tin - tout) / tin < 0.1) warnHtml += `<div class="warn"><b>Tỷ lệ tiết kiệm thấp</b> — kỳ này chỉ tiết kiệm được ${((tin - tout) / tin * 100).toFixed(1)}% thu nhập. Anh xem lại 2–3 danh mục chi lớn nhất ở cơ cấu chi tiêu.</div>`;
  const prevOut = sum(prev, "chi");
  if (prevOut > 0 && tout > prevOut * 1.3) warnHtml += `<div class="warn"><b>Chi tăng đột biến</b> — chi kỳ này cao hơn kỳ trước ${(((tout - prevOut) / prevOut) * 100).toFixed(0)}%. Anh kiểm tra lại các khoản chi lớn mới phát sinh.</div>`;
  if (goal > 0 && period === "month" && tin > 0 && bal < goal * 0.5) warnHtml += `<div class="warn"><b>Chưa đạt nửa mục tiêu tiết kiệm tháng</b> — mới tiết kiệm ${fmt(Math.max(0, bal))} / ${fmt(goal)}.</div>`;
  if (!warnHtml) warnHtml = `<div class="ok">Không có cảnh báo nghiêm trọng trong kỳ này. Tiếp tục giữ chi tiêu trong hạn mức.</div>`;
  $("warnings").innerHTML = warnHtml;
  const prevIn = sum(prev, "thu");
  const diff = (a, b) => (b === 0 ? "—" : (((a - b) / b) * 100).toFixed(1) + "%");
  let biggest = null;
  { const prevByCat = {}; prev.filter((t) => t.type === "chi").forEach((t) => { prevByCat[t.category] = (prevByCat[t.category] || 0) + Number(t.amount); });
    const curByCat = {}; inPeriod.filter((t) => t.type === "chi").forEach((t) => { curByCat[t.category] = (curByCat[t.category] || 0) + Number(t.amount); });
    Object.keys(curByCat).forEach((c) => { const d = curByCat[c] - (prevByCat[c] || 0); if (!biggest || d > biggest.diff) biggest = { cat: c, diff: d }; }); }
  $("compare").innerHTML = !range || period === "all" ? "<p class='muted'>Chế độ Tất cả không có kỳ trước để so sánh. Anh chọn Hôm nay / Tuần / Tháng / Năm để xem so sánh.</p>" :
    `<p>Thu: ${fmt(tin)} (kỳ trước ${fmt(prevIn)}, thay đổi ${diff(tin, prevIn)})<br>Chi: ${fmt(tout)} (kỳ trước ${fmt(prevOut)}, thay đổi ${diff(tout, prevOut)})</p>` +
    (biggest && biggest.diff > 0 ? `<p>Danh mục tăng mạnh nhất: <b>${esc(biggest.cat)}</b>, tăng thêm ${fmt(biggest.diff)} so với kỳ trước.</p>` : "<p>Không có danh mục chi nào tăng mạnh so với kỳ trước.</p>");
  $("budgetList").innerHTML = Object.keys(budgets).length === 0 ? "<p class='muted'>Chưa đặt ngân sách nào. Chỉ Chủ hộ đặt được ngân sách.</p>" :
    Object.entries(budgets).map(([cat, limit]) => {
      const used = byCat[cat] || 0; const pct = Number(limit) > 0 ? Math.min(100, used / Number(limit) * 100) : 0;
      const ratio = Number(limit) > 0 ? used / Number(limit) : 0;
      const label = ratio >= 1 ? "Đã vượt hạn mức" : ratio >= 0.8 ? "Sắp chạm hạn mức" : "Trong hạn mức";
      const cls = ratio >= 1 ? "over" : ratio >= 0.8 ? "near" : "";
      return `<div style="margin:10px 0"><div class="flex" style="justify-content:space-between"><span><span class="dot" style="background:${catColor(cat)}"></span><b>${esc(cat)}</b> — ${fmt(used)} / ${fmt(limit)} (${pct.toFixed(0)}%)</span><span class="muted">${label}</span></div><div class="bar"><div class="${cls}" style="width:${pct}%"></div></div>${currentRole === "owner" ? `<button type="button" class="secondary" data-del-budget="${esc(cat)}" style="margin-top:6px">Xóa ngân sách</button>` : ""}</div>`;
    }).join("");
  $("budgetList").querySelectorAll("button[data-del-budget]").forEach((b) => b.addEventListener("click", async () => {
    await supabase.from("budgets").delete().eq("family_id", currentFamilyId).eq("category", b.dataset.delBudget);
    await loadFamilyData();
  }));
  $("recList").innerHTML = recurring.length === 0 ? "<p class='muted'>Chưa có khoản cố định nào.</p>" :
    recurring.map((r) => `<div class="flex" style="justify-content:space-between; padding:6px 0; border-bottom:1px solid #e5e7eb"><span><b class="${r.type === "thu" ? "amt-in" : "amt-out"}">${r.type === "thu" ? "Thu" : "Chi"}</b> — <b>${esc(r.name)}</b> · ${esc(r.category)} · ${fmt(r.amount)} · ngày ${r.day_of_month} hàng tháng</span>${canWrite ? `<button type="button" class="danger" data-del-rec="${r.id}">Xóa</button>` : ""}</div>`).join("");
  $("recList").querySelectorAll("button[data-del-rec]").forEach((b) => b.addEventListener("click", async () => {
    await supabase.from("recurring_items").delete().eq("id", b.dataset.delRec);
    await loadFamilyData();
  }));
  $("memberListBox").innerHTML = "<h3>Thành viên trong gia đình</h3>" + members.map((m) => `
    <div class="flex" style="justify-content:space-between; padding:6px 0; border-bottom:1px solid #e5e7eb">
      <span>${esc(m.profiles ? (m.profiles.display_name || m.profiles.email) : m.user_id)} — ${m.role === "owner" ? "Chủ hộ" : m.role === "viewer" ? "Người xem" : "Thành viên"}</span>
      ${currentRole === "owner" && m.user_id !== currentUser.id ? `<span class="flex"><select data-role="${m.id}"><option value="member" ${m.role === "member" ? "selected" : ""}>Thành viên</option><option value="viewer" ${m.role === "viewer" ? "selected" : ""}>Người xem</option></select><button type="button" class="danger" data-remove-member="${m.id}">Xóa</button></span>` : ""}
    </div>`).join("");
  $("memberListBox").querySelectorAll("select[data-role]").forEach((s) => s.addEventListener("change", async () => {
    await supabase.from("family_members").update({ role: s.value }).eq("id", s.dataset.role);
    await loadFamilyData();
  }));
  $("memberListBox").querySelectorAll("button[data-remove-member]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Xóa thành viên này khỏi gia đình? Người đó sẽ không thấy sổ nữa.")) return;
    await supabase.from("family_members").delete().eq("id", b.dataset.removeMember);
    await loadFamilyData();
  }));
  drawChart(txs);
}
function drawChart(txs) {
  const canvas = $("chart"); if (!canvas) return;
  // Vẽ theo đúng chiều rộng hiển thị thật (390px hay 1280px đều đọc được chữ),
  // thay vì canvas 900px cố định bị thu nhỏ mờ chữ trên điện thoại.
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.max(280, canvas.clientWidth || 900);
  const ch = 260;
  canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  canvas.style.height = ch + "px";
  const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cw, ch);
  const months = []; const now = new Date();
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ y: d.getFullYear(), m: d.getMonth(), label: (d.getMonth() + 1) + "/" + d.getFullYear() }); }
  const vals = months.map(({ y, m }) => {
    const list = txs.filter((t) => { const d = new Date(t.transaction_date); return d.getFullYear() === y && d.getMonth() === m; });
    return { thu: list.filter((t) => t.type === "thu").reduce((s, t) => s + Number(t.amount), 0), chi: list.filter((t) => t.type === "chi").reduce((s, t) => s + Number(t.amount), 0) };
  });
  const max = Math.max(1, ...vals.flatMap((v) => [v.thu, v.chi]));
  const W = cw, H = ch, bottom = H - 30, top = 24;
  const slot = (W - 16) / 6, bw = Math.min(38, slot * 0.32);
  ctx.font = "12px system-ui"; ctx.fillStyle = "#334155"; ctx.textAlign = "left";
  ctx.fillStyle = "#166534"; ctx.fillRect(20, 8, 12, 12); ctx.fillStyle = "#334155"; ctx.fillText("Thu", 36, 18);
  ctx.fillStyle = "#b91c1c"; ctx.fillRect(90, 8, 12, 12); ctx.fillStyle = "#334155"; ctx.fillText("Chi", 106, 18);
  months.forEach((mo, i) => {
    const x = 8 + i * slot + (slot - bw * 2 - 6) / 2;
    const hThu = (vals[i].thu / max) * (bottom - top); const hChi = (vals[i].chi / max) * (bottom - top);
    ctx.fillStyle = "#166534"; ctx.fillRect(x, bottom - hThu, bw, hThu);
    ctx.fillStyle = "#b91c1c"; ctx.fillRect(x + bw + 6, bottom - hChi, bw, hChi);
    ctx.fillStyle = "#334155"; ctx.font = "11px system-ui"; ctx.textAlign = "center";
    if (vals[i].thu > 0) ctx.fillText(fmtShort(vals[i].thu), x + bw / 2, Math.max(12, bottom - hThu - 4));
    if (vals[i].chi > 0) ctx.fillText(fmtShort(vals[i].chi), x + bw + 6 + bw / 2, Math.max(12, bottom - hChi - 4));
    ctx.font = "12px system-ui"; ctx.fillText(mo.label, 8 + i * slot + slot / 2, H - 8);
    ctx.textAlign = "left";
  });
  $("chartNote").textContent = "Cột xanh là thu, cột đỏ là chi, theo từng tháng trong 6 tháng gần nhất.";
}
function sampleTransactions() {
  const d = new Date(); const iso = (o) => { const x = new Date(d); x.setDate(d.getDate() - o); return x.toISOString().slice(0, 10); };
  return [
    { type: "thu", category: "Lương", amount: 25000000, transaction_date: iso(2), member_name: "Chung cả nhà", content: "Lương tháng" },
    { type: "chi", category: "Ăn uống", amount: 350000, transaction_date: iso(0), member_name: "Chung cả nhà", content: "Đi chợ" },
    { type: "chi", category: "Nhà ở / Thuê nhà", amount: 8000000, transaction_date: iso(1), member_name: "Chung cả nhà", content: "Tiền nhà" },
    { type: "chi", category: "Điện · Nước · Internet", amount: 1200000, transaction_date: iso(3), member_name: "Chung cả nhà", content: "Tiền điện nước" },
    { type: "chi", category: "Đi lại / Xăng xe", amount: 500000, transaction_date: iso(1), member_name: "Chung cả nhà", content: "Đổ xăng" },
    { type: "chi", category: "Giáo dục", amount: 2000000, transaction_date: iso(5), member_name: "Chung cả nhà", content: "Tiền học thêm" },
    { type: "chi", category: "Mua sắm", amount: 1500000, transaction_date: iso(4), member_name: "Chung cả nhà", content: "Mua đồ gia dụng" }
  ];
}
function validateImportData(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { errors: ["File JSON phải là một đối tượng có mảng transactions."] };
  const list = parsed.transactions;
  if (!Array.isArray(list)) return { errors: ["File không có mảng transactions. Đây không phải file sao lưu hợp lệ."] };
  if (list.length === 0) return { errors: ["File không có giao dịch nào để nhập."] };
  if (list.length > 5000) return { errors: ["File có quá nhiều giao dịch (tối đa 5000/lần nhập)."] };
  const rows = [], errors = [];
  list.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") { errors.push("dòng " + (i + 1) + ": không phải đối tượng giao dịch"); return; }
    const pick = (...keys) => { for (const k of keys) if (raw[k] !== undefined && raw[k] !== null && raw[k] !== "") return raw[k]; return undefined; };
    const typeRaw = String(pick("type", "loai") || "").toLowerCase();
    const type = typeRaw === "thu" || typeRaw === "income" ? "thu" : typeRaw === "chi" || typeRaw === "expense" ? "chi" : null;
    const category = pick("category", "danh_muc"); const amount = Number(pick("amount", "so_tien"));
    const dateRaw = pick("transaction_date", "date", "ngay");
    if (!type) errors.push("dòng " + (i + 1) + ": loại phải là thu hoặc chi");
    else if (!category) errors.push("dòng " + (i + 1) + ": thiếu danh mục");
    else if (!Number.isFinite(amount) || amount <= 0) errors.push("dòng " + (i + 1) + ": số tiền phải lớn hơn 0");
    else if (!dateRaw || isNaN(new Date(dateRaw).getTime())) errors.push("dòng " + (i + 1) + ": ngày không hợp lệ");
    else rows.push({ type, category: String(category), amount, transaction_date: new Date(dateRaw).toISOString().slice(0, 10), member_name: String(pick("member_name", "member", "thanh_vien") || "Chung cả nhà"), content: String(pick("content", "noi_dung_thu_chi", "note", "ghi_chu") || "") });
  });
  return { rows, errors };
}
function setAuthMode(register) {
  isRegisterMode = register;
  $("tabLogin").classList.toggle("active", !register);
  $("tabRegister").classList.toggle("active", register);
  $("tabLogin").classList.toggle("secondary", register);
  $("tabRegister").classList.toggle("secondary", !register);
  $("nameField").classList.toggle("hidden", !register);
  $("authSubmit").textContent = register ? "Đăng ký" : "Đăng nhập";
}

document.addEventListener("DOMContentLoaded", () => {
  fillCategorySelects();
  $("txDate").value = todayISO();
  $("txType").addEventListener("change", () => { fillCategorySelects(); paintTxType(); });
  $("recType").addEventListener("change", fillCategorySelects);
  $("txAmount").addEventListener("input", () => { const v = Number($("txAmount").value); $("amountPreview").textContent = v > 0 ? fmt(v) : ""; });
  document.querySelectorAll("button[data-amt]").forEach((b) => b.addEventListener("click", () => { $("txAmount").value = b.dataset.amt; $("amountPreview").textContent = fmt(Number(b.dataset.amt)); }));
  $("tabLogin").addEventListener("click", () => setAuthMode(false));
  $("tabRegister").addEventListener("click", () => setAuthMode(true));
  $("periodTabs").querySelectorAll("button[data-period]").forEach((b) => b.addEventListener("click", () => {
    period = b.dataset.period;
    $("periodTabs").querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b));
    $("customRange").classList.toggle("hidden", period !== "custom");
    if (period === "custom") { customFrom = $("fromDate").value || todayISO().slice(0, 8) + "01"; customTo = $("toDate").value || todayISO(); $("fromDate").value = customFrom; $("toDate").value = customTo; }
    showLimit = 50; renderAll();
  }));
  $("fromDate").addEventListener("change", () => { customFrom = $("fromDate").value; renderAll(); });
  $("toDate").addEventListener("change", () => { customTo = $("toDate").value; renderAll(); });
  ["searchInput", "filterType", "filterCategory", "filterMember", "sortSelect"].forEach((id) => $(id).addEventListener("input", () => { showLimit = 50; renderAll(); }));
  $("showMoreBtn").addEventListener("click", () => { showLimit += 50; renderAll(); });
  $("familySelect").addEventListener("change", async () => { currentFamilyId = $("familySelect").value; await loadFamilyData(); });

  if (!CONFIGURED) { show("setupView"); $("logoutBtn").classList.add("hidden"); return; }
  if (!supabase) {
    $("loadingView").innerHTML = "<p><b>Không tải được thư viện Supabase.</b><br>Trình duyệt chưa tải được file từ cdn.jsdelivr.net, có thể do mạng hoặc mở file khi chưa có mạng. Anh kiểm tra mạng rồi tải lại bằng Ctrl + Shift + R.</p>";
    return;
  }
  show("loadingView");
  let authResolved = false;
  const showAuthOnce = () => { if (!authResolved) { authResolved = true; show("authView"); } };
  setTimeout(() => {
    const lv = $("loadingView");
    if (lv && !lv.classList.contains("hidden")) {
      showAuthOnce();
      const m = $("authMsg");
      if (m) m.textContent = "Kết nối Supabase quá lâu, đã hiện màn hình đăng nhập. Nếu đăng nhập báo lỗi, anh kiểm tra lại Project URL, anon key trong config.js và xem project Supabase còn chạy không.";
    }
  }, 10000);
  try {
    supabase.auth.onAuthStateChange((_event, session) => {
      if (session) { authResolved = true; afterLogin(); }
      else { currentUser = null; currentProfile = null; $("whoami").textContent = ""; $("logoutBtn").classList.add("hidden"); showAuthOnce(); }
    });
    supabase.auth.getSession().then(({ data }) => { if (!data.session) showAuthOnce(); }).catch(() => showAuthOnce());
  } catch (e) { console.error(e); showAuthOnce(); }

  $("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("authEmail").value.trim();
    const password = $("authPass").value;
    const name = $("authName").value.trim();
    $("authMsg").textContent = "";
    try {
      if (isRegisterMode) {
        if (!name) { $("authMsg").textContent = "Anh nhập họ tên để đăng ký."; return; }
        const { error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: name } } });
        if (error) throw error;
        $("authMsg").textContent = "Đã gửi đăng ký. Nếu Supabase bật xác minh email, anh xác minh email trước rồi đăng nhập lại là dùng được ngay — không cần ai duyệt tài khoản.";
        setTimeout(afterLogin, 500);
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) { $("authMsg").textContent = "Lỗi: " + (err.message || err); }
  });
  $("forgotBtn").addEventListener("click", async () => {
    const email = $("authEmail").value.trim();
    if (!email) { $("authMsg").textContent = "Anh nhập email ở ô trên rồi bấm Quên mật khẩu."; return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname });
    $("authMsg").textContent = error ? "Lỗi: " + error.message : "Đã gửi email đặt lại mật khẩu cho " + email + ". Anh kiểm tra hộp thư (cả Spam) rồi bấm link trong email.";
  });

  const doLogout = async () => { await supabase.auth.signOut(); show("authView"); };
  $("logoutBtn").addEventListener("click", doLogout);

  $("createFamilyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("newFamilyName").value.trim(); if (!name) return;
    const code = inviteCode();
    const { data: fam, error } = await supabase.from("families").insert({ name, invite_code: code, created_by: currentUser.id }).select().single();
    if (error) { toast("Lỗi tạo gia đình: " + error.message); return; }
    const { error: memErr } = await supabase.from("family_members").insert({ family_id: fam.id, user_id: currentUser.id, role: "owner", status: "approved" });
    if (memErr) { toast("Lỗi tạo chủ hộ: " + memErr.message); return; }
    toast("Đã tạo gia đình. Mã mời: " + code + " — gửi mã này cho người nhà.");
    currentFamilyId = fam.id;
    await loadFamilies();
  });

  $("joinFamilyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("inviteCode").value.trim();
    const { data: fam, error } = await supabase.rpc("get_family_by_invite_code", { p_code: code });
    if (error || !fam || fam.length === 0) { $("joinMsg").textContent = "Không tìm thấy gia đình với mã mời này. Anh kiểm tra lại mã mời do chủ hộ gửi."; return; }
    const familyId = fam[0].id;
    const { error: insErr } = await supabase.from("join_requests").insert({ family_id: familyId, user_id: currentUser.id, requester_name: currentProfile.display_name || "", requester_email: currentUser.email, status: "pending" });
    if (insErr) { $("joinMsg").textContent = "Lỗi gửi đơn: " + insErr.message + " (có thể anh đã gửi đơn cho gia đình này rồi)."; return; }
    $("joinMsg").textContent = `Đã gửi đơn xin vào gia đình "${fam[0].name}". Chờ chủ hộ duyệt mới thấy sổ.`;
    await renderMyJoinRequests();
  });

  $("txForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (currentRole === "viewer") { toast("Người xem không ghi được giao dịch."); return; }
    const amount = Number($("txAmount").value);
    if (!amount || amount <= 0) { $("txMsg").textContent = "Số tiền phải lớn hơn 0."; return; }
    const dateVal = $("txDate").value;
    if (new Date(dateVal) > new Date(todayISO())) { if (!confirm("Ngày giao dịch là ngày tương lai (" + dateVal + "). Anh vẫn muốn ghi?")) return; }
    const payload = { family_id: currentFamilyId, type: $("txType").value, category: $("txCategory").value, amount, transaction_date: dateVal, member_name: $("txMember").value, content: $("txContent").value.trim(), created_by: currentUser.id };
    let err = null;
    if (editingTxId) {
      const r = await supabase.from("transactions").update(payload).eq("id", editingTxId);
      err = r.error; editingTxId = null; $("txSubmit").textContent = "+ Thêm giao dịch"; $("txCancelEdit").classList.add("hidden");
    } else {
      const r = await supabase.from("transactions").insert(payload);
      err = r.error;
    }
    if (err) { $("txMsg").textContent = "Lỗi: " + err.message; return; }
    $("txMsg").textContent = "Đã lưu giao dịch — cả nhà sẽ thấy ngay.";
    $("txAmount").value = ""; $("amountPreview").textContent = ""; $("txContent").value = ""; $("txDate").value = todayISO();
    await loadFamilyData();
  });
  $("txCancelEdit").addEventListener("click", () => {
    editingTxId = null; $("txSubmit").textContent = "+ Thêm giao dịch"; $("txCancelEdit").classList.add("hidden");
    $("txAmount").value = ""; $("txContent").value = "";
  });

  $("budgetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (currentRole !== "owner") { toast("Chỉ chủ hộ sửa được ngân sách."); return; }
    const { error } = await supabase.from("budgets").upsert(
      { family_id: currentFamilyId, category: $("budgetCategory").value, limit_amount: Number($("budgetLimit").value) },
      { onConflict: "family_id,category" });
    if (error) toast("Lỗi: " + error.message); else { toast("Đã lưu ngân sách."); await loadFamilyData(); }
  });

  $("recForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (currentRole === "viewer") { toast("Người xem không thêm được khoản cố định."); return; }
    const { error } = await supabase.from("recurring_items").insert({
      family_id: currentFamilyId, type: $("recType").value, name: $("recName").value.trim(),
      category: $("recCategory").value, amount: Number($("recAmount").value),
      day_of_month: Math.min(28, Math.max(1, Number($("recDay").value) || 1)), created_by: currentUser.id
    });
    if (error) { toast("Lỗi: " + error.message); return; }
    $("recName").value = ""; $("recAmount").value = ""; toast("Đã thêm khoản cố định — cả nhà dùng chung."); await loadFamilyData();
  });
  $("applyRecBtn").addEventListener("click", async () => {
    const now = new Date(); const ym = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
    let added = 0, skipped = 0;
    for (const r of recurring) {
      const dateStr = ym + "-" + String(r.day_of_month).padStart(2, "0");
      const exists = transactions.some((t) => t.content === "[Cố định] " + r.name && t.transaction_date === dateStr);
      if (exists) { skipped++; continue; }
      const { error } = await supabase.from("transactions").insert({ family_id: currentFamilyId, type: r.type, category: r.category, amount: r.amount, transaction_date: dateStr, member_name: "Chung cả nhà", content: "[Cố định] " + r.name, created_by: currentUser.id });
      if (error) { $("recMsg").textContent = "Lỗi ghi khoản " + r.name + ": " + error.message; await loadFamilyData(); return; }
      added++;
    }
    await loadFamilyData();
    $("recMsg").textContent = added ? ("Đã ghi " + added + " khoản cố định tháng này." + (skipped ? " Bỏ qua " + skipped + " khoản đã ghi rồi." : "")) : "Các khoản cố định tháng này đã ghi đủ rồi, không ghi trùng.";
  });

  $("saveSettingsBtn").addEventListener("click", async () => {
    if (currentRole !== "owner") { $("settingsMsg").textContent = "Chỉ chủ hộ sửa được cài đặt gia đình."; return; }
    const { error } = await supabase.from("families").update({
      name: $("setFamilyName").value.trim() || currentFamily.name,
      savings_goal: Number($("setGoal").value) || 0,
      opening_balance: Number($("setOpening").value) || 0
    }).eq("id", currentFamilyId);
    if (error) { $("settingsMsg").textContent = "Lỗi: " + error.message; return; }
    $("settingsMsg").textContent = "Đã lưu.";
    await loadFamilyData();
  });
  $("addCatBtn").addEventListener("click", async () => {
    const name = $("newCatName").value.trim(); const type = $("newCatType").value; if (!name) return;
    const cats = categories();
    if (cats[type].includes(name)) { toast("Danh mục này đã có rồi."); return; }
    const { error } = await supabase.from("custom_categories").insert({ family_id: currentFamilyId, type, name });
    if (error) { toast("Lỗi: " + error.message); return; }
    $("newCatName").value = ""; toast("Đã thêm danh mục " + name + " — cả nhà dùng chung."); await loadFamilyData();
  });
  $("deleteFamilyBtn").addEventListener("click", async () => {
    if (currentRole !== "owner") { toast("Chỉ chủ hộ xóa được gia đình."); return; }
    if (!confirm("Xóa gia đình này sẽ xóa luôn sổ, ngân sách, khoản cố định và thành viên. Anh chắc chắn chứ?")) return;
    const { error } = await supabase.from("families").delete().eq("id", currentFamilyId);
    if (error) { toast("Lỗi: " + error.message); return; }
    currentFamilyId = null; toast("Đã xóa gia đình."); await loadFamilies();
  });

  $("createSampleBtn").addEventListener("click", async () => {
    if (transactions.length > 0) { toast("Sổ đã có giao dịch, không tạo thêm dữ liệu mẫu để tránh trùng."); return; }
    if (!confirm("Tạo dữ liệu mẫu để thử? Anh xóa được sau.")) return;
    const rows = sampleTransactions().map((t) => ({ ...t, family_id: currentFamilyId, created_by: currentUser.id }));
    const { error } = await supabase.from("transactions").insert(rows);
    if (error) { toast("Lỗi: " + error.message); return; }
    await supabase.from("budgets").upsert([
      { family_id: currentFamilyId, category: "Ăn uống", limit_amount: 5000000 },
      { family_id: currentFamilyId, category: "Mua sắm", limit_amount: 3000000 },
    ], { onConflict: "family_id,category" });
    toast("Đã tạo dữ liệu mẫu."); await loadFamilyData();
  });
  $("deleteAllBtn").addEventListener("click", async () => {
    if (!confirm("Xóa TẤT CẢ giao dịch của gia đình này? Cả nhà sẽ mất sổ. Hành động này không hoàn tác được.")) return;
    const { error } = await supabase.from("transactions").delete().eq("family_id", currentFamilyId);
    if (error) { toast("Lỗi: " + error.message); return; }
    toast("Đã xóa tất cả giao dịch."); await loadFamilyData();
  });

  $("exportJsonBtn").addEventListener("click", () => {
    const payload = { version: 2, app: "quan-ly-tai-chinh-chung-v2", family_id: currentFamilyId, family_name: currentFamily ? currentFamily.name : "", exported_at: new Date().toISOString(), settings: currentFamily ? { savings_goal: currentFamily.savings_goal, opening_balance: currentFamily.opening_balance } : {}, transactions, budgets, recurring, custom_categories: customCats };
    download(`sao-luu-tai-chinh-gia-dinh-${todayISO()}.json`, JSON.stringify(payload, null, 2));
    toast("Đã tải file sao lưu JSON.");
  });
  $("exportCsvBtn").addEventListener("click", () => {
    const header = "Ngày,Loại,Danh mục,Số tiền,Thành viên,Nội dung thu chi";
    const lines = transactions.map((t) => [t.transaction_date, t.type === "thu" ? "Thu" : "Chi", t.category, t.amount, t.member_name, t.content].map(csvEscape).join(","));
    download(`sao-luu-tai-chinh-gia-dinh-${todayISO()}.csv`, [header, ...lines].join("\n"), "text/csv;charset=utf-8");
  });
  $("importJsonInput").addEventListener("change", async (e) => {
    const file = e.target.files[0]; if (!file) return;
    $("importMsg").textContent = "Đang kiểm tra file…";
    try {
      const parsed = JSON.parse(await file.text());
      const { rows, errors } = validateImportData(parsed);
      if (errors.length) {
        $("importMsg").textContent = "File không tương thích, KHÔNG nhập gì cả. Lỗi: " + errors.slice(0, 5).join(" | ") + (errors.length > 5 ? ` (và ${errors.length - 5} lỗi khác)` : "");
        e.target.value = ""; return;
      }
      if (!confirm(`File hợp lệ với ${rows.length} giao dịch. Nhập tất cả vào sổ chung? Dữ liệu hiện có sẽ được giữ nguyên, không bị xóa.`)) { e.target.value = ""; return; }
      const payload = rows.map((r) => ({ ...r, family_id: currentFamilyId, created_by: currentUser.id }));
      for (let i = 0; i < payload.length; i += 200) {
        const chunk = payload.slice(i, i + 200);
        const { error } = await supabase.from("transactions").insert(chunk);
        if (error) { $("importMsg").textContent = "Nhập dở dang, lỗi ở lô " + (i / 200 + 1) + ": " + error.message + ". Anh kiểm tra lại sổ trước khi nhập lại để tránh trùng."; e.target.value = ""; await loadFamilyData(); return; }
      }
      if (parsed.budgets && typeof parsed.budgets === "object") {
        const bRows = Object.entries(parsed.budgets).filter(([, v]) => Number(v) >= 0).map(([cat, v]) => ({ family_id: currentFamilyId, category: cat, limit_amount: Number(v) }));
        if (bRows.length) await supabase.from("budgets").upsert(bRows, { onConflict: "family_id,category" });
      }
      if (Array.isArray(parsed.recurring)) {
        const rRows = parsed.recurring.filter((r) => r && r.name && Number(r.amount) > 0).map((r) => ({ family_id: currentFamilyId, type: r.type === "thu" ? "thu" : "chi", name: String(r.name), category: String(r.category || "Chi khác"), amount: Number(r.amount), day_of_month: Math.min(28, Math.max(1, Number(r.day || r.day_of_month) || 1)), created_by: currentUser.id }));
        if (rRows.length) await supabase.from("recurring_items").insert(rRows);
      }
      $("importMsg").textContent = `Đã nhập ${rows.length} giao dịch vào sổ chung.`;
      await loadFamilyData();
    } catch (err) {
      $("importMsg").textContent = "Lỗi nhập file: " + (err.message || err) + ". Không ghi thêm nếu file chưa qua kiểm tra.";
    }
    e.target.value = "";
  });
});
