# Gặp — Giao lưu và kết bạn

Ứng dụng kết bạn thử nghiệm gồm bảng tin có ảnh/GIF, cảm xúc và danh sách người tương tác, bình luận và trả lời, nhắn tin 1‑1, gọi thoại WebRTC, hồ sơ cá nhân và tìm bạn quanh đây. Máy chủ dùng Node.js 24 và SQLite.

## Chạy trên VPS bằng Docker

Cài Docker và Docker Compose v2 trên VPS. Clone repo bằng tài khoản hoặc SSH deploy key có quyền đọc, rồi chạy trong thư mục repo:

```sh
docker compose up -d --build
curl -f http://127.0.0.1:3000/
docker compose logs -f gap
```

Container chạy bằng user `node`. Database nằm trong volume `gap-data`. Khi cập nhật, chạy `git pull --ff-only` rồi `docker compose up -d --build`. Dùng `docker compose stop` để dừng dịch vụ. Tùy chọn `docker compose down -v` xóa cả volume dữ liệu.

### HTTPS và truy cập từ Android

Trỏ DNS của domain về VPS. Cổng Node chỉ được mở trên loopback. Trên VPS có Caddy, thêm cấu hình sau vào Caddyfile và thay hostname bằng domain của bạn:

```caddyfile
gap.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Mở TCP 80 và 443 để Caddy cấp chứng chỉ và phục vụ HTTPS, sau đó nạp lại Caddy. Trình duyệt có thể mở URL HTTPS. APK của dự án mở thẳng `https://v2.snapfyp.pro`. Khi dùng domain khác, thay `DEFAULT_SERVER` trong `android/src/vn/gap/app/MainActivity.java` rồi build lại. Nếu dùng Nginx, thêm `client_max_body_size 21m;` vào khối `server` HTTPS của Gặp để cho phép ảnh và GIF tối đa 20 MB.

### Gọi thoại

Gọi thoại qua HTTPS cần quyền mic. App dùng STUN mặc định. Nếu hai thiết bị ở mạng khó kết nối trực tiếp, cấu hình TURN trong tệp `.env` cạnh `compose.yaml` rồi chạy lại `docker compose up -d`:

```dotenv
TURN_URL=turns:turn.example.com:5349?transport=tcp
TURN_USERNAME=your-turn-user
TURN_CREDENTIAL=your-turn-password
```

TURN cần dịch vụ riêng. Trình duyệt người dùng nhận thông tin TURN để kết nối, vì vậy dùng tài khoản TURN dành riêng cho bản thử nghiệm. Bản hiện tại tạo hồ sơ bằng tên hiển thị và cho phép người truy cập tự đăng ký. Nếu chỉ chạy cho nhóm thử, giới hạn người truy cập ở tầng mạng hoặc reverse proxy.

### Quyền Android và tin nhắn

APK hỏi quyền mic, vị trí gần đúng và thông báo (Android 13 trở lên) ở lần mở đầu. Vị trí chỉ được lấy khi người dùng bật **Quanh đây**. Máy chủ lưu vị trí theo vùng gần đúng trong tối đa 24 giờ, cho phép tắt chia sẻ và chỉ trả về các khoảng cách ước tính trong phạm vi 25 km.

Âm báo tin mới và tiếng gõ có công tắc ở trang cá nhân. Thông báo hệ thống Android hoạt động khi ứng dụng còn chạy và kết nối; dự án chưa có dịch vụ push khi ứng dụng đã bị đóng hoàn toàn.

## Chạy trực tiếp

Với Node.js 24 hoặc mới hơn:

```sh
node server.mjs
```

Mở `http://localhost:3000`. Có thể đặt `PORT` và `DATABASE_PATH` nếu cần. Database mặc định là `social.sqlite` trong thư mục chạy.

Mã Android nằm trong `android/`. Có thể build APK thử nghiệm bằng `ANDROID_HOME=/path/to/sdk android/build.sh` với Android SDK API 35, Build Tools 35.0.0 và JDK. APK cần máy chủ HTTPS chạy ở địa chỉ đã tích hợp.
