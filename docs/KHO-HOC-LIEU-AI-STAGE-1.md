# Kho học liệu AI Bước 1

Bước đầu đưa học liệu đã kiểm tra vào MongoDB. Admin nhập tệp CSV hoặc XLSX, xem trước lỗi, bỏ chọn từng dòng và xác nhận những dòng muốn lưu. Kho có tìm kiếm theo từ và ngôn ngữ. Admin có thể chỉnh nội dung của một nghĩa và lưu phiên bản đã duyệt.

## Các file đã thêm

| File | Nội dung |
| --- | --- |
| `app/admin/knowledge/page.tsx` | Trang quản trị có kiểm tra quyền admin. |
| `components/admin/knowledge/KnowledgeAdmin.tsx` | Upload, xem trước và phân trang, chốt lựa chọn, tiếp tục nhập và chỉnh mục đã duyệt. |
| `app/api/admin/knowledge/imports/route.ts` | Nhận tệp, kiểm tra kích thước, tạo lô xem trước. |
| `app/api/admin/knowledge/imports/[id]/route.ts` | Đọc lô của quản trị viên đã tạo và lỗi theo trang. |
| `app/api/admin/knowledge/imports/[id]/commit/route.ts` | Xử lý từng nhóm tối đa 100 dòng với lựa chọn đã chốt. |
| `app/api/admin/knowledge/entries/route.ts` | Tìm mục đã duyệt theo từ và ngôn ngữ. |
| `app/api/admin/knowledge/entries/[id]/route.ts` | Kiểm tra phiên bản trước khi lưu nội dung chỉnh sửa. |
| `lib/knowledge/types.ts`, `import-parser.ts`, `admin-http.ts`, `store.ts` | Kiểu dữ liệu, kiểm tra đầu vào, xác thực API và lưu MongoDB. |
| `scripts/knowledge-indexes.mongodb.js` | Chỉ mục tra cứu để chạy trên database của ứng dụng. |

## Cài vào repo

1. Từ thư mục gốc repo Next.js, chép các file theo đúng đường dẫn trong gói. Nếu dự án đặt layout Admin trong một route group, đặt `admin/knowledge/page.tsx` trong cùng route group để dùng chung sidebar. Giữ URL `/admin/knowledge`.
2. Cài các thư viện đọc file. Gói dùng lại `mongoose`, `getCurrentSessionUser` và `connectToDatabase` của dự án.

   ```sh
   npm install csv-parse exceljs yauzl
   npm install -D @types/yauzl
   ```

3. Thêm liên kết **Kho học liệu AI** tới `/admin/knowledge` trong cấu hình sidebar của repo. Workspace hiện có thiếu file sidebar gốc, nên gói chỉ chứa trang đích và các API.
4. Trong `mongosh`, chọn đúng database mà ứng dụng dùng rồi chạy `load("scripts/knowledge-indexes.mongodb.js")`. MongoDB tạo các collection khi ghi dữ liệu lần đầu. Giới hạn 5 MB nằm ở ứng dụng, máy chủ triển khai có thể đặt giới hạn request thấp hơn.
5. Chạy `npx tsc --noEmit` và mở `/admin/knowledge` bằng tài khoản admin trên máy local.

## Thử luồng bằng CSV

```csv
term,language,partOfSpeech,meaningVi,senseId,ipa,example,contextHint,audioUrl,sourceUrl
spring,en,noun,mùa xuân,season,/sprɪŋ/,Paris is beautiful in spring.,season,,
spring,en,noun,lò xo,coil,/sprɪŋ/,The spring in the mattress broke.,mechanism,,
été,fr,noun,mùa hè,summer,/ete/,Nous voyageons en été.,season,,
```

Các cột bắt buộc gồm `term`, `language`, `partOfSpeech` và `meaningVi`. Các cột còn lại có thể để trống. CSV dùng UTF-8 và dấu phẩy. XLSX dùng một sheet và giá trị văn bản. Dòng chứa công thức Excel được báo lỗi. Với CSV có một ô nhiều dòng, số dòng lỗi là dòng vật lý kết thúc bản ghi.

## Quy tắc đã triển khai

- Định danh một nghĩa gồm ngôn ngữ, từ có giữ chữ hoa và dấu, từ loại, cùng `senseId`. Hai dòng cho mùa xuân và lò xo có thể lưu riêng. Nếu bỏ `senseId`, hệ thống sinh mã từ nghĩa tiếng Việt. Dùng mã nghĩa rõ ràng nếu dự định nhập lại nhiều lần.
- Upload chỉ tạo bản xem trước trong `knowledge_imports`. Sau khi xác nhận, dòng hợp lệ được ghi vào `knowledge_entries`. Dòng đã có cùng định danh được bỏ qua khi nhập lại. Dùng nút **Chỉnh sửa** để thay nội dung của một mục đã duyệt.
- Các lượt ghi tiếp tục từ phần đã chốt sau khi lỗi. Nếu mất phản hồi giữa một lượt, việc gửi lại tiếp tục dựa trên khóa định danh và tiến độ trong MongoDB. Tài khoản admin khác không đọc hoặc commit được lô của người tạo.
- Phiên bản hiện tại và lịch sử bản cũ nằm cùng một document. Cách này cho phép đổi nội dung và lưu lịch sử trong một cập nhật có kiểm tra version, kể cả MongoDB standalone. File nguồn gốc không được giữ, hệ thống giữ tên, hash và số dòng của mục đã nhập.
- Với mục đã chọn để nhập, thông tin nguồn hoặc URL audio chỉ được lưu dưới dạng văn bản. Bước nhập không tải nội dung từ các URL.

## Kết quả kiểm tra

Đã chạy TypeScript nghiêm ngặt cho các file trong gói với khai báo các điểm nối của repo. Đã đọc CSV và XLSX thật, gồm ví dụ Unicode tiếng Việt và tiếng Pháp. Kiểm tra API với lớp lưu trữ mô phỏng bao gồm quyền admin, các nghĩa khác nhau, dòng trùng, công thức Excel, khôi phục sau lỗi ghi, thay đổi phiên bản và xung đột cập nhật. Chưa chạy end-to-end trên repo đầy đủ hoặc MongoDB thật.

Bước tiếp theo trong kiến trúc là nối việc tra các mục đã duyệt vào phần phân tích Reading. Gói bước 1 tạo và quản lý dữ liệu để phục vụ kết nối đó.
