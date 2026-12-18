# Quản lý học liệu và Flashcard

Tài liệu quản lý/phân phối học liệu và bản thiết kế Flashcard Admin + MongoDB.

> Nội dung được giữ theo từng tài liệu nguồn; trạng thái/kết quả trong các báo cáo là theo thời điểm ghi trong chính tài liệu.

## Mục lục tài liệu nguồn

- [README.md](#source-readme-md)
- [README Flashcard.md](#source-readme-flashcard-md)

---

<a id="source-readme-md"></a>

## Quản lý và phân phối tài liệu

**Tài liệu nguồn:** `README.md`


### Luồng quản trị

Hai giao diện `/admin/materials` và `/admin/pages/materials` cùng dùng
`components/admin/materials.tsx`. Tab Tài liệu trong trang quản lý trang chủ cũng
dùng giao diện này; không dùng `initialDocuments` hoặc dữ liệu giả làm nguồn lưu
trữ.

Khi quản trị viên tải file lên, ứng dụng tạo phiên upload qua API, tải file lên
Cloudflare R2 trong vùng staging, xác nhận upload, rồi chờ quét bảo mật và chuyển
file sạch sang vùng verified. Chỉ sau đó API tạo/cập nhật metadata trong MongoDB
Atlas và gắn object key verified vào tài liệu.

Định dạng hiện được hỗ trợ: PDF, DOC/DOCX và PPT/PPTX; giới hạn 20 MB.

### Cấu hình và worker

Ứng dụng cần `MONGODB_URI`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY` và `R2_BUCKET_NAME` trong cấu hình môi trường. Không commit
các giá trị bí mật.

Worker quét và xử lý file phải được cấu hình, khởi chạy riêng theo hướng dẫn
triển khai của môi trường. Giao diện quản trị chỉ coi file là sẵn sàng khi API
trạng thái trả về object key verified.

### Hiển thị và tải file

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

---

<a id="source-readme-flashcard-md"></a>

## Alice In Teachingland — Flashcard Admin + MongoDB patch

**Tài liệu nguồn:** `README Flashcard.md`


### Phạm vi
- Giữ nguyên code hiện tại; chỉ **thêm** model, validation, API và trang Admin tại route sidebar có sẵn `/admin/pages/flashcard`.
- Admin CRUD bộ thẻ, trạng thái draft/published, thứ tự và 5 chế độ: Flashcards, Learn, Test, Match, Spell (cần kiểm thử).
- Public API `GET /api/flashcards` và `GET /api/flashcards/[slug]` chỉ trả bộ thẻ published.
- Chưa tự động thay thế hai component public đang dùng `quizletSets`. Đây là giai đoạn Admin + DB; kết nối giao diện học cần làm sau khi thử CRUD và nhập dữ liệu.

### Cài đặt
1. Chép các file theo đúng đường dẫn trong patch vào dự án.
2. Không cần cài thêm npm package nếu dự án đã có `mongoose`, `next`, `react`.
3. Giữ `MONGODB_URI` hiện có, tuyệt đối không đưa vào Git.
4. Chạy `npx tsc --noEmit` và `npm run dev` từ thư mục gốc dự án.
5. Đăng nhập Admin, vào `/admin/pages/flashcard`, tạo bộ thẻ; nhập URL nhúng của từng chế độ lấy từ Quizlet.
6. Kiểm tra `/api/flashcards` chỉ trả bộ thẻ published. Kiểm tra người dùng thường không gọi được `/api/admin/flashcards`.

### Lưu ý
- Chỉ nhận URL HTTPS trên `quizlet.com`, không lưu HTML tùy ý.
- Slug không được trùng và nên giữ cố định sau khi chia sẻ link.
- Tài liệu đính kèm chỉ có các thư mục source, không có package.json/tsconfig hoặc .env; chưa thể chạy build thật trên toàn dự án.
- Không tự động deploy lên Vercel hay đụng vào production DB.
- Trước khi tích hợp public UI, nên nhập dữ liệu từ `data/quizlet-sets.ts` bằng form Admin, tránh làm mất bộ thẻ đang hiển thị.
