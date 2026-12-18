# Quản lý và phân phối tài liệu

## Luồng quản trị

Hai giao diện `/admin/materials` và `/admin/pages/materials` cùng dùng
`components/admin/materials.tsx`. Tab Tài liệu trong trang quản lý trang chủ cũng
dùng giao diện này; không dùng `initialDocuments` hoặc dữ liệu giả làm nguồn lưu
trữ.

Khi quản trị viên tải file lên, ứng dụng tạo phiên upload qua API, tải file lên
Cloudflare R2 trong vùng staging, xác nhận upload, rồi chờ quét bảo mật và chuyển
file sạch sang vùng verified. Chỉ sau đó API tạo/cập nhật metadata trong MongoDB
Atlas và gắn object key verified vào tài liệu.

Định dạng hiện được hỗ trợ: PDF, DOC/DOCX và PPT/PPTX; giới hạn 20 MB.

## Cấu hình và worker

Ứng dụng cần `MONGODB_URI`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY` và `R2_BUCKET_NAME` trong cấu hình môi trường. Không commit
các giá trị bí mật.

Worker quét và xử lý file phải được cấu hình, khởi chạy riêng theo hướng dẫn
triển khai của môi trường. Giao diện quản trị chỉ coi file là sẵn sàng khi API
trạng thái trả về object key verified.

## Hiển thị và tải file

- `GET /api/materials` chỉ trả tài liệu có trạng thái `published` từ MongoDB.
- MongoDB lưu metadata và object key R2; không lưu presigned URL hết hạn.
- `/api/materials/{id}/file` chỉ cấp quyền cho tài liệu đã xuất bản và object key
  `verified` (đồng thời hỗ trợ key `original` của dữ liệu cũ).
- Mặc định endpoint trả file inline để xem trước. Thêm `?download=1` để trình
  duyệt nhận file dưới dạng tải xuống.
- Trang `/materials/{id}` cung cấp nút Tải tài liệu; nội dung được lấy từ R2 qua
  presigned URL có thời hạn, không dùng URL giả hoặc truy cập bucket công khai.

Không tự động migrate các mục mẫu cũ. Tài liệu mới được tạo và quản lý qua giao
diện quản trị, với dữ liệu metadata trong MongoDB và file thực tế trong R2.
