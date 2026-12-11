# VNPAY Sandbox + Cloudflare Worker

## 1. Các bí mật bắt buộc

Worker cần bốn Cloudflare Secrets:

- `VNP_TMN_CODE`
- `VNP_HASH_SECRET`
- `FIREBASE_WEB_API_KEY`
- `FIREBASE_SERVICE_ACCOUNT_JSON`

Không đưa các giá trị này vào Git hoặc mã Flutter.

## 2. Lấy Firebase Service Account

Trong Firebase Console, mở **Project settings > Service accounts > Generate new private key** và tải file JSON về máy. Khóa này có quyền truy cập dữ liệu dự án: chỉ dùng cho dự án thử nghiệm, không chia sẻ và không commit. Nếu bị lộ, thu hồi khóa ngay trong Google Cloud Console. `FIREBASE_WEB_API_KEY` là giá trị `apiKey` trong `lib/firebase_options.dart`.

## 3. Cài và triển khai Worker

Chạy trong PowerShell tại thư mục dự án:

```powershell
cd .\cloudflare_worker
npm install
npx wrangler login

npx wrangler secret put VNP_TMN_CODE
npx wrangler secret put VNP_HASH_SECRET
npx wrangler secret put FIREBASE_WEB_API_KEY
Get-Content -Raw "C:\duong-dan\service-account.json" |
  npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON

npx wrangler deploy
```

Khi Wrangler hỏi giá trị của ba secret đầu tiên, dán giá trị tương ứng. Lệnh `Get-Content` gửi nguyên file JSON lên Cloudflare mà không đưa khóa vào mã nguồn.

Sau khi hoàn tất, xóa file service account khỏi thư mục Downloads hoặc cất ở nơi an toàn.

## 4. Cấu hình VNPAY

- Return URL: `https://men-hair-booking-vnpay.venusconan23.workers.dev/vnpay-return`
- IPN URL: `https://men-hair-booking-vnpay.venusconan23.workers.dev/vnpay-ipn`
- Payment URL Sandbox: `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html`

Lưu ý: VNPAY cần biết IPN URL của merchant. Hãy đăng ký/cấu hình IPN URL này trong tài khoản Sandbox hoặc liên hệ kênh hỗ trợ VNPAY được nêu trong email cấp mã. Return URL chỉ hiển thị thông tin; ứng dụng chỉ đánh dấu `paid` khi IPN hợp lệ được Worker xử lý.

### Trang VNPAY báo `Error.html?code=71`

Nếu trang hiển thị **Website này chưa được phê duyệt**, cần kiểm tra website/terminal
trong tài khoản VNPAY Sandbox, không phải mở quyền Firestore hay bật Firebase Blaze.
Đối chiếu mã website trong email cấp thông tin với `VNP_TMN_CODE` được quản lý trong
Cloudflare Secrets; mã và Hash Secret phải thuộc cùng terminal Sandbox.
Không đưa Hash Secret vào chat, Flutter, ảnh chụp hoặc Git.

Trong cổng quản trị Sandbox, kiểm tra trạng thái website đã được phê duyệt/hoạt động.
Đối chiếu website đã đăng ký và hai URL Return/IPN ở trên. Nếu chưa được duyệt,
hoặc đã duyệt nhưng vẫn báo lỗi, liên hệ hỗ trợ theo email cấp mã, cung cấp TmnCode,
mã tra cứu và thời gian giao dịch trên trang lỗi để VNPAY kiểm tra terminal.
Source không thể tự phê duyệt terminal của VNPAY.

Sau khi kích hoạt hoặc cập nhật đúng cặp cấu hình, tạo liên kết thanh toán mới từ app;
không dùng lại liên kết cũ đã hết thời hạn 3 phút. Trang lỗi 71 không phải bằng chứng đã trả
tiền; không tự đổi lịch sang `paid` để xử lý lỗi cổng thanh toán.

## 5. Triển khai Flutter và Firestore Rules

```powershell
cd C:\Users\tranl\men_hair_booking
flutter pub get
firebase deploy --project men-hair-booking --only firestore:rules
dart format .\lib
flutter analyze
flutter run -d chrome
```

Worker hiện có Cron Trigger mỗi phút để tự động hủy các lịch VNPay hết hạn. Sau khi thay đổi `wrangler.jsonc`, cần triển khai Worker để kích hoạt lịch chạy này.

Trước khi dùng hai lựa chọn đặt lịch mới, triển khai lại Worker đã cập nhật:

```powershell
cd C:\Users\tranl\men_hair_booking\cloudflare_worker
npm test
npx wrangler deploy
```

Ở màn hình xác nhận đặt lịch, khách có thể chọn **Thanh toán sau** (thanh toán tại salon) hoặc **Thanh toán ngay bằng VNPAY Sandbox**. Lựa chọn được lưu trong `payment.choice`. Lịch thanh toán sau được xác nhận tự động ngay khi tạo. Lịch thanh toán ngay chỉ giữ chỗ tối đa 3 phút ở trạng thái `pending`. Khi IPN hợp lệ xác nhận thanh toán, lịch chuyển sang `confirmed`. Nếu khách hủy giao dịch hoặc hết 3 phút chưa thanh toán, lịch tự chuyển sang `cancelled`, slot nhân viên được giải phóng và khách cần đặt lịch mới. Khi ứng dụng còn mở, bộ đếm gọi Worker để hết hạn đúng thời điểm; Cloudflare Cron chạy mỗi phút là cơ chế dự phòng khi khách đóng ứng dụng.

Màn hình admin đọc Firestore để hiện **Thanh toán sau**, **Đang thanh toán qua VNPAY** hoặc **Đã thanh toán qua VNPAY Sandbox**. Chỉ IPN VNPAY có chữ ký hợp lệ và đúng số tiền mới cập nhật `payment.status` thành `paid`. Admin không cần xác nhận thủ công; màn hình quản lý chỉ giữ thao tác hoàn thành hoặc hủy lịch phù hợp.

Trong **Lịch hẹn của tôi**, khách có thể thêm hoặc bỏ dịch vụ khi lịch chưa bắt đầu thanh toán và chưa dùng voucher. Hệ thống tính lại tổng tiền, tổng thời lượng và các slot của thợ trong một transaction. Nếu phần thời gian tăng thêm đã có lịch khác, thay đổi sẽ bị từ chối. Lịch đã thanh toán, đang được VNPAY xử lý, đã hoàn thành, đã hủy hoặc đã dùng voucher không được sửa dịch vụ để tránh sai lệch thanh toán.

Đây là tích hợp **cổng VNPAY Sandbox thật**, không phải giao dịch tiền thật. Nếu Return URL báo đang chờ, hãy kiểm tra IPN URL đã đăng ký và Logs trong Cloudflare. Các lịch đã thanh toán rồi bị admin hủy cần quy trình hoàn tiền riêng; bản đồ án chưa có hoàn tiền.
