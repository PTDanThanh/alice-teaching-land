# Tạo đề Writing thủ công trong trang quản trị

## Luồng sử dụng

1. Mở `/admin/skills?tab=writing`. Danh sách đề vẫn hiển thị trạng thái, số học viên đã mở đề, số bài nộp và phân trang.
2. Chọn **+ Thêm đề luyện** cạnh tiêu đề danh sách.
3. Nhập tên đề, ngôn ngữ (Anh/Pháp), trình độ (A1–C2), yêu cầu đề bài và bài mẫu tùy chọn.
4. Chọn **Lưu nháp**. Khi API thành công, modal đóng, danh sách được tải lại và chi tiết đề mới mở ra.
5. Trong chi tiết, chọn **Xuất bản đề** để học viên nhìn thấy đề trong catalog. Đề nháp không được trả về bởi API catalog học viên.

Nếu API báo lỗi, lỗi xuất hiện trong modal và nội dung đã nhập được giữ lại. Bài mẫu có thể để trống cả khi tạo, chỉnh sửa và xuất bản đề.

## API và kiểm tra dữ liệu

- `POST /api/admin/skills/writing` giữ nguyên `GET` dùng cho danh sách thống kê. Cả hai kiểm tra phiên đăng nhập và quyền admin.
- `POST` dùng helper `readWritingJson`; kiểm tra title 1–180 ký tự, instructions 1–4.000 ký tự, sample 0–6.000 ký tự, ngôn ngữ `en`/`fr` và trình độ `A1`–`C2`.
- Server tự gán `status: "draft"` và `version: 1`; phản hồi `201` chứa `topic.id`.
- `PATCH /api/admin/skills/writing/[id]` chấp nhận sample rỗng, vẫn dùng `version` để phát hiện cập nhật cạnh tranh và trả `409` khi phiên bản đã cũ.
- Catalog học viên lọc trạng thái `published`, nên đề chỉ xuất hiện sau khi admin xuất bản.

## Nhập đề Word

Khung nhập Word không còn nằm trên tab danh sách Writing. Đường dẫn tạm `/admin/skills?tab=writing&import=word#writing-upload` vẫn mở chức năng hiện hữu; link trong Kho học liệu AI đã được chuyển sang đường dẫn này. Có thể quay lại danh sách bằng link trên trang nhập.

## File thay đổi

- `components/admin/skills/writing-admin.tsx`: thêm modal tạo nháp, giữ dữ liệu khi lỗi, mở chi tiết đề mới; cho phép để trống bài mẫu; chuyển khung nhập Word sang chế độ query riêng.
- `app/api/admin/skills/writing/route.ts`: thêm endpoint POST có kiểm tra phiên, quyền và dữ liệu; không thay đổi GET thống kê.
- `app/api/admin/skills/writing/[id]/route.ts`: cho phép lưu và xuất bản đề với sample rỗng, giữ kiểm tra version.
- `components/admin/knowledge/WritingRulesPanel.tsx`: cập nhật link nhập Word để không trỏ đến khung đã ẩn.
- `tests/admin-writing-topics.test.ts`: kiểm tra 401, 403, dữ liệu sai 400, tạo draft sample rỗng, ẩn khỏi catalog trước xuất bản, hiển thị sau xuất bản và conflict version 409.

## Kiểm tra đã chạy

- `npm run typecheck`
- `node --experimental-test-module-mocks --conditions=react-server --import tsx --test tests/writing-rule-embedding.test.ts tests/writing-rich-text.test.ts tests/admin-writing-topics.test.ts`
- `git diff --check`

Test endpoint dùng mock cho session và MongoDB; chưa tạo dữ liệu trong database thật. Cần kiểm tra thủ công trên web với tài khoản admin: tạo đề không có bài mẫu, lưu nháp, tải lại trang, xuất bản và xác nhận đề chỉ hiện trong catalog sau khi xuất bản. Cũng cần xác nhận người chưa đăng nhập và tài khoản không phải admin lần lượt nhận 401 và 403 trong môi trường web thật.
