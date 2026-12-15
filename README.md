# lechess — Stockfish 19 & Đấu Online

Website cờ vua responsive giao diện tiếng Việt, hỗ trợ đăng nhập bằng tên khách, chơi với máy (Stockfish 19 WASM), chơi online thời gian thực qua WebSocket và phân tích chất lượng từng nước đi sau mỗi lượt.

## Công nghệ sử dụng

- **Backend**: Node.js, Express (`express`), WebSocket (`ws`), kiểm tra luật cờ phía máy chủ bằng `chess.js`.
- **Frontend**: HTML5, CSS3 responsive, JavaScript ESM thuần, quân cờ SVG sắc nét.
- **Engine phân tích & AI**: Stockfish 19 (`stockfish-19-lite-single.js` + `.wasm`) chạy trong Web Worker của trình duyệt.

## Tính năng chính

- **Tên khách**: Vào chơi nhanh bằng tên khách (lưu tự động trên trình duyệt, đổi tên bất kỳ lúc nào).
- **Luật cờ vua hợp lệ**: Đầy đủ nhập thành, bắt tốt qua đường, phong cấp (chọn quân), chiếu, chiếu hết, hòa cờ (Stalemate, lặp thế 3 lần, 50 nước, thiếu lực lượng).
- **Chơi với Máy (Stockfish 19)**: 5 mức độ khó từ mới chơi đến tối đa, chọn quân Trắng/Đen/Ngẫu nhiên, đi lại nước, đầu hàng.
- **Chơi Online qua WebSocket**: Tạo phòng (mã 6 ký tự, công khai hoặc riêng tư, có/không đồng hồ đếm giờ), danh sách phòng đang chờ, vào phòng bằng mã, cầu hòa, đầu hàng, tái đấu đổi màu quân, chat trong phòng.
- **Phân tích Stockfish sau mỗi nước đi**:
  - Thanh đánh giá thế cờ trực quan và điểm số (`+0.45`, `#3`, ...).
  - Phân loại nước đi: **Tốt**, **Chưa chính xác**, **Sai lầm**, **Blunder** kèm giải thích ngắn bằng tiếng Việt và gợi ý nước đi mạnh hơn (kèm mũi tên trên bàn cờ).
  - Xem lại bất kỳ nước đi nào trong danh sách nước đi.

## Hướng dẫn chạy trên máy

1. Mở terminal (PowerShell hoặc Command Prompt) tại thư mục dự án:
   ```powershell
   cd C:\Users\ACER_PC\.gemini\antigravity\scratch\co-vua-online
   ```
2. (Nếu chưa cài `node_modules`) cài đặt thư viện:
   ```powershell
   npm.cmd install
   ```
   *(Lưu ý: Nếu gặp lỗi chứng chỉ SSL khi dùng `npm` trên Windows, chạy trước `$env:NODE_OPTIONS="--use-system-ca"`.)*
3. Khởi động máy chủ:
   ```powershell
   npm.cmd start
   ```
   Hoặc chạy trực tiếp bằng Node:
   ```powershell
   node server/index.js
   ```
4. Mở trình duyệt và truy cập:
   - Trên máy hiện tại: `http://localhost:3000`
   - Chơi online giữa 2 người trên cùng máy: mở 2 tab trình duyệt cùng vào `http://localhost:3000` (hoặc 1 tab thường + 1 tab ẩn danh để dùng 2 tên khách khác nhau).
   - Chơi online giữa 2 thiết bị cùng mạng Wi-Fi/LAN: dùng địa chỉ **Mạng LAN** được in ra trong terminal khi khởi động server.

## Chạy kiểm thử tự động

```powershell
npm.cmd test
```
