# Quản lý tài chính gia đình — v3.9.11 (Cloudflare)

**Trạng thái 17/12/2026: v3.9.11 — nâng cấp bảo mật toàn bộ (anh Đoàn duyệt
00:24 17/12 "nâng cấp toàn bộ luôn", 00:26 "cứ làm cho nó tối ưu hết đi"),
đã deploy live tc.thiennhanland.vn + kiểm live.** Nội dung: (1) mật khẩu mới
tối thiểu 8 ký tự (đăng ký/đổi/Chủ hộ đặt lại/Quản trị đặt tạm, mật khẩu tạm
tự sinh dài hơn: chữ + 8 số), tài khoản cũ mật khẩu ngắn vẫn đăng nhập được
và bị nhắc đổi gọn trong sổ (cờ `users.weak_password`); PBKDF2-SHA256 giữ
100.000 vòng + muối riêng (giới hạn tối đa của Cloudflare Workers WebCrypto).
(2) Khóa tạm giữ 5 sai/15 phút theo email, thêm giới hạn theo IP: đăng nhập
sai 20 lần/15 phút/IP, đăng ký 20 lần/giờ/IP, quên mật khẩu 10 lần/giờ/IP,
dò mã mời sai 10 lần/15 phút/tài khoản; đăng nhập email không tồn tại vẫn
chạy kiểm băm giả + thông báo chung, quên mật khẩu thông báo như nhau.
(3) Cookie phiên Secure (HTTPS)/HttpOnly/SameSite=Lax, máy chủ chỉ lưu BĂM
SHA-256 của token phiên (phiên cũ token thô tự chuyển sang băm khi dùng,
khách không bị đăng xuất), đổi mật khẩu hủy phiên máy khác, chống CSRF kiểm
Origin cho mọi yêu cầu ghi, giới hạn thân yêu cầu 5MB + độ dài trường nhập.
(4) Headers bảo mật cả trang tĩnh (`public/_headers`) lẫn API: HSTS, CSP
chặt (app không GA4/thư viện ngoài), X-Frame-Options DENY + frame-ancestors
'none', nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP same-origin,
bỏ `Access-Control-Allow-Origin: *` mặc định của Pages (API cùng tên miền,
không cần CORS). (5) Rà cô lập dữ liệu: mọi API sổ kiểm thành viên theo
family_id, Quản trị kiểm email máy chủ, truy vấn tham số hóa toàn bộ, giao
diện thoát HTML mọi dữ liệu người dùng nhập (hàm esc). (6) Xác thực 2 bước
TOTP tự chứa (RFC 6238, không tốn phí): mặc định CHƯA bật với mọi tài khoản,
người dùng vào tab Thêm → Bảo mật tài khoản tự cài (khóa bí mật nhập tay/
bấm mở ứng dụng xác thực + 8 mã dự phòng dùng 1 lần chỉ hiện 1 lần, máy chủ
chỉ lưu băm mã dự phòng, khóa bí mật mã hóa AES-GCM bằng biến bí mật
TOTP_ENC_KEY của Pages), nhập đúng mã 6 số đầu tiên mới bật bắt buộc khi
đăng nhập, mã đã dùng không dùng lại được, sai mã 5 lần hủy vé chờ, tắt cần
mật khẩu + mã. Quản trị viên chưa bị tự bật — anh tự bật khi sẵn sàng.
(7) Sao lưu tự động: xuất toàn bộ bảng dữ liệu (trừ phiên/bộ đếm) thành JSON
cắt mảnh lưu trong chính D1 (bảng backups/backup_chunks, không công khai),
giữ 14 bản; tự chạy mỗi ngày khi có đăng nhập/đăng ký mà bản gần nhất quá
24 giờ (tài khoản Cloudflare Free đã hết 5 suất cron: chotai 1 +
spthiennhan 2 + spthiennhan-khach 2 — Worker `qltc-backup` đã deploy sẵn
trong `backup-worker/`, gắn lịch cron cứng 02:00 giờ VN ngay khi có suất
hoặc nâng Workers Paid); Quản trị xem trạng thái/bấm Sao lưu ngay/tải bản
mới nhất trong mục Quản trị; D1 Time Travel (khôi phục theo thời điểm) là
lớp dự phòng sẵn của Cloudflare, khôi phục qua dashboard/wrangler bằng tài
khoản của anh. Đã thử khôi phục bản sao vào DB trống local khớp 35/35 dòng.
(8) Nhật ký đăng nhập/quản trị (bảng audit_log, không ghi mật khẩu/token),
Quản trị xem 30 dòng gần nhất. Schema mới ở migration 0005_security.sql,
app tự áp khi chạy như 0004 (token deploy không có quyền D1/KV/R2).
Kiểm thử: local 51/51 + băm token/weak password/khôi phục 35/35; live
16/16 (headers curl đủ, /api/auth/me 401 JSON, sai 5 lần khóa tạm 429,
cô lập 2 tài khoản thử 403, 2FA trọn luồng bật/đăng nhập/tắt). Tài khoản
thử live kiem-thu-bao-mat-{a,b,c,d}-*@example.com đã khóa bằng mật khẩu
ngẫu nhiên không lưu (A/B/D) hoặc đang khóa tạm + hết dùng thử tự khóa (C),
anh xóa hẳn trong Quản trị khi tiện nếu muốn. Còn thiếu: đăng ký trùng email
vẫn báo rõ đã đăng ký (giữ UX cho khách lớn tuổi, đã có giới hạn IP chống
dò hàng loạt); lịch cron cứng chờ suất cron; chưa kiểm giao diện 2FA bằng
mắt trên điện thoại thật.

**Trạng thái 16/12/2026: v3.9.10** — bỏ dòng cuối thẻ Sao lưu "Quản lý tài chính gia đình v… · Một sản phẩm của Xuân Đoàn AI · Zalo 0909 889 678" (anh Đoàn gạch đỏ 23:40), thẻ Sao lưu chỉ còn tiêu đề, 3 nút và đoạn hướng dẫn ngắn; rà chỗ lặp tương tự: bỏ tiền tố thương hiệu lặp ở cuối kết luận cố vấn vay (giữ câu lưu ý số liệu tham khảo), giữ thẻ thương hiệu chính tab Thêm, chân trang giới thiệu và dòng thương hiệu đầu sổ. Cùng bản: mục Quản trị — Duyệt khách có nút "← Quay lại sổ" to rõ ở đầu và cuối mục, bấm về thẳng sổ đang dùng (anh Đoàn báo 23:43 bấm vào quản trị rồi không bấm ra ngoài được); nút Quản trị ở thẻ chào bấm đưa tới mục, bấm lần nữa thu mục lại (nhãn đổi "Đóng quản trị"). Trước đó v3.9.9 — dòng dịch vụ chân trang "Hỗ trợ, tư vấn, đào tạo AI cho doanh nghiệp — tối ưu công việc thực tế" đổi sang cỡ 15px, nghiêng nhẹ, màu xanh lá đậm thương hiệu #166534 (anh Đoàn dặn 23:36 sửa dòng sau sang cỡ chữ khác, màu khác), dòng một giữ tiêu đề 19px đen đậm; áp đồng bộ chân trang giới thiệu + thẻ thương hiệu tab Thêm. Trước đó v3.9.8 — rà toàn bộ bản điện thoại 390px + 360px (anh Đoàn dặn 23:21 "giờ thì rà lại cho bản trên điện thoại"), bấm thử thật 45/47 mục đạt trước sửa: trang giới thiệu/đăng ký/đăng nhập/quên mật khẩu, 4 tab Sổ/Tổng kết/Cố vấn/Thêm, form ghi (dấu chấm/gõ tắt/lịch âm/thêm danh mục), lọc/tìm/sửa, ngân sách/khoản cố định, cố vấn ra kết luận, mã mời sao chép, hộp mua, sao lưu, màn hết hạn khóa, quản trị — không tràn ngang 390/360, 0 lỗi trang. Lỗi tìm thấy và sửa: (1) thanh tự mời cài trước đây chỉ là thẻ trong màn chọn gia đình, vào thẳng sổ/trang giới thiệu không thấy — nay thanh cố định dưới đáy hiện sau ~2,5 giây ở mọi màn (trừ màn khóa), nằm trên thanh nút đáy/thanh điều hướng, nút Cài ngay/Để sau (nhớ 7 ngày), đã cài ẩn hẳn, đệm đáy trang nâng theo để không che chân trang; (2) vùng bấm nhỏ <40px nâng hết: câu hỏi thường gặp, Quên mật khẩu, nút mắt mật khẩu 44×44, link Zalo đầu trang, nút Sửa/Xóa danh mục/nhãn, nút trong bảng quản trị, nút trong toast, mọi summary mở thêm; (3) chữ nhỏ 12px nâng: ghi chú .small 14px, nhãn tổng quan 13px, ngày âm lịch 12,5px; (4) mật khẩu ngắn bị bong bóng trình duyệt chặn trước khi báo lỗi — bỏ minlength để báo lỗi tiếng Việt trong trang; (5) hộp Đăng ký thành công trong sổ gọn còn 1 nút Đã hiểu; (6) chân trang thương hiệu (trang giới thiệu + tab Thêm) ghi hai dòng "Một sản phẩm của Xuân Đoàn AI / Hỗ trợ, tư vấn, đào tạo AI cho doanh nghiệp — tối ưu công việc thực tế" (anh chốt nội dung dịch vụ 23:29), giữ hai nút Nhắn Zalo/Gọi điện. Trước đó v3.9.7 — gọn phần "App giúp gì cho nhà mình?" trang giới thiệu (anh Đoàn dặn 23:10 "cho gọn lại cho anh đi"): 8 tính năng mỗi thẻ còn 1 hàng biểu tượng trái + tiêu đề đậm + mô tả ngắn, đệm thẻ giảm, chữ rút gọn bỏ lặp ý, biểu tượng đồng bộ một kiểu (khóa SVG thay emoji); chiều cao phần tính năng máy tính 674px → 456px, điện thoại 1.284px → 866px. Chữ thân bài/mô tả/chú thích đổi hẳn sang đen gần đen #111827 (anh dặn 23:10 "cho hẳn chữ đen đi, chứ chữ màu xám nó không nét, không rõ"): biến --muted/--ink và các màu xám lẻ (lịch âm, nút mắt mật khẩu, dòng ngày giao dịch) sửa một chỗ đồng bộ toàn trang giới thiệu + trong app, chỉ giữ màu thương hiệu/số tiền thu chi/cảnh báo. Khối chân trang "Một sản phẩm của Xuân Đoàn AI" bỏ đoạn giới thiệu dài + dòng "Zalo / điện thoại" trùng (anh gạch đỏ 23:11), còn tiêu đề + hai nút Nhắn Zalo 0909 889 678/Gọi điện, gọn đồng bộ cả thẻ thương hiệu tab Thêm trong app. Bỏ chữ "không cần thẻ" ở nhãn vàng đầu trang và đoạn giá (anh gạch đỏ 23:12), nhãn còn "Dùng thử miễn phí 7 ngày — đủ mọi tính năng Pro như bản trả phí". Trước đó v3.9.6 — sửa hình minh họa trang giới thiệu bị cắt cụt đáy khung (anh Đoàn chụp máy tính 23:05, khoanh đỏ hàng nút kỳ xem bị cắt mất nút "Tùy chọn", khung cố vấn cắt ngang tiêu đề "Thử sức chịu đựng"): nguyên nhân là chính file ảnh chụp minh họa v3.9.0 đã cắt giữa nội dung, không phải khung chứa. Nay cắt lại đúng ranh giới thẻ trọn vẹn (tổng quan hôm nay & tháng này trọn thẻ; hộp kết luận cố vấn trọn hộp), hai hình cùng khổ 720×860 chú thích thẳng hàng, đổi tên file `-v396` tránh cache cũ, kiểm 1280px + 390px không tràn ngang. Trước đó v3.9.5 — mọi ô nhập số tiền tự hiện dấu chấm hàng nghìn ngay khi gõ (anh Đoàn dặn 21:15 kèm ảnh Cố vấn hiện 2000000/15000000 không dấu chấm khó đọc): áp dụng cho ghi thu/chi, cố vấn vay (số tiền vay, thu nhập, chi thiết yếu, nợ khác, dự phòng), ngân sách, khoản cố định, mục tiêu tiết kiệm, số dư đầu kỳ; gõ 2000000 hiện 2.000.000, con trỏ giữ đúng vị trí khi dấu chấm chèn/xóa, dán số có dấu chấm/phẩy đều đúng, giá trị tính/lưu vẫn là số thật; form ghi thu/chi giữ gõ tắt 500k/1tr5 (có chữ để nguyên, dòng số đầy đủ dưới ô vẫn hiện); lãi suất/thời hạn không chấm. Bổ sung 21:17 lịch chọn ngày trong app có cả lịch âm (thay lịch mặc định điện thoại): lịch tháng dương, mỗi ô ghi ngày âm nhỏ phía dưới, mùng 1 âm ghi rõ tháng (1/11 ÂL, chữ đỏ), qua lại tháng, nút Hôm nay/Đóng, ngày chọn nổi xanh, hôm nay viền vàng, bấm ngoài đóng; ô Ngày hiện cả dương lẫn âm (16/12/2026 · 8/11 ÂL); thuật toán âm lịch Việt Nam Hồ Ngọc Đức múi giờ +7, đối chiếu Tết 2023–2026 và Trung thu 2025/2026 khớp; kỳ tùy chọn Từ/Đến ngày dùng chung lịch này. Kiểm local 390px 33/33. Trước đó v3.9.4 cùng ngày — bỏ nút "Ghi lại" (anh Đoàn gạch chéo trong ảnh 21:04, hỏi phần đó có ý nghĩa gì rồi chốt "Không cần thiết thì xóa đi"): xóa hẳn nút nhân bản giao dịch khỏi thẻ/bảng giao dịch và gỡ code xử lý data-dup, mỗi giao dịch chỉ còn Sửa và Xóa; thẻ giao dịch gọn lại (nút Sửa/Xóa min 82×40px dồn phải, thẻ padding/margin nhỏ hơn, dòng ngày/thành viên chữ đậm dễ đọc). Phần lọc sổ giao dịch thu gọn: mặc định chỉ còn ô Tìm + nút "Lọc" một hàng, bấm mới mở panel 2 cột (Loại/Danh mục/Thành viên/Sắp xếp) kèm Bỏ lọc/Xong, đang lọc khác mặc định thì nút hiện "Lọc (n)" nền vàng; mở sổ thấy giao dịch ngay. Rà nút thừa: dòng kỳ xem trùng tab đang chọn chỉ hiện khi kỳ tùy chọn chưa đủ ngày, nhắc sao lưu chỉ hiện khi chưa sao lưu/≥7 ngày (trước đây hiện cả khi vừa sao lưu), nút "Xóa tất cả giao dịch" giấu vào mục mở thêm "Xóa sổ (chỉ khi thật cần)" kèm nhắc sao lưu trước. Giữ nguyên ghi thu/chi, ngày, danh mục tự thêm, tổng kết, cố vấn, mời người nhà, sao lưu, quản trị.

**Trước đó v3.9.3 cùng ngày** — sửa máy trạng thái form ghi/sửa giao dịch (anh Đoàn gửi ảnh 20:53: dòng "Đã lưu khoản thu 500.000 ₫ — Lương" nằm dưới form "Sửa giao dịch" danh mục Chi khác, dễ hiểu nhầm/ghi trùng; dặn 20:54 đưa ô ngày ra ngoài): nguyên nhân là form không dọn trạng thái khi chuyển việc — dòng báo cũ không xóa khi bấm Sửa/đổi loại, bấm Ghi thu/Ghi chi khi đang sửa vẫn giữ editingTxId (bấm Lưu là sửa đè khoản cũ), đóng/hủy không dọn form. Nay chỉ 2 trạng thái rõ: ghi mới (tiêu đề "Ghi khoản thu/chi", nút "Lưu khoản thu/chi" + Xong) và sửa (chỉ khi bấm Sửa ở 1 giao dịch, tiêu đề "Sửa khoản thu/chi — [danh mục] [số tiền] ngày dd/mm/yyyy", nút "Lưu thay đổi" + "Hủy sửa", không nút Xong); lưu xong/hủy sửa đều về ghi mới sạch (số tiền trống, đúng loại + danh mục vừa ghi, giữ ngày đã chọn, dòng báo ghi rõ ngày), bấm Ghi thu/Ghi chi khi đang sửa là thoát sửa ghi khoản mới, đổi loại đổi danh mục theo đúng loại và xóa dòng báo cũ. Ô Ngày đưa ra ngoài form (hiện dd/mm/yyyy + hôm nay/hôm qua, mặc định hôm nay, bấm mở lịch điện thoại, nút nhanh Hôm nay/Hôm qua 1 chạm cho ghi bù; "Thêm chi tiết" chỉ còn thành viên + ghi chú). Bỏ nút tròn "+" nổi thừa (đã có Ghi thu/Ghi chi + thanh điều hướng đáy) không còn che nội dung. Nút chính form 1 dòng ở 390px. Bổ sung theo ảnh vẽ đỏ 20:55: bỏ hàng nút số tiền nhanh 50k–1tr, ô Ngày nằm ngay dưới ô số tiền trên danh mục, nhãn rút gọn còn "Số tiền"/"Danh mục" (form chỉ còn Số tiền → Ngày → Danh mục → Thêm chi tiết → Lưu/Xong). Lỗi dữ liệu trong ảnh (báo đã lưu thu 500.000 ₫ Lương nhưng tổng quan hiện Hôm nay chi 500.000 ₫, tháng còn −500.000 ₫): khoản thu đã bị luồng sửa cũ đổi thành chi Chi khác rồi API PUT nhận luôn type mới ghi đè; tổng quan tính đúng theo dữ liệu đã bị đổi, không sai công thức. Khóa tận gốc 2 lớp: giao diện sửa khóa loại theo khoản gốc + bấm Ghi thu/Ghi chi khi đang sửa là ghi mới, máy chủ từ chối PUT đổi type (400, hướng dẫn xóa ghi lại đúng loại) để bản cũ trong bộ nhớ đệm cũng không làm sai sổ được. Khoản test đã sai trong sổ anh: xóa khoản chi 500.000 ₫ Chi khác đó rồi ghi lại Ghi thu 500k Lương. Bổ sung 20:58: cuối hàng chip danh mục trong form có nút "+ Thêm danh mục" — bấm hiện ô nhập đúng loại đang ghi, thêm xong chip mới hiện và được chọn luôn, lưu theo sổ (custom_categories theo family_id, thành viên cùng sổ thấy chung), chặn trùng không phân biệt hoa thường + tên rỗng/quá 40 ký tự báo tại chỗ; đồng bộ hai chiều với mục Thêm danh mục ở Cài đặt, ở đó sửa tên được (đổi tên đồng bộ giao dịch/ngân sách/khoản cố định) và xóa được (giao dịch cũ giữ nguyên tên, chỉ mất chip chọn mới; danh mục mặc định không sửa/xóa).

**Trước đó v3.9.2 cùng ngày** — gọn nhất, khoa học nhất, nhập liệu đơn giản (anh Đoàn chốt 20:30, khoanh đỏ đầu sổ 20:28, mã mời copy dễ 20:31, rà kỹ từng màn hình 20:33): thanh điều hướng cố định dưới đáy trong sổ 4 mục Sổ · Tổng kết · Cố vấn · Thêm (nền xanh đậm, chữ to, mục đang chọn nền vàng), bấm mục nào hiện đúng phần đó thay cho trang cuộn dài 8.620px; tab Sổ chỉ còn trạng thái gói 1 dòng, Ghi thu/Ghi chi to, tổng quan hôm nay/tháng này 1 thẻ 3 cột, kỳ xem + sổ giao dịch (màn Sổ còn 1.650px, đầu trang 240px → 83px); form ghi thu/chi mở khi bấm nút, số tiền là ô đầu tiên tự focus, gõ tắt 500k/1tr/1tr5/2.5tr/500.000/1ty hiểu đúng và hiện số đầy đủ ngay dưới ô, danh mục nút bấm 1 chạm (hay dùng lên trước, có sẵn mặc định), ngày/thành viên/ghi chú giấu trong "Thêm chi tiết (không bắt buộc)", lưu xong báo rõ và ở lại ghi tiếp; tab Tổng kết gom tổng kết → cảnh báo → biểu đồ 6 tháng → cơ cấu chi → so sánh → ngân sách → khoản cố định; tab Cố vấn vào thẳng cố vấn vay (3 ô phụ giấu vào mục mở thêm); tab Thêm gom tài khoản/gói, nâng cấp, cài app, đổi sổ, quản trị (admin), đăng xuất, cài đặt gia đình, sao lưu, thương hiệu. Đầu trang bỏ hẳn dòng "Bản dùng chung — v… · Dữ liệu lưu trên web · Đăng nhập để dùng", bỏ mã mời/vai trò/Đổi sổ/Đăng xuất khỏi đầu sổ (tên sổ chỉ hiện 1 lần), hộp mua gói chỉ hiện khi sắp hết hạn (≤2 ngày)/hết hạn, thẻ bổ sung số điện thoại gọn 1-2 dòng. Mã mời trong mục Mời người nhà (đưa lên đầu thẻ Cài đặt) chữ 34px rõ từng ký tự, bấm vào chính mã là sao chép, nút to "Sao chép mã mời" + "Chia sẻ qua Zalo" (lời mời soạn sẵn tên sổ + mã + link + hướng dẫn nhập mã), sao chép xong báo "Đã sao chép mã …". Rà từng màn hình: sao lưu bỏ thuật ngữ JSON/CSV khỏi nút (Tải file sao lưu / Xuất Excel / Nhập file sao lưu), nút Nhân bản đổi "Ghi lại", đổi mật khẩu giấu vào mục mở thêm, lỗi nhập liệu báo tại chỗ giữ nguyên dữ liệu, mọi mã/lời nhắn cần chép đều 1 chạm + báo đã sao chép. Kiểm local 390px: 34/34 mục chính + rà soát bấm từng nút 31/31 (2 lỗi console còn lại là 400/404 cố ý khi thử sai mật khẩu/sai mã mời) + màn khóa hết hạn, 0 lỗi trang. Trước đó v3.9.1 cùng ngày — bỏ nhật ký phiên bản khỏi giao diện khách (anh Đoàn hỏi 20:23 "sao ở phần cuối hiện lên cái này làm gì": đoạn "Phiên bản v3.8.8… Trước đó…" ở thẻ Sao lưu là ghi chú nội bộ, nay chỉ còn 1 dòng ngắn "Quản lý tài chính gia đình v3.9.1 · Một sản phẩm của Xuân Đoàn AI · Zalo 0909 889 678"; nhật ký giữ trong README này); nút Nhập JSON sửa thành nút đồng đều với Sao lưu JSON/Xuất CSV (trước đây label.secondary không có nền nên trông như chữ trơ); lời hướng dẫn sao lưu và vài câu nhắc trong sổ đổi xưng "Anh" thành "Bạn" cho trung tính; thêm nút "Cố vấn vay vốn" to rõ ngay đầu sổ dưới hàng Ghi thu/Ghi chi (anh Đoàn hỏi phần cố vấn ở đâu vì mục nằm sâu trong sổ), bấm là cuộn thẳng tới mục cố vấn và đưa con trỏ vào ô số tiền muốn vay. Bài học: ghi chú nội bộ/nhật ký phiên bản không hiện cho khách. Trước đó v3.9.0 cùng ngày — trang chủ chưa đăng nhập là trang giới thiệu bán hàng khoa học trước đăng nhập (anh chốt 19:48–19:50 16/12): hero app là gì + nút Dùng thử miễn phí 7 ngày/Đăng nhập, hình thật trong app chụp bằng dữ liệu mẫu local (`public/minh-hoa-so-20261216.jpg`, `public/minh-hoa-co-van-vay-20261216.jpg`, ghi rõ dữ liệu mẫu), tính năng gồm cố vấn vay vốn, cách dùng 3 bước, giá 3 gói giữ nguyên (giá đề xuất chưa chốt), cách mua 3 bước qua Zalo, hỏi đáp 5 câu, form đăng nhập/đăng ký giữ nguyên id/logic đặt sau phần giới thiệu, thanh nút Dùng thử/Đăng nhập cố định dưới đáy điện thoại (ẩn khi đã đăng nhập). Trước đó v3.8.9 cùng ngày — đăng ký xong vào thẳng sổ cá nhân "Sổ của <tên>" dùng ngay, không bắt tạo gia đình (tài khoản cũ chưa có sổ đăng nhập lại cũng tự có sổ; mời người nhà thêm sau bằng mã mời tối đa 4 người, đổi tên sổ được, màn chọn/tạo thêm sổ vẫn còn); nút Ghi thu/Ghi chi to ngay đầu sổ; dòng email + số điện thoại + gói hiện trong sổ; "Một sản phẩm của Xuân Đoàn AI" + Zalo/gọi 0909 889 678 luôn hiện ở đầu trang, màn giới thiệu và cuối sổ; cố vấn tài chính vay vốn: tính trả nợ 2 cách, kết luận An toàn/Cân nhắc kỹ/Không an toàn theo thu nhập + chi tiêu trong sổ, vay tối đa an toàn (tổng trả nợ ≤40% thu nhập), gợi ý giảm vay/kéo dài hạn/cắt chi, thử sức chịu đựng thu nhập −20%/lãi +2 điểm %, nhắn Zalo tư vấn kèm số liệu. Trước đó v3.8.8 cùng ngày — đăng ký bắt buộc kèm số điện thoại Việt Nam (10 số bắt đầu 0, chấp nhận +84 rồi chuẩn hóa; kiểm tra cả form lẫn máy chủ; cột `users.phone` qua migration `0004_phone.sql` (token deploy không có quyền D1 + máy anh có lúc tắt nên app tự áp migration qua binding D1 khi chạy và ghi sổ `d1_migrations`, đã chứng minh local trên DB chưa có cột; chạy `wrangler d1 migrations apply --remote` sau đó sẽ bỏ qua), tài khoản cũ để trống và được nhắc bổ sung khi đăng nhập, không khóa); Quản trị hiện số điện thoại khách + tìm theo số; lời nhắn Zalo soạn sẵn khi mua gói kèm email + số điện thoại; quên mật khẩu nhập email + số điện thoại đã đăng ký rồi nhắn Zalo, anh gọi lại đúng số đã đăng ký xác minh và cấp mật khẩu tạm tự sinh trong Quản trị (hiện kèm nút sao chép, khách đăng nhập xong tự đổi mật khẩu; không tự đặt lại chỉ vì biết số, thông báo chung không lộ tài khoản tồn tại). Trước đó v3.8.7 cùng ngày — tài khoản quản trị (ADMIN_EMAIL) luôn Trọn đời/Pro đầy đủ bất kể plan trong DB, không hiện nút/hộp mua Pro; mục Quản trị đưa lên ngay dưới thẻ chào gia đình + nút "Quản trị" cạnh lời chào (chỉ admin thấy); hiện email + gói đang đăng nhập dưới lời chào. Trước đó v3.8.6 cùng ngày — nút cài ra màn hình điện thoại chuẩn A Đại: mọi nút cài bấm là hộp cài gốc (Android), cài xong mọi nút tự mất, mở trong Zalo/Facebook hướng dẫn mở Chrome/Safari trước kèm nút chép link. Trước đó v3.8.5 cùng ngày — dùng thử **7 ngày** (thay 30 ngày), đủ mọi tính năng Pro như bản trả phí; tài khoản đăng ký trước giữ nguyên hạn cũ. Bổ sung: hướng dẫn mua 3 bước rõ trong hộp trả tiền (nhắn Zalo → chuyển khoản theo hướng dẫn → báo email đăng ký, anh duyệt kích hoạt), Quản trị đặt lại mật khẩu cho khách quên (xóa phiên cũ), gia hạn Pro sớm cộng tiếp từ hạn cũ không mất ngày còn lại. Trước đó v3.8.4 (08/12/2026) — ảnh xem trước OG dựng lại với tên miền mới tc.thiennhanland.vn (trước đây og.png vẫn ghi qltcgd.pages.dev). Trước đó v3.8.3 — hình minh họa iPhone trong hướng dẫn cài đặt đổi sang tc.thiennhanland.vn (trước đây ghi qltcgd.pages.dev). Trước đó v3.8.2 — thẻ xem trước OG chuyển sang tên miền riêng tc.thiennhanland.vn (og:url + og:image + twitter:image; tên miền riêng đã live sáng 08/12). Trước đó v3.8.1 — hình xem trước OG (og.png 1200×630 + đủ thẻ og/twitter; luật mới: mọi web/app phải luôn có hình xem trước). Trước đó v3.8 — gói theo gia đình: 1 người mua, cả nhà (tối đa 4 người, tính cả Chủ hộ) cùng dùng Pro — Chủ hộ Pro thì cả nhà qua, Chủ hộ hết hạn thì mỗi người tự theo gói riêng của mình; giới hạn 4 người/gia đình (chặn ở cả duyệt đơn xin vào và tham gia bằng mã mời), hiện số thành viên x/4. Giữ nguyên luật khóa hẳn v3.6, giá đề xuất, làm tay hoàn toàn.

**Trạng thái 07/12/2026: v3.3 đã xây xong, đang kiểm thử local (logo ₫ mới
to đậm + trang chủ giới thiệu ở màn hình đăng nhập + dùng thử Pro miễn phí
30 ngày thật). CHƯA deploy lên live (qltcgd.pages.dev vẫn chạy v3.2),
CHƯA đẩy GitHub, CHƯA sửa bản trên máy anh (vẫn là v3.2).** Deploy chỉ sau
khi anh Đoàn duyệt. Thứ tự khi duyệt: cập nhật bản trên máy anh trước →
đẩy GitHub → deploy web.

## Cấu trúc

```
qltc-v3/
├── wrangler.toml                  # Pages project "qltcgd", binding D1 tên DB
├── migrations/0001_init.sql       # Schema v3 (11 bảng, xem dưới)
├── migrations/0002_password_lockout.sql  # Bảng login_attempts (chống dò mật khẩu)
├── migrations/0003_trial.sql     # v3.3: cột plan/pro_until/trial_used ở users + cấp dùng thử Pro 30 ngày cho tài khoản đã có
├── functions/
│   ├── _lib.js                    # Thư viện dùng chung (không thành route) — v3.3 thêm luật gói (getPlanStatus/requirePro)
│   └── api/[[path]].js           # Handler duy nhất, tự routing trong code
├── public/
│   ├── index.html                 # Frontend v3.3 (trang chủ giới thiệu + màn hình đăng nhập/gia đình/sổ)
│   ├── logo.svg                   # Logo vector gốc: ký tự "₫" to đậm kiểu "$" (Noto Sans Black 900) trên nền xanh lá gradient
│   ├── logo.png                   # Logo PNG nền trong suốt (header dùng bản này, 64px máy tính / 56px điện thoại)
│   ├── icon-192.png / icon-512.png / icon-512-maskable.png  # Icon PWA theo logo mới
│   ├── apple-touch-icon.png       # Icon 180px cho iPhone/iPad
│   ├── manifest.webmanifest       # PWA: name "Quản lý tài chính gia đình", theme #14532d
│   └── sw.js                      # Service worker, cache "qltc-v3.3" (đổi tên cache khi đổi file)
└── README.md
```

## Bảng D1 (migrations/0001_init.sql)

users, sessions, families, family_members, join_requests, transactions,
budgets, recurring_items, custom_categories, member_labels, login_attempts.
Mọi bảng dữ liệu đều gắn `family_id` — các gia đình tách nhau hoàn toàn. ID dùng
`crypto.randomUUID()`, thời gian lưu ISO text, số tiền là số nguyên VND.

## Gói dùng thử Pro miễn phí 7 ngày (mới ở v3.3 là 30 ngày, khóa hẳn ở v3.6, đổi 7 ngày ở v3.8.5)

- **3 gói (thứ tự trái → phải):** Dùng thử miễn phí 7 ngày (0đ, đủ mọi tính năng Pro như bản trả phí) — Trọn đời 499.000đ (**Khuyên dùng**, ở giữa) — Pro 99.000đ/năm.
  Giá là **giá đề xuất, chưa phải giá chốt** (ghi rõ cả trên trang chủ).
  **Không còn gói Miễn phí dùng mãi.** Ô đầu tiên chỉ là đăng ký miễn phí
  dùng thử 7 ngày, hết hạn mà không mua thì khóa hẳn.
- **Dùng thử:** tài khoản đăng ký mới được Pro miễn phí 7 ngày ngay lúc
  đăng ký (`plan='pro'`, `pro_until` = ngày đăng ký + 7 ngày,
  `trial_used=1`). Tài khoản đã có trước v3.3 được cấp dùng thử 30 ngày
  tính từ ngày chạy migration 0003 (`UPDATE users SET plan='pro',
  pro_until = date('now', '+30 days'), trial_used = 1`).
- **Luật phân hạng** (`getPlanStatus` trong `functions/_lib.js`; các
  endpoint theo gia đình dùng gói hiệu lực của gia đình đó
  `getEffectivePlanStatus`, xem mục gói theo gia đình bên dưới):
  - `lifetime` → luôn Pro. `pro` và `pro_until` chưa qua → Pro.
  - Hết hạn → tự hạ về `free` ngay khi hệ thống phát hiện (cập nhật lại
    `plan` trong DB, không cần cron chạy định kỳ) **và khóa hẳn**
    (`locked=true`): không vào được sổ, không ghi, không xem được dữ
    liệu; chỉ thấy màn hình khóa với nút "Nhắn Zalo báo chuyển khoản".
    Dữ liệu cũ giữ nguyên trong D1, duyệt Pro/Trọn đời xong là dùng lại
    được ngay, không mất gì.
- **Gói theo gia đình (mới ở v3.8, anh chốt 07/12): 1 người mua, cả nhà
  cùng dùng Pro — tối đa 4 người/gia đình (tính cả Chủ hộ).** Gói hiệu
  lực của 1 gia đình = gói của Chủ hộ (`getFamilyPlanStatus` /
  `getEffectivePlanStatus` trong `functions/_lib.js`): Chủ hộ Pro còn
  hạn hoặc Trọn đời thì mọi thành viên trong gia đình đó đều dùng Pro
  (kể cả người có gói riêng đã hết hạn); Chủ hộ hết hạn thì mỗi người
  tự theo gói riêng của mình. `/api/auth/me` trả `locked=false` nếu user
  thuộc bất kỳ gia đình nào mà Chủ hộ đang Pro (`getUserEffectiveStatus`).
  Tài khoản chưa vào gia đình nào giữ luật cũ theo gói riêng. Tài khoản
  admin không bao giờ bị khóa. Anh vẫn duyệt theo từng email như cũ
  (duyệt email Chủ hộ là cả nhà được dùng).
- **Giới hạn 4 người (mới ở v3.8):** `MAX_FAMILY_MEMBERS = 4` trong
  `functions/_lib.js`. Gia đình đã đủ 4 thành viên đã duyệt thì chặn
  thêm người mới ở cả 2 đường: gửi đơn xin vào bằng mã mời
  (`joinFamily`) và Chủ hộ duyệt đơn (`reviewRequest`) — đều trả lỗi
  "Gia đình đã đủ 4 người (tối đa 4 người, tính cả Chủ hộ)." Thành viên
  cũ đã ở trong (nếu gia đình nào vượt 4 vì dữ liệu cũ) thì giữ nguyên,
  chỉ chặn thêm mới. Giao diện hiện số thành viên "x/4" ở danh sách gia
  đình và mục quản lý thành viên trong Cài đặt.
  - **Cổng khóa:** mọi API `/api/families/*` đều kiểm `locked` sau khi
    đăng nhập — tài khoản khóa gọi API dữ liệu nào cũng nhận **403** kèm
    thông báo tiếng Việt (đã hết thời gian dùng thử, nhắn Zalo 0909 889 678
    để báo chuyển khoản). Đăng nhập vẫn thành công (200) để hiện màn
    hình khóa. `/api/auth/me` trả thêm `locked` trong `plan`.
    Quản trị viên (`ADMIN_EMAIL`) không bao giờ bị khóa.
  - **Chỉ Pro mới dùng:** ngân sách (budgets), khoản cố định
    (recurring), mục tiêu tiết kiệm (đổi `savings_goal` trong settings).
    Tài khoản không Pro gọi endpoint Pro → **403** kèm thông báo tiếng
    Việt rõ ràng + gợi ý nhắn Zalo 0909 889 678 để nâng cấp.
  - Mục tiêu tiết kiệm: chỉ chặn khi **đổi** giá trị — gửi
    lại đúng giá trị cũ thì vẫn cho qua, để vẫn lưu được tên gia đình /
    số dư đầu kỳ trong cùng 1 lần bấm Lưu. Xem tiến độ mục tiêu (chỉ đọc)
    thì ai cũng xem được.
  - File nhập JSON có kèm ngân sách mà tài khoản không Pro nhập → chặn
    cả file (403) và báo rõ; nhập file chỉ có giao dịch thì được.
- **Giao diện:** đầu màn hình sổ hiện dải trạng thái gói — đang dùng thử
  thì "Còn X ngày dùng thử Pro (đến DD/MM/YYYY)"; sắp hết hạn thì báo
  còn X ngày; tài khoản khóa thì không hiện dải nữa mà hiện **màn hình
  khóa** toàn màn hình ("Tài khoản đã hết hạn dùng thử", ghi rõ dữ liệu
  vẫn còn nguyên, nút "Nhắn Zalo báo chuyển khoản" + nút "Tôi đã chuyển
  khoản — kiểm tra lại" để vừa được duyệt thì bấm là vào sổ ngay, không
  cần đăng nhập lại).
  `/api/auth/me` trả thêm `plan` = `{ plan, pro_until, trial_used,
  trial_days_left, is_pro, locked }` để giao diện hiển thị.
- **Kích hoạt Pro sau khi khách trả tiền (mới ở v3.4 — mục Quản trị,
  không cần chạy SQL nữa):** xem mục "Quản trị — Duyệt khách (mới ở
  v3.4)" bên dưới. Cách cũ bằng SQL vẫn dùng được nếu cần (ghi ở đó).

## Quản trị — Duyệt khách (mới ở v3.4)

Để anh Đoàn tự duyệt khách đã trả tiền chỉ bằng 1 chạm trong app, không
cần Lập, không cần chạy SQL. Không có cổng thanh toán tự động (anh đã
chốt không làm): khách chuyển khoản rồi nhắn Zalo, anh mở app duyệt.

- **Bật quyền admin:** tài khoản admin duy nhất là
  `doan.bxd@gmail.com` — đã ghi sẵn trong `wrangler.toml`:
  `[vars] ADMIN_EMAIL = "doan.bxd@gmail.com"`. Chỉ cần deploy lại 1 lần
  là tài khoản này thấy mục Quản trị; so sánh không phân biệt hoa
  thường. Không dùng email nào khác làm admin.
- **Luồng duyệt:** đăng nhập bằng tài khoản admin → màn hình chọn gia
  đình hiện thêm mục **Quản trị — Duyệt khách** → tìm theo email/tên →
  bấm **Duyệt Pro 1 năm** (Pro tới đúng ngày này năm sau,
  `pro_until` = hôm nay + 365 ngày) hoặc **Duyệt Trọn đời**
  (`plan='lifetime'`, không hết hạn). Muốn thu hồi thì bấm **Khóa lại**
  (tài khoản về `plan='free'` → khóa hẳn ngay theo luật v3.6).
  Mỗi lần bấm đều hỏi xác nhận trước, xong hiện thông báo gói mới.
- **API (tiền tố `/api/admin/`, chỉ admin — tài khoản thường gọi nhận
  403 tiếng Việt, chưa đăng nhập nhận 401):**
  - `GET /api/admin/users?q=...` — danh sách tài khoản: email, tên,
    plan hiệu lực, pro_until, trial_used, ngày tạo, tên gia đình
    (gia đình mà người đó làm Chủ hộ). Tìm theo email/tên/gia đình.
  - `POST /api/admin/activate` — body `{email, package}` với
    `package = "pro_1y"` hoặc `"lifetime"`. Trả trạng thái mới.
  - `POST /api/admin/revoke` — body `{email}`: **Khóa lại**
    (`plan='free'`, `pro_until=NULL` → khóa hẳn theo luật v3.6).
  - `GET /api/auth/me` trả thêm `is_admin` (chỉ là cờ hiển thị —
    mọi API admin vẫn kiểm tra lại phía server, không lộ ADMIN_EMAIL
    cho client).
- **An toàn:** không đổi schema D1 (không cần migration mới), không đổi
  luật dùng thử 7 ngày (v3.8.5; tài khoản cũ giữ hạn đã cấp). Trạng thái trong danh sách (mới ở v3.5, sửa ở
  v3.6): "Dùng thử còn X ngày" / "Pro còn X ngày" / "Trọn đời" /
  "Đã khóa" / "Quản trị" (tài khoản admin không bao giờ bị khóa).
- **Cách cũ bằng SQL (chỉ dùng khi cần):** chạy trên D1 Console
  (Cloudflare Dashboard → D1 → qltc-db → Console):

  ```sql
  -- Pro 1 năm (hết hạn ngày YYYY-MM-DD):
  UPDATE users SET plan = 'pro', pro_until = 'YYYY-MM-DD' WHERE email = 'email-khach@vidu.com';
  -- Trọn đời:
  UPDATE users SET plan = 'lifetime', pro_until = NULL WHERE email = 'email-khach@vidu.com';
  ```

  Kiểm tra: `SELECT email, plan, pro_until FROM users;`

## Trang chủ giới thiệu (mới ở v3.3)

Trang đăng nhập (`public/index.html`, màn hình khi CHƯA đăng nhập) có
thêm phần giới thiệu ngay đầu trang: hero (logo mới 96px + tên app + câu
chốt "Cả nhà chung 1 sổ, ai tiêu gì cũng rõ" + huy hiệu "Miễn phí tháng
đầu tiên" + 2 nút "Đăng ký dùng thử miễn phí" / "Đăng nhập"), 6 tính năng
rút gọn viết theo ý nghĩa, 3 gói giá (Trọn đời ở giữa, gắn nhãn "Khuyên dùng"), phần
liên hệ (Xuân Đoàn AI — 0909 889 678 + nút Nhắn Zalo, không chèn ảnh QR
để giữ trang gọn). Nút "Đăng ký dùng thử" cuộn tới form và chuyển sang
tab Đăng ký; nút "Đăng nhập" cuộn tới form và chuyển sang tab Đăng nhập.
Sau khi đăng nhập thì vào app bình thường, không thấy phần giới thiệu này
nữa. **Chỉ làm phần hiển thị + chữ quảng cáo — KHÔNG làm tính năng khóa
tài khoản sau 30 ngày, KHÔNG làm thanh toán, KHÔNG làm gói Pro thật
trong code** (luật phân hạng Free/Pro ở trên chỉ khóa 3 tính năng Pro;
mọi tính năng khác vẫn mở đủ cho mọi tài khoản).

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
- **Nút mắt hiện/ẩn mật khẩu (mới ở v3.6):** ô mật khẩu ở form đăng nhập,
  đăng ký và đổi mật khẩu đều có nút con mắt (SVG) nằm trong ô, bấm để
  xem lại mật khẩu vừa gõ, bấm lại để ẩn. Nút không che chữ (ô nhập chừa
  đệm phải 46px). Ô nhập mật khẩu khi Chủ hộ đặt lại cho thành viên chưa
  có nút này.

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

## PWA — cài ra màn hình điện thoại (mới ở v3.2)

- `manifest.webmanifest`: name "Quản lý tài chính gia đình",
  short_name "QLTC Gia đình", start_url "/", scope "/", display
  "standalone", theme/background `#14532d` (đúng mã xanh lá header),
  icons 192 + 512 + maskable 512 + apple-touch-icon 180.
- `sw.js` (cache `qltc-v3.3`): cache-first cho vỏ app (`/`, index,
  manifest, icon, logo — kể cả `/logo.svg` và `/logo.png`); network-only
  cho `/api/*` — **không cache API, không cache phản hồi lỗi**;
  skipWaiting + clients.claim.
  Đổi tên cache (số phiên bản) mỗi khi đổi file vỏ app.
- `index.html` có `<link rel="manifest">`, meta theme-color,
  apple-mobile-web-app-capable, apple-touch-icon, favicon `/logo.svg`;
  đăng ký SW chỉ khi trình duyệt hỗ trợ.
- **PWA chỉ lưu vỏ app offline — dữ liệu vẫn trên web qua API.**
  Tắt mạng thì màn hình đăng nhập vẫn mở được từ cache, nhưng phải có
  mạng mới đăng nhập và thấy sổ (đã kiểm chứng bằng test offline).

**Cài ra màn hình điện thoại (mới ở v3.7 — có nút/hộp trong app, không
phải tự mò):**
- **Sau khi đăng nhập:** dải nhắc "Đưa app ra màn hình điện thoại" ở đầu
  màn hình chọn gia đình (icon app + nút **Cài đặt app** + nút **Để sau**)
  và nút **Cài app** ở hàng nút trên cùng màn hình chọn gia đình.
- **Chưa đăng nhập:** nút "Đưa app ra màn hình điện thoại" ở trang chủ,
  dưới 2 nút Đăng ký/Đăng nhập.
- **Android (Chrome):** bấm nút thì hiện **hộp cài đặt gốc** của trình
  duyệt (`beforeinstallprompt` đã bắt và lưu lại; bấm "Cài đặt" là xong).
  Bấm "Để sau" hoặc từ chối hộp cài thì ghi nhận, **7 ngày sau** mới nhắc
  lại. Cài xong thì không nhắc nữa (`appinstalled`).
- **iPhone (Safari):** iPhone không có hộp cài gốc — bấm nút thì mở hộp
  hướng dẫn **3 bước bằng hình** (khung điện thoại vẽ bằng SVG, nút Chia
  sẻ khoanh xanh): Chia sẻ → "Thêm vào Màn hình chính" → "Thêm".
  Phải mở bằng Safari mới làm được.
- **Đã cài (standalone) thì ẩn hẳn** dải nhắc + mọi nút cài đặt.
- Cách làm tay (khi trình duyệt không hiện hộp cài):
- Android (Chrome): mở web → menu ⋮ → **Thêm vào màn hình chính**
  (hoặc **Cài đặt ứng dụng**).
- iPhone (Safari): mở web → nút **Chia sẻ** → **Thêm vào Màn hình
  chính**. (iPhone không dùng Chrome để cài — phải dùng Safari.)

## Logo (mới ở v3.3 — làm lại theo yêu cầu anh Đoàn: logo cũ ví tiền nhỏ quá, nhìn không ra)

Ký tự **"₫" (đồng Việt Nam) thật to và đậm, kiểu như logo "$"** — Noto
Sans Black 900, trắng nổi trên nền xanh lá gradient (`#22c55e` →
`#16a34a` → `#15803d`); bản thân ký tự ₫ đã có 2 nét gạch ngang (trên
thân chữ + gạch dưới chân) nên không thêm nét phụ nữa (bản thử có nét
swoosh vàng đã bỏ vì thừa và làm rối ở cỡ nhỏ). Đã kiểm bằng mắt ở cỡ
48px vẫn nhận ra ngay là ký tự tiền, trên nền trắng và trên nền header
xanh đậm đều nổi.
- `logo.svg` — vector gốc (header + trang bán sau này).
- `logo.png` — PNG nền trong suốt, header dùng bản này (**64px máy tính
  / 56px điện thoại**, bấm logo/tên app thì về màn hình chọn gia đình,
  không reload trang).
- Icon PWA vẽ lại theo đúng logo mới (không còn bản ví tiền cũ);
  maskable có vùng an toàn (họa tiết trong 80% giữa, nền đặc `#14532d`).

## Tối ưu giao diện (mới ở v3.2, chỉ CSS + bố cục HTML)

- Khoảng cách nhất quán: thẻ cách nhau 16px, lề trong thẻ 18px
  (16px trên điện thoại), tiêu đề mục cùng 18px.
- Phân cấp rõ: số tiền tổng (Còn lại, Tổng thu, Tổng chi) to nhất
  (20–26px, đậm); nhãn phụ 13px màu xám; nút chính nổi bật nhất,
  nút phụ nhẹ nhàng.
- Thẻ bo góc 16px + bóng nhẹ, nền trang `#f1f5f1` nhạt hơn thẻ trắng.
  Xanh lá dùng đúng 1 mã `#166534` cho nút chính/link/trạng thái tốt;
  đỏ chỉ cho chi/quá ngân sách; vàng cho cảnh báo 80%.
- Form: ô số tiền 20px đậm, nút nhanh 50k–1tr vừa 1 hàng, nút Thêm
  giao dịch full chiều rộng trên điện thoại.
- Sổ giao dịch: ≤640px dạng thẻ (danh mục + nội dung, số tiền to màu
  thu/chi, ngày + thành viên, nút Sửa/Nhân bản/Xóa 1 hàng); máy tính
  dạng bảng, số tiền + nút hành động thẳng hàng phải.
- Nút "+" nổi góc dưới-phải chỉ hiện trên điện thoại: bấm cuộn lên
  form thêm giao dịch và focus ô số tiền (đã kiểm: form lên đúng đầu
  trang, focus đúng ô).
- Trạng thái trống có câu hướng dẫn nhẹ nhàng (chưa có giao dịch,
  chưa có ngân sách, chưa có khoản cố định, chưa có chi tiêu tháng).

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

Kịch bản `~/workspace/tools/pw-test/qltc-v32-test.mjs` (đã xóa sau khi xong):
**32/32 PASS, 0 lỗi trang** (PWA + bố cục mobile + logo + tối ưu giao diện).

- Manifest trả 200, đúng JSON, theme `#14532d`, đủ 3 icon (có maskable);
  SW đăng ký thành công, trạng thái activated, controlled, cache
  `qltc-v3.2` có vỏ app.
- Offline (tắt mạng giả lập): vỏ app + màn hình đăng nhập tải được từ
  cache, gọi `/api/auth/me` lỗi mạng (API không bị cache); mở mạng lại
  thì đăng nhập được bình thường.
- Logo hiện ở 390/360 (36px, `/logo.png`) + 1280 (40px), không tràn
  ngang (0px); bấm logo về màn hình chọn gia đình, không reload trang.
- Đăng nhập → tạo gia đình (mã mời 8 ký tự) → thu 25.000.000đ +
  chi 350.000đ → còn lại đúng **24.650.000đ**; ngân sách Ăn uống
  400.000đ báo đúng **88%**; xóa + hoàn tác 2 → 1 → 2.
- Sổ dạng thẻ 2 thẻ ở 390/360 (bảng ẩn); máy tính dạng bảng 2 dòng,
  nút "+" ẩn; nút "+" nổi 56px ở 390, bấm thì form lên đúng đầu trang
  (`formTop=0`) và focus đúng ô số tiền.
- Dữ liệu mẫu: xóa hết rồi tạo mẫu được 7 dòng, sổ mẫu không tràn
  ngang ở 390.
- Ảnh đã xem bằng mắt: đăng nhập, chọn gia đình, sổ (2 giao dịch +
  dữ liệu mẫu), form thêm, tổng kết — ở 390/360/1280: không tràn
  ngang, không chồng lấp, chữ đọc được, các thẻ thẳng hàng.

Lỗi bắt được khi kiểm v3.2 (đã sửa):
- Lượt kiểm đầu: 29/30 — 1 FAIL ở nút "+": `scrollY=212`, ngưỡng
  kiểm `<200` quá chặt; thực tế form đã lên đúng đầu trang
  (`formTop=0`) và focus đúng ô số tiền — sửa kịch bản kiểm đo theo
  vị trí form thay vì scrollY tuyệt đối, chạy lại **32/32 PASS**.
- 2 dòng console `ERR_INTERNET_DISCONNECTED` là do bước kiểm offline
  tắt mạng — không phải lỗi app; kịch bản kiểm đã loại dòng này.
- Sau khi đăng xuất, tab mặc định kẹt ở Đăng ký — đã sửa `doLogout`
  gọi `switchAuthTab("login")`.

Kịch bản `~/workspace/tools/pw-test/qltc-v33-test.mjs` (đã xóa sau khi xong):
**53/53 PASS, 0 lỗi trang** — logo mới + trang chủ giới thiệu + dùng thử
Pro 30 ngày + hộp báo nhắn Zalo sau đăng ký.

Phase 1 (đang dùng thử Pro, 34 kiểm):
- Trang chủ (chưa đăng nhập): hero logo 96px, huy hiệu "Miễn phí tháng
  đầu tiên — dùng thử Pro 30 ngày, không cần thẻ", 6 tính năng, 3 gói
  giá, Trọn đời ở giữa gắn nhãn "Khuyên dùng", liên hệ 0909 889 678 + nút Nhắn
  Zalo; không tràn ngang ở 390 và 1280.
- Bấm "Đăng ký dùng thử miễn phí" → chuyển đúng tab Đăng ký + cuộn
  tới form + focus ô tên.
- Đăng ký mới → `/api/auth/me` trả `plan=pro`, `pro_until` = ngày đăng
  ký + 30 ngày, `trial_used=1`, `trial_days_left=30`.
- Hộp báo sau đăng ký hiện 1 lần: "Đăng ký thành công — Bạn đã được
  dùng thử Pro miễn phí 30 ngày. Nhắn Zalo cho Xuân Đoàn AI để xác
  nhận đăng ký nhé." + nút "Nhắn Zalo ngay" mở đúng
  `https://zalo.me/0909889678`; đóng hộp, đăng xuất, đăng nhập lại →
  hộp KHÔNG hiện lại.
- Dải dùng thử trên sổ: "Đang dùng thử Pro — còn 30 ngày (đến
  06/01/2027)." + nút Nâng cấp Pro.
- Thu 25.000.000đ + chi 350.000đ → còn lại đúng **24.650.000đ**; ngân
  sách Ăn uống 400.000đ báo đúng **88%**; khoản cố định Tiền nhà
  8.000.000đ apply lần 1 ghi 1, lần 2 ghi 0 (không trùng); đặt mục
  tiêu tiết kiệm 5.000.000đ được; xóa + hoàn tác 3 → 2 → 3.
- SW đăng ký + active, cache `qltc-v3.3`, manifest theme `#14532d`.

Phase 2 (giả lập hết hạn bằng SQL `pro_until` về ngày quá khứ, 19 kiểm):
- Vào lại → `/api/auth/me` tự hạ về `plan=free`, `trial_days_left=0`
  (không cần cron, DB đã tự cập nhật).
- GET/POST ngân sách, GET khoản cố định, đổi mục tiêu tiết kiệm qua
  settings, import có kèm budgets → **403** với thông báo tiếng Việt
  + gợi ý nâng cấp; đổi tên gia đình (giữ nguyên mục tiêu) vẫn 200;
  ghi giao dịch thường vẫn 201; import chỉ giao dịch vẫn 200.
- Dải trên sổ (luật cũ v3.3, v3.6 đã đổi thành khóa hẳn + màn hình khóa): "Đã hết dùng thử — đang dùng bản Miễn phí." + nút Nâng
  cấp Pro; hộp khóa hiện ở Ngân sách / Khoản cố định / Mục tiêu, form
  bị vô hiệu; không tràn ngang ở 390.
- Ảnh đã xem bằng mắt: trang chủ 390/1280 (hero, tính năng, giá, liên
  hệ, form), sổ có dải dùng thử 390, sổ Free có hộp khóa 390, hộp báo
  đăng ký 390, sổ hết hạn 360 — logo ₫ to rõ ở 56px (điện thoại) và
  64px (máy tính), không tràn ngang, không chồng lấp.

Tài khoản cũ sau migration 0003 (kiểm riêng bằng wrangler d1 local):
chèn user trước khi áp 0003 → sau khi áp, `plan='pro'`,
`pro_until='2027-01-06'` (ngày chạy migration 2026-12-07 + 30 ngày),
`trial_used=1` — đúng thiết kế. Lưu ý: chèn user bằng câu lệnh gộp
`INSERT...; SELECT...` sẽ rollback cả batch vì SELECT tham chiếu cột
`plan` chưa tồn tại — phải chèn INSERT riêng trước, áp migration sau.

Lỗi bắt được khi kiểm v3.3 (đã sửa):
- Listener nút trang chủ (ctaRegister/ctaLogin/homeZaloBtn) + nút hộp
  báo đăng ký (registerZaloBtn/registerNoticeClose) bị đặt nhầm vào
  trong hàm `enterFamily()` (do sửa nhầm lần xuất hiện đầu tiên của
  `$("txDate").value = todayISO();`) nên ở màn hình đăng nhập bấm
  không có tác dụng — đã dời vào trong `DOMContentLoaded`.

### Kiểm thử v3.4 — Quản trị / Duyệt khách (07/12/2026, wrangler pages dev cổng 8791 + D1 local, bản sao thử ở /tmp, ADMIN_EMAIL thử = admin@test.local)

28/28 kiểm API PASS + kiểm giao diện bằng Chromium thật PASS:
- (a) Tài khoản thường GET/POST `/api/admin/*` → 403 tiếng Việt; chưa đăng nhập → 401.
- (b) Admin GET `/api/admin/users` → 200, thấy đủ tài khoản (email, tên, plan, pro_until, trial_used, ngày tạo, tên gia đình); tìm `?q=khach-a` chỉ trả 1 dòng.
- (c) Duyệt Pro 1 năm: `plan='pro'`, `pro_until` = hôm nay + 365 ngày (07/12/2026 → 07/12/2027), `/api/auth/me` báo `trial_days_left=365`; package sai → 400, email không có → 404.
- (d) Duyệt Trọn đời: `plan='lifetime'`, `pro_until=null`, `is_pro=true`, `trial_days_left=null`.
- (e) Hạ về Free: `plan='free'`, `pro_until=null`, `is_pro=false`.
- (f) Tính năng cũ còn nguyên: đăng ký mới trial 30 ngày (`pro_until` = ngày đăng ký + 30), đăng nhập lại được, tạo gia đình + ghi thu 25.000.000 / chi 350.000 = còn 24.650.000, tài khoản Free GET budgets → 403, tài khoản trial Pro GET budgets → 200.
- Giao diện (390px, Chromium thật): admin thấy mục "Quản trị — Duyệt khách" với 3 dòng + đủ 3 nút/dòng, không lỗi JS, không tràn ngang; tài khoản thường không thấy mục này. Ảnh: `qltc-v34-admin-390.png`, `qltc-v34-admin-table-390.png` (trong goal workspace).
- `/api/auth/me` trả thêm `is_admin` (true/false) và không lộ ADMIN_EMAIL cho client.
- Ở 390px sổ dạng thẻ: kịch bản kiểm cũ bấm nút Xóa trong
  `#ledgerBody` (bảng, đang ẩn ở điện thoại) nên timeout — sửa kịch
  bản bấm nút trong `#ledgerCards` và đếm `.tx-card`.
- Nút "Nhắn Zalo ngay" mở popup tới zalo.me nhưng VM chặn mạng ngoài
  nên popup thành trang lỗi `chrome-error://` — kiểm bằng cách chặn
  `window.open` lại để đọc đúng URL đích thay vì đọc URL popup.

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
