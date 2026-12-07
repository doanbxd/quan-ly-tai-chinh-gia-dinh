# Quản lý tài chính gia đình — v3.1 (Cloudflare)

Bản dùng chung 1 gia đình: dữ liệu lưu trên web (Cloudflare D1), có đăng
nhập, nhiều người cùng dùng 1 sổ. Giao diện giữ nguyên v1.1 (thẻ Hôm nay &
tháng này, ngày dạng 06/12/2026, thu xanh/chi đỏ, chấm màu danh mục, biểu
đồ, ngân sách, khoản cố định, sao lưu JSON/CSV).

**Trạng thái 07/12/2026: đã xây xong + kiểm thử local đạt 56/56. CHƯA deploy
lên live (qltcgd.pages.dev vẫn chạy v1.1), CHƯA đẩy GitHub.** Deploy chỉ sau
khi anh Đoàn duyệt. Thứ tự khi duyệt: cập nhật bản trên máy anh trước →
đẩy GitHub → deploy web.

## Cấu trúc

```
qltc-v3/
├── wrangler.toml                  # Pages project "qltcgd", binding D1 tên DB
├── migrations/0001_init.sql       # Schema v3 (11 bảng, xem dưới)
├── migrations/0002_password_lockout.sql  # Bảng login_attempts (chống dò mật khẩu)
├── functions/
│   ├── _lib.js                    # Thư viện dùng chung (không thành route)
│   └── api/[[path]].js           # Handler duy nhất, tự routing trong code
├── public/
│   └── index.html                 # Frontend v3.1 (1 file, giao diện v1.1 + màn hình đăng nhập/gia đình)
└── README.md
```

## Bảng D1 (migrations/0001_init.sql)

users, sessions, families, family_members, join_requests, transactions,
budgets, recurring_items, custom_categories, member_labels, login_attempts.
Mọi bảng dữ liệu đều gắn `family_id` — các gia đình tách nhau hoàn toàn. ID dùng
`crypto.randomUUID()`, thời gian lưu ISO text, số tiền là số nguyên VND.

## Đăng nhập & phân quyền

- Email + mật khẩu. Mật khẩu băm PBKDF2-SHA256 qua WebCrypto (muối 16 byte
  riêng từng người, 100.000 vòng, khóa 32 byte, lưu dạng
  `pbkdf2$100000$<muối>$<băm>`). Không lưu mật khẩu chữ thường, không có
  secret nào trong code.
- Phiên: token ngẫu nhiên 32 byte lưu bảng `sessions`, hạn 30 ngày, gửi qua
  cookie `qltc_session` httpOnly + SameSite=Lax (Secure khi chạy https).
- Không admin hệ thống, không duyệt tài khoản. Người tạo gia đình là Chủ hộ.
  Người nhà xin vào bằng mã mời 8 ký tự, Chủ hộ duyệt (vai trò Thành viên
  hoặc Người xem). Chủ hộ sửa ngân sách + cài đặt; Thành viên ghi sổ;
  Người xem chỉ đọc (nút ghi bị vô hiệu + API trả 403).

## Quản lý mật khẩu (mới ở v3.1)

- **Đổi mật khẩu của tôi** (mục Cài đặt, ai cũng dùng được): phải nhập đúng
  mật khẩu hiện tại; mật khẩu mới ≥ 6 ký tự và khác mật khẩu cũ. Đổi xong
  vẫn giữ đăng nhập ở máy này, mọi máy khác bị đăng xuất (phải đăng nhập
  lại bằng mật khẩu mới).
- **Chủ hộ đặt lại mật khẩu cho thành viên** (mục Thành viên gia đình,
  chỉ Chủ hộ thấy nút "Đặt lại mật khẩu" — không có nút cho chính mình):
  Chủ hộ nhập mật khẩu mới (≥ 6 ký tự), xác nhận, người đó bị đăng xuất
  khỏi mọi máy và phải đăng nhập lại bằng mật khẩu mới; Chủ hộ tự báo
  mật khẩu mới cho người đó. Chủ hộ không đặt lại được cho chính mình
  bằng nút này (API trả 400, hướng dẫn dùng Đổi mật khẩu), không đặt
  lại được cho người ngoài gia đình (404), Thành viên thường gọi API
  này bị chặn 403.
- **Quên mật khẩu?** (màn hình đăng nhập): không có gửi email đặt lại
  (app không lưu email gửi đi) — link mở hướng dẫn thật: nhờ Chủ hộ đặt
  lại giúp ở mục Cài đặt → Thành viên gia đình.
- **Chống dò mật khẩu:** đăng nhập sai 5 lần liên tiếp cho 1 email trong
  15 phút thì khóa tạm 15 phút (bảng `login_attempts`, đếm theo email —
  cả email chưa có tài khoản cũng bị đếm để không lộ tài khoản nào tồn
  tại). Lần sai 1–4 báo "Đã sai X/5 lần", lần 5 báo đã bị khóa tạm, lần
  sau khi khóa trả 429 kèm số phút còn lại (cả khi nhập đúng mật khẩu);
  hết khóa đăng nhập đúng lại được. Đăng nhập đúng xóa đếm sai.

## API (tiền tố /api/, trả JSON, lỗi dạng {"error": "...tiếng Việt..."})

- `POST /api/auth/register|login|logout`, `GET /api/auth/me`
- `POST /api/auth/change-password` (đã đăng nhập; `{current_password, new_password}`)
- `POST /api/families/:id/members/:userId/reset-password` (chỉ Chủ hộ; `{new_password}`)
- `GET /api/families`, `POST /api/families`, `GET /api/families/by-code?code=`,
  `GET /api/families/:id`, `POST /api/families/:id/join`,
  `GET /api/families/:id/requests`, `POST /api/families/:id/requests/:reqId`
  (`{action:"approve"|"reject", role?:"member"|"viewer"}`)
- `GET|POST /api/families/:id/transactions`, `PUT|DELETE .../transactions/:txId`
- `GET|POST /api/families/:id/budgets`, `DELETE .../budgets/:category`
- `GET|POST /api/families/:id/recurring`, `DELETE .../recurring/:recId`,
  `POST .../recurring/apply` (ghi khoản cố định tháng này, không trùng)
- `GET|PUT /api/families/:id/settings`
- `GET|POST /api/families/:id/categories`, `DELETE .../categories/:type/:name`
- `GET|POST /api/families/:id/member-labels`, `DELETE .../member-labels/:id`
- `POST /api/families/:id/import` (JSON v1, lỗi thì không nhập gì cả),
  `GET /api/families/:id/export?format=json|csv`

Lưu ý nhỏ khi gọi API: POST transactions chấp nhận cả `date` lẫn
`transaction_date` (nên gửi `transaction_date`); POST recurring chấp nhận
cả `day` lẫn `day_of_month`; PUT transaction sửa từng trường (không gửi
thì giữ nguyên); export JSON trả `members` dạng `[{name, role}]` + thêm
`labels`.

## Chạy local

Wrangler 4.162.0 ở `~/workspace/tools/wrangler-deploy/`
(`node_modules/.bin/wrangler`).

```bash
cd ~/workspace/work/qltc-v3
# Áp migration vào D1 local (lần đầu, hoặc sau khi sửa migration):
~/workspace/tools/wrangler-deploy/node_modules/.bin/wrangler d1 migrations apply qltc-db --local

# Chạy dev server (D1 local, binding DB):
~/workspace/tools/wrangler-deploy/node_modules/.bin/wrangler pages dev public --local --d1 DB=00000000-0000-0000-0000-000000000000 --port 8788
```

**Quan trọng (đã kiểm chứng 07/12):** `--d1 DB=qltc-db` (key theo tên) tạo ra
một D1 local KHÁC với D1 mà `wrangler d1 migrations apply --local` dùng
(key theo `database_id` trong `wrangler.toml`) — dev server sẽ báo
`D1_ERROR: no such table: users`. Phải truyền đúng `database_id` (hiện là
placeholder) vào `--d1 DB=<id>` thì dev server mới đọc cùng file D1 local
đã áp migration. Sau khi thay `database_id` thật trong `wrangler.toml` thì
dùng id thật đó ở cả hai chỗ.

Dữ liệu local lưu trong `.wrangler/state/` (đừng commit, xóa thư mục này
là sạch dữ liệu test).

## Tạo D1 thật + deploy lần đầu (CHƯA CHẠY — làm sau khi anh duyệt)

```bash
cd ~/workspace/work/qltc-v3
# 1. Tạo D1 trên Cloudflare (lấy database_id trả về):
~/workspace/tools/wrangler-deploy/node_modules/.bin/wrangler d1 create qltc-db

# 2. Ghi database_id thật vào wrangler.toml (thay placeholder
#    00000000-0000-0000-0000-000000000000).

# 3. Áp migration lên D1 thật:
~/workspace/tools/wrangler-deploy/node_modules/.bin/wrangler d1 migrations apply qltc-db --remote

# 4. Deploy lên Pages project qltcgd (giữ nguyên URL live qltcgd.pages.dev):
python3 ~/workspace/tools/wrangler-deploy/deploy-pages.py ~/workspace/work/qltc-v3/public qltcgd main
```

Lưu ý: `wrangler pages deploy` với project Pages đã có sẽ deploy cả
`functions/` trong thư mục project (deploy-pages.py truyền dist-dir là
`public/` — kiểm tra sau khi deploy rằng Functions đã lên cùng; nếu
wrangler chỉ đẩy file tĩnh thì phải deploy từ thư mục gốc qltc-v3 bằng
`wrangler pages deploy` với `pages_build_output_dir` trong wrangler.toml).
Kiểm live sau deploy: mở qltcgd.pages.dev phải hiện màn hình đăng nhập,
không còn sổ v1.1 localStorage.

## Nhập dữ liệu v1 sang v3

Dữ liệu v1 localStorage cũ **KHÔNG tự chuyển sang** — phải nhập JSON:

1. Ở bản v1 (v1.1) bấm **Sao lưu JSON** trong mục Sao lưu.
2. Ở v3: đăng nhập → vào sổ gia đình → mục Sao lưu → **Nhập JSON**,
   chọn file vừa sao lưu. Giao dịch được thêm vào sổ, dữ liệu cũ giữ
   nguyên; budgets trong file cũng được gộp vào.
3. File nhập phải là file sao lưu v1 hợp lệ (mảng `transactions`, mỗi
   dòng đủ loại thu/chi, danh mục, số tiền > 0, ngày hợp lệ, tối đa
   5000 dòng). File lỗi thì không nhập gì cả, app báo rõ từng lỗi.

## Kiểm thử local (07/12/2026, wrangler dev + D1 local, Chromium thật)

Kịch bản `~/workspace/tools/pw-test/qltc-v31-test.mjs` (đã xóa sau khi xong):
**56/56 PASS, 0 lỗi trang** (23 kiểm cũ + kiểm mật khẩu mới + tràn ngang).

- Đăng ký 3 tài khoản (A Chủ hộ, B Thành viên, C Người xem), tạo gia đình
  (mã mời 8 ký tự), B/C tìm bằng mã mời → xin vào → A duyệt (B member,
  C viewer) → cả 3 cùng thấy 1 sổ.
- B nhập thu 25.000.000đ + chi 350.000đ → A thấy ngay sau khi tải lại:
  còn lại đúng 24.650.000đ.
- Ngân sách Ăn uống 400.000đ báo đúng **88%**.
- Khoản cố định Tiền nhà 8.000.000đ: apply lần 1 ghi đúng 1 (chi lên
  8.350.000đ), lần 2 báo đã ghi đủ, không trùng.
- Xóa giao dịch rồi Hoàn tác: 3 → 2 → 3 dòng.
- Người xem: thấy banner chỉ đọc + nút Thêm bị vô hiệu; gọi API thêm
  giao dịch bị **403**.
- Nhập JSON v1 mẫu (3 giao dịch) vào được, thu 25.000.000đ → 27.000.000đ;
  import có dòng lỗi thì không nhập gì (400).
- **Quên mật khẩu:** link hiện hướng dẫn thật (nhờ Chủ hộ đặt lại).
- **Đổi mật khẩu:** sai mật khẩu cũ thì báo lỗi, mật khẩu cũ vẫn dùng
  được; đổi đúng thì thành công, phiên hiện tại vẫn hợp lệ, mật khẩu cũ
  không vào được, mật khẩu mới vào được.
- **Chủ hộ đặt lại mật khẩu B (qua UI):** Chủ hộ thấy nút đặt lại của B
  và C, không thấy nút của chính mình; đặt lại xong phiên cũ của B bị
  hủy (401), B đăng nhập bằng mật khẩu mới được, mật khẩu cũ không được.
  Thành viên thường không thấy nút đặt lại + gọi API bị 403; Chủ hộ tự
  đặt lại cho mình qua API này bị 400; đặt lại cho người ngoài gia đình
  bị 404.
- **Khóa tạm:** đăng nhập sai lần 1–4 → 401, lần 5 báo khóa tạm, lần 6
  → 429, mật khẩu đúng trong lúc khóa vẫn 429; mở khóa (giả lập hết
  15 phút bằng cách xóa dòng khóa trong DB local) rồi đăng nhập đúng
  lại được.
- Đăng xuất rồi mở lại bắt đăng nhập lại (401).
- Ảnh 1280px + 390px (form đổi mật khẩu, danh sách thành viên, màn hình
  đăng nhập) đã xem bằng mắt: không tràn ngang (0px), không chồng lấp.
- Kiểm curl backend riêng (trước khi ráp frontend): đăng ký trùng email
  400, login sai mật khẩu 401, join sai mã 400, member tạo ngân sách 403,
  viewer đọc được nhưng ghi 403, import có dòng lỗi thì không nhập gì,
  logout rồi `/api/auth/me` 401 — đều đúng.

Lưu ý khi kiểm lại: `GET /api/auth/me` lúc chưa đăng nhập trả 401 nên
trình duyệt ghi 1 dòng console "Failed to load resource ... 401" — đó là
thông báo của trình duyệt về API trả 401 (hành vi đúng), không phải lỗi
app; test đã loại dòng này khi đếm lỗi trang.

Lưu ý về môi trường kiểm thử (đã kiểm chứng 07/12, không phải lỗi app):
Chromium `@sparticuz/chromium` ở đây rò cookie giữa các context trong
cùng 1 browser, và khi mở 2 browser cùng lúc thì lệnh evaluate/click có
lúc đi lạc sang browser kia (đã bắt được tận tay: poll trong
enterFamily(pageA) đọc được currentUser của B trong khi server log chứng
minh click của A đã chạy loadState đủ 7 endpoint). Vì vậy kịch bản kiểm
chỉ mở 1 browser tại 1 thời điểm, các tài khoản khác tác động qua fetch
Node + cookie phiên. Ngoài ra: 14 tiến trình `wrangler pages dev` cũ
tồn đọng đã từng ăn ~1,4GB RAM làm test chậm/timeout — trước khi chạy
kiểm phải dọn hết tiến trình wrangler cũ rồi mới khởi động server mới.

## Hạn chế đã biết (chưa sửa)

- Danh sách giao dịch tải toàn bộ, chưa phân trang.
- Đăng ký trùng email lộ "Email này đã đăng ký rồi".
- Không có token CSRF riêng (dựa vào SameSite=Lax + JSON).
- `applyRecurring` chống trùng theo nội dung + ngày nên 2 khoản cố định
  cùng tên + cùng ngày sẽ bị tính trùng.
- Chưa có Quên mật khẩu qua email (app không gửi email) — xem mục
  Quản lý mật khẩu: nhờ Chủ hộ đặt lại giúp.
