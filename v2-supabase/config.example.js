// Sao chép file này thành config.js rồi điền giá trị thật của project Supabase.
// Ví dụ:
// window.APP_CONFIG = {
//   SUPABASE_URL: "https://abcdefghijklm.supabase.co",
//   SUPABASE_ANON_KEY: "eyJhbGciOi..." // anon public key, KHÔNG phải service_role key
// };
//
// Lấy ở: Supabase Dashboard > Project Settings > API
//   - Project URL
//   - anon public key
//
// Lưu ý:
// - File config.js thật của anh Đoàn KHÔNG được commit lên repo công khai
//   nếu repo đó chứa dữ liệu nhạy cảm khác. Với app tĩnh này, anon key
//   vốn đã hiển thị ở trình duyệt, nên an toàn của dữ liệu dựa vào
//   Row Level Security trong schema.sql, không dựa vào việc giấu anon key.
// - Tuyệt đối không điền service_role key vào file này.
window.APP_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT-REF.supabase.co",
  SUPABASE_ANON_KEY: "YOUR-ANON-KEY"
};
