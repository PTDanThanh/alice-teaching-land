# Writing V1

## Tích hợp vào Alice TeachingLand

Gói này chứa các file theo đường dẫn gốc của repo. Đối chiếu các file đã sửa trong nhánh của bạn trước khi hợp nhất. Nếu repo đã dùng WritingPrompt hoặc WritingAttempt với quy ước riêng, giữ phần tùy chỉnh khi hợp nhất schema.

1. `saxes`, `yauzl` và `@types/yauzl` là dependencies cần cho việc đọc DOCX. Chỉ cài thêm `yauzl` và `@types/yauzl` nếu bản repo của bạn chưa có.
2. Module dùng `lib/auth/session.ts`, `lib/mongodb.ts` và AI provider hiện có ở `lib/ai/provider.ts`. Bật task `writing-assessment` trong cấu hình dev của bạn. Nếu repo dùng biến đã bàn trước đó, đặt `AI_WRITING_ASSESSMENT_ENABLED=true`.
3. Admin mở tab Writing tại `/admin/skills?tab=writing`; tab này mount `WritingAdmin` từ `@/components/admin/skills/writing-admin`. Quy tắc Writing nằm trong tab Học liệu đã duyệt và liên kết tới màn hình này.
4. Trang học viên truy cập tại `/skills/writing`. Trong menu Skills hiện có, trỏ mục Luyện viết tới đường dẫn này.

```bash
npm install saxes
npm run typecheck
npm run dev
```

Các route dùng cấu trúc Next App Router. Nếu repo đã có trang Writing tương ứng, hợp nhất phần render với layout đang dùng. Mỗi route kiểm tra phiên đăng nhập bằng `getCurrentSessionUser()`. Các route quản trị kiểm tra thêm vai trò admin. `lib/writing/request-body.ts` đọc JSON và DOCX theo giới hạn kích thước. Giao diện Writing gọi `apiClient` từ `lib/http.ts`, dùng chung luồng làm mới phiên khi gặp 401.

Nếu bạn từng áp dụng gói Writing V1 cũ, sau khi cập nhật các route và kiểm tra không còn import `@/lib/writing/http`, có thể xóa `lib/writing/http.ts` cũ.

## Tải Word và duyệt

- Chọn ngôn ngữ chung cho một tệp. Mỗi chủ đề bắt đầu bằng tiêu đề dạng `A1 — My Daily Routine`, tiếp theo là `Đề bài:`, bài gốc và mục `Bản sửa tối thiểu`. Các mục `Bài viết đã đánh dấu`, `Chi tiết từng chỗ đánh dấu` và `Nhận xét theo tiêu chí` dùng theo mẫu `Alice_Writing_Training.docx`. Mỗi nhận xét có dạng `1. gets → get [error / grammar] Chủ ngữ I dùng động từ nguyên mẫu.`
- Bấm **Xem trước**, sau đó **Lưu đề nháp**. Gửi lại nội dung đã nhập sẽ dùng lại đề đã lưu, kể cả khi đề đó đã được chỉnh hoặc xuất bản. Tệp có nội dung đã đổi sẽ tạo bản nháp mới.
- Mở một đề trong bảng để chỉnh đề và bài mẫu. Trong **Duyệt học liệu từ tệp**, chọn các lỗi hoặc gợi ý đáng lưu, chỉnh lời giải thích nếu cần rồi duyệt. Điểm mạnh và nhận xét về bài mẫu được giữ để tham khảo. Bài mẫu lấy từ **Bản sửa tối thiểu**.
- Việc duyệt quy tắc và xuất bản đề là hai thao tác riêng. Quy tắc lưu với embedding khi nhà cung cấp trả vector hợp lệ. Mục không tạo được vector có thể thử lại. Sau khi admin xuất bản, học viên mới thấy đề ở danh sách.

## Vector Search và AI

Phần này tái sử dụng collection `knowledge_entries` và index `writing_rules_vector`. Trên Atlas, đường dẫn vector là `embedding.vector`. Số chiều cần khớp với `WRITING_EMBEDDING_DIMENSIONS` và dữ liệu đã ghi, ví dụ 3072 ở cấu hình đã thử. Các trường lọc gồm `kind`, `language`, `category`, `embeddingStatus`, `embedding.key` và `embedding.model`. Cấu hình endpoint/model/profile embedding giống giai đoạn trước. Khi dùng Gemini, lớp embedding hỗ trợ cả chìa khóa Writing riêng và `GEMINI_API_KEY`.

Bộ chấm nhận đề, bài viết và tiêu chí. Nó xác thực đoạn trích theo bài viết, tìm tối đa bốn quy tắc theo lỗi nghi ngờ, rồi cung cấp cho AI bằng chứng để giải thích. Nhãn nguồn trong UI dựa trên các tham chiếu có thật đã được kiểm tra. Nếu retrieval không có kết quả hoặc chưa sẵn sàng, phản hồi ban đầu vẫn hiển thị với nhãn **AI đề xuất**. Bài mẫu xuất hiện bên cạnh trình soạn thảo.

## Thống kê và dữ liệu bài nộp

- **Học viên đã mở** đếm duy nhất từng tài khoản đăng nhập mở chi tiết đề. Tải lại cùng đề không tăng số đếm. Mở danh sách đề không ghi lượt xem.
- **Bài nộp** đếm các phiên bản đã gửi, gồm cả bài đã lưu nhưng AI đang lỗi. Thử lại một yêu cầu dùng cùng mã lần nộp.
- Admin xem bài viết gốc, thời điểm nộp, phiên bản đề và phản hồi AI trong chi tiết đề. Nội dung nguồn nằm trong `writing_attempts`, tách khỏi `knowledge_entries`. Nếu dùng bài nộp làm học liệu về sau, cần bước tuyển chọn, loại thông tin nhận diện và phê duyệt trước khi tạo embedding hoặc tạo bộ dữ liệu huấn luyện.

## Kiểm tra trên môi trường dev

1. Đăng nhập admin, tải tệp mẫu. Kết quả gồm 3 chủ đề, 3 bài mẫu, 12 lỗi, 3 gợi ý và 6 điểm mạnh. Lưu nháp, tải lại cùng tệp và đối chiếu đề không tăng.
2. Duyệt một quy tắc, dùng công cụ thử tìm ở kho Writing, rồi xuất bản một đề.
3. Đăng nhập học viên, mở đề hai lần và nộp đoạn có lỗi như `My brother have two dogs.` trong đề phù hợp. Kiểm tra bài mẫu, nhận xét, đoạn trích và nhãn nguồn.
4. Mở lại dashboard admin để kiểm tra số người mở và bản ghi bài nộp. Dùng thêm tài khoản thứ hai để xác nhận cách đếm duy nhất.
5. Trên dev có thể thử cấu hình provider không khả dụng, nộp bài một lần rồi thử chấm lại khi provider hoạt động. Đối chiếu dashboard chỉ có một bài nộp cho cùng yêu cầu.

Đã kiểm tra parser với tệp Word mẫu, TypeScript của các file Writing, schema Mongoose và hành vi giao diện với DB/API/AI giả lập. Cần chạy lại trên repo đầy đủ với phiên đăng nhập, MongoDB Atlas và AI provider thật.
