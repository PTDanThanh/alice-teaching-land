# Kiểm tra luồng Writing

Ngày kiểm tra: 02-12-2026

Tài liệu này mô tả luồng theo mã nguồn trong workspace, không khẳng định môi trường production đã cấu hình MongoDB, AI hoặc vector index.

## Luồng hiện tại

### Học viên

1. `/skills/writing` hiển thị đề đã xuất bản qua `WritingCatalog`.
2. API `GET /api/skills/writing` yêu cầu đăng nhập, trả danh sách phân trang chỉ gồm đề `published`.
3. Mở một đề tại `/skills/writing/[id]`. Trang chi tiết tải prompt, bài nộp mới nhất theo phiên bản và bản nháp đang lưu; lượt mở được ghi duy nhất cho mỗi tài khoản và đề.
4. Học viên soạn bài trong Tiptap editor dùng chung với màn hình đăng bài admin. Bản nháp gồm nội dung HTML và text được tự lưu qua API với debounce 650 ms, kiểm tra revision và cảnh báo khi rời trang lúc chưa lưu.
5. Khi nộp, server làm sạch HTML theo allowlist, lưu định dạng cùng bài viết, nhưng chỉ dùng text thuần để chấm và tạo anchor phản hồi.
6. Bộ đánh giá tạo tối đa sáu nhận xét, xác minh trích dẫn khớp nguyên văn với bài, kiểm tra tiêu chí/số từ, rồi tìm các quy tắc Writing có embedding để bổ sung dẫn chiếu đã xác thực. Kết quả được lưu cùng trạng thái `processing`, `completed` hoặc `failed`; cùng request ID có thể dùng để thử lại khi đánh giá thất bại.

### Quản trị

1. Admin mở `/admin/skills?tab=writing`. Tab dùng `WritingAdmin` để tải DOCX, xem trước và lưu đề nháp.
2. DOCX được giới hạn 4 MB, giải nén và đọc `word/document.xml`, sau đó phân tích tiêu đề, đề bài, bài mẫu và nhận xét theo định dạng Writing. Lưu lại cùng nội dung sẽ không tạo trùng bản nháp.
3. Admin chỉnh đề, bài mẫu, xuất bản/gỡ xuất bản theo version. Chỉ đề đã xuất bản xuất hiện trong catalog học viên.
4. Nhận xét trong tệp có thể được duyệt thành quy tắc. Quy tắc lưu vào collection dùng chung `knowledge_entries`, có vector embedding; công cụ tìm thử và luồng chấm bài lấy tối đa ba quy tắc phù hợp từ Atlas Vector Search.
5. Tab Học liệu đã duyệt có `WritingRulesPanel` để xem/chỉnh quy tắc và thử truy xuất. API riêng hỗ trợ lập lại embedding cho quy tắc đã duyệt.

## File thuộc luồng Writing và mục đích

### Trang và giao diện

| File | Mục đích |
|---|---|
| `app/(main)/skills/writing/page.tsx` | Trang catalog Writing; render `WritingCatalog` thay cho placeholder Coming soon. |
| `app/(main)/skills/writing/[id]/page.tsx` | Route chi tiết theo ID, truyền ID đề vào `WritingWorkspace`. |
| `app/(dashboard)/admin/skills/page.tsx` | Tab Writing trong màn quản trị Skills; mount `WritingAdmin`. |
| `components/skills/WritingCatalog.tsx` | Tải danh sách đề đã xuất bản, hiển thị phân trang và link tới bài tập. |
| `components/skills/WritingWorkspace.tsx` | Tải prompt/bài gần nhất, dùng editor rich-text, đếm từ, lưu nháp, gửi bài và hiển thị phản hồi. |
| `components/admin/activities/activity-editor.tsx` | Tiptap editor dùng chung; toolbar cho định dạng, bảng, liên kết, ảnh và HTML source. |
| `src/models/writing/use-draft.ts` | Hook khôi phục và tự lưu text/HTML, xử lý revision, báo trạng thái lưu và cảnh báo rời trang. |
| `components/admin/skills/writing-admin.tsx` | Giao diện admin nhập DOCX, quản lý đề, xuất bản và xem thống kê/bài nộp. |
| `components/admin/skills/writingTrainingreview.tsx` | Cho admin chọn và duyệt nhận xét từ tài liệu huấn luyện thành quy tắc. |
| `components/admin/knowledge/KnowledgeAdmin.tsx` | Gắn bảng quy tắc Writing vào khu vực quản lý học liệu hiện có. |
| `components/admin/knowledge/WritingRulesPanel.tsx` | Xem, sửa, tìm thử và kiểm tra trạng thái các quy tắc Writing. |

### API

| File | Mục đích |
|---|---|
| `app/api/skills/writing/route.ts` | Liệt kê đề đã xuất bản cho học viên có đăng nhập. |
| `app/api/skills/writing/[id]/route.ts` | Tải đề chi tiết và ghi lượt mở duy nhất; trả bài nộp gần nhất của phiên bản hiện tại. |
| `app/api/skills/writing/[id]/draft/route.ts` | Lưu nháp của tài khoản hiện tại bằng optimistic revision, chỉ cho đề đã xuất bản. |
| `app/api/skills/writing/[id]/submissions/route.ts` | Xác thực, lưu bài nộp/idempotency, chạy đánh giá AI và lưu phản hồi. |
| `app/api/admin/skills/writing/route.ts` | Liệt kê đề cho admin kèm số lượt mở và số bài nộp. |
| `app/api/admin/skills/writing/import/route.ts` | Nhận DOCX, xem trước hoặc lưu đề nháp theo cấu trúc nhận diện. |
| `app/api/admin/skills/writing/[id]/route.ts` | Đọc chi tiết/bài nộp, sửa đề, xuất bản và duyệt nhận xét thành quy tắc. |
| `app/api/admin/knowledge/writing-rules/route.ts` | Liệt kê, tìm thử và tạo/cập nhật quy tắc Writing đã duyệt. |
| `app/api/admin/knowledge/writing-rules/[id]/embedding/route.ts` | Lập lại embedding cho quy tắc đã duyệt, có kiểm tra version cạnh tranh. |

### Xử lý Writing

| File | Mục đích |
|---|---|
| `lib/writing/assess.ts` | Điều phối AI đánh giá, xác thực nhận xét/trích dẫn, kiểm tra giới hạn từ và gắn nguồn quy tắc. |
| `lib/writing/client-api.ts` | Axios wrapper của giao diện Writing, chuẩn hóa lỗi và dùng client HTTP có xử lý refresh phiên. |
| `lib/writing/content.ts` | Làm sạch HTML rich-text trước khi lưu; tạo HTML an toàn cho dữ liệu cũ chỉ có text. |
| `lib/writing/draft-store.ts` | Đọc/lưu bản nháp theo tài khoản và đề, có kiểm soát revision để tránh ghi đè. |
| `lib/writing/embedding.ts` | Gọi embedding endpoint, kiểm tra cấu hình và số chiều vector. |
| `lib/writing/explain-issue.ts` | Tìm nguồn và tạo lời giải thích AI cho một nhận xét; chỉ giữ tham chiếu nguồn hợp lệ. |
| `lib/writing/import-types.ts` | Kiểu dữ liệu đề/nhận xét nhập từ tài liệu và ID quy tắc nhập. |
| `lib/writing/parse-training.ts` | Phân tích cấu trúc đề/nhận xét, chuẩn hóa nhóm lỗi và từ chối dữ liệu sai định dạng. |
| `lib/writing/read-docx.ts` | Đọc paragraph từ DOCX với giới hạn kích thước và parser XML. |
| `lib/writing/request-body.ts` | Đọc JSON/DOCX theo giới hạn bytes và báo lỗi input thống nhất. |
| `lib/writing/rule-search.ts` | CRUD, duyệt, tìm quy tắc qua Atlas Vector Search và lọc kết quả theo metadata/điểm. |
| `lib/writing/rule-store.ts` | Tạo lại embedding cho quy tắc trong `knowledge_entries` và chống ghi vector sai version. |
| `lib/writing/rule-types.ts` | Kiểu language/level/category và dữ liệu quy tắc. |
| `lib/writing/types.ts` | Kiểu prompt, revision, feedback, anchor, trạng thái và hằng số dùng chung. |
| `lib/writing/type.ts` | Tệp kiểu cũ cùng tên gần giống `types.ts`; không có import trong luồng đang dùng và thiếu một số kiểu mới. |

### Schema, kiểm thử và cấu hình

| File | Mục đích |
|---|---|
| `src/models/WritingPrompt.ts` | Schema đề Writing, trạng thái draft/published, phiên bản và chỉ mục catalog. |
| `src/models/WritingAttempt.ts` | Snapshot đề, text/HTML của lần nộp, phản hồi, thông điệp coach và kiểm tra tính nhất quán. |
| `src/models/WritingDraft.ts` | Lưu bản nháp text/HTML theo tài khoản và đề. |
| `src/models/WritingReader.ts` | Lưu duy nhất lượt mở theo tài khoản/đề. |
| `src/models/writing/schemas.ts` | Schema dùng chung cho prompt, feedback, anchor và tham chiếu quy tắc. |
| `tests/writing-rule-embedding.test.ts` | Kiểm tra quyền admin, ID, version, xử lý embedding và không ghi dữ liệu khi provider sai/lỗi. |
| `tests/writing-rich-text.test.ts` | Kiểm tra HTML editor được làm sạch và text cũ được chuyển thành HTML an toàn. |
| `package.json` | Khai báo script `test:writing` và dependency runtime `saxes`. |
| `package-lock.json` | Khóa phiên bản dependency, gồm `saxes`. |
| `docs/WRITING-V1-INTEGRATION.md` | Hướng dẫn định dạng tài liệu, cấu hình vector/AI và quy trình kiểm tra tích hợp. |

## Sửa lỗi trong lượt này

- Dùng `data` theo `AxiosRequestConfig` thay vì `body`; gửi DOCX dưới dạng binary với MIME type DOCX.
- Sửa import component sang đúng casing của `writingTrainingreview.tsx` và sửa import HTTP helper sang `lib/http.ts`.
- Nối trang catalog học viên, thêm route trang chi tiết đề, và thay placeholder tab admin Writing bằng giao diện quản trị đã có.
- Sửa liên kết từ bảng quy tắc về tab Writing thực tế (`/admin/skills?tab=writing`).
- Khai báo `saxes` trực tiếp vì DOCX reader import package này nhưng trước đó package chưa được cài trực tiếp.

### File được sửa trong lượt này

| File | Thay đổi |
|---|---|
| `app/(main)/skills/writing/page.tsx` | Thay trang Coming soon bằng catalog thật. |
| `app/(main)/skills/writing/[id]/page.tsx` | Thêm route trang chi tiết đề. |
| `app/(dashboard)/admin/skills/page.tsx` | Gắn giao diện Writing vào tab Writing trong admin. |
| `components/admin/skills/writing-admin.tsx` | Sửa casing import, gửi DOCX dạng binary và JSON qua Axios `data`. |
| `components/admin/skills/writingTrainingreview.tsx` | Đổi payload gửi Axios từ `body` sang `data`. |
| `components/skills/WritingWorkspace.tsx` | Đổi payload nộp bài từ `body` sang `data`. |
| `components/admin/activities/activity-editor.tsx` | Bổ sung nhãn truy cập và chế độ read-only để dùng editor chung an toàn trong lúc chấm. |
| `src/models/writing/use-draft.ts` | Lưu/khôi phục cả text và HTML để giữ định dạng qua lần mở lại. |
| `lib/writing/content.ts` | Thêm lớp làm sạch HTML và tương thích với bản nháp chỉ có text. |
| `lib/writing/draft-store.ts`, `lib/writing/request-body.ts` | Hỗ trợ lưu HTML có giới hạn và payload rich-text lớn hơn. |
| `src/models/WritingDraft.ts`, `src/models/WritingAttempt.ts` | Lưu nội dung HTML có giới hạn bên cạnh text dùng để chấm. |
| `app/api/skills/writing/[id]/draft/route.ts`, `app/api/skills/writing/[id]/submissions/route.ts` | Nhận, làm sạch và lưu HTML; vẫn chấm dựa trên text. |
| `tests/writing-rich-text.test.ts`, `package.json` | Thêm kiểm thử an toàn HTML vào lệnh `test:writing`. |
| `lib/writing/client-api.ts` | Dùng đúng helper `lib/http.ts` của dự án. |
| `components/admin/knowledge/WritingRulesPanel.tsx` | Trỏ link về tab Writing đang tồn tại. |
| `package.json`, `package-lock.json` | Khai báo và khóa dependency `saxes`. |
| `docs/WRITING-V1-INTEGRATION.md` | Cập nhật đường dẫn tab admin và HTTP helper thực tế. |
| `docs/WRITING-FLOW-AUDIT.md` | Tài liệu kiểm tra luồng và danh mục file. |

`components/admin/knowledge/KnowledgeAdmin.tsx` đã có thay đổi tích hợp `WritingRulesPanel` trước khi bắt đầu lượt này; file đó không được sửa thêm trong lượt này. Các file API, model, UI và test khác đang hiện diện dưới dạng file Writing chưa commit trong workspace, không đồng nghĩa chúng đều được tạo trong lượt sửa này.

## Nếu muốn tối ưu flow

Các đề xuất dưới đây dựa trên luồng hiện tại; nên đo thời gian và tần suất lỗi trước khi thay đổi kiến trúc.

| Ưu tiên | Hiện trạng / điểm nghẽn | Cải thiện đề xuất | Lợi ích và lưu ý |
|---|---|---|---|
| Cao khi có timeout hoặc tải tăng | API nộp bài gọi `assessWriting` ngay trong request. Việc gọi AI, truy xuất vector và bổ sung giải thích đều phải hoàn tất trước khi trả phản hồi. | Chuyển đánh giá sang job nền sau khi lưu bài; trả trạng thái `processing`, xử lý bằng worker có retry giới hạn/lease, thêm endpoint trạng thái và UI polling có backoff. | Request ngắn và chịu lỗi provider tốt hơn. Cần giữ nguyên request ID/idempotency để tránh chấm hoặc lưu trùng; chỉ nên làm khi đo được latency/timeout đáng kể vì thêm queue và vận hành worker. |
| Trung bình | Bản nháp tự lưu mỗi 650 ms và dùng revision; nếu một tài khoản chỉnh cùng đề ở nhiều tab/thiết bị, một lần lưu có thể nhận 409. | Thêm hướng dẫn xử lý xung đột: giữ bản local, tải bản server để so sánh và cho học viên chọn khôi phục/ghi đè có xác nhận. | Tránh mất nội dung khi có phiên chỉnh sửa cạnh tranh; không tự ghi đè âm thầm. Cần cân nhắc dữ liệu riêng tư và thời hạn giữ bản nháp. |
| Cao cho độ tin cậy | Test Writing hiện tập trung vào API tạo embedding; các nhánh nộp bài, parser DOCX và publish chưa có test tương ứng trong bộ test Writing đang thấy. | Bổ sung test cho DOCX sai/cận giới hạn, parser định dạng, phân quyền API, hai request cùng ID, retry sau `failed`, version conflict và kiểm tra quote/feedback. Thêm một smoke test staging với MongoDB/AI giả lập. | Phát hiện lỗi trước khi triển khai. Giữ test provider thật tách khỏi CI để tránh chi phí và tính không ổn định. |
| Trung bình | Admin gửi cùng DOCX một lần để xem trước và gửi lại để lưu; server đọc và phân tích lại tệp ở cả hai lượt. | Sau preview, lưu kết quả parse tạm phía server và trả token ngắn hạn gắn với admin, ngôn ngữ và hash file; thao tác lưu dùng token đó, có hạn dùng và chỉ dùng đúng một lần. | Giảm upload/parse lặp. Không nên tin payload parse từ trình duyệt hoặc cho token dùng lại giữa tài khoản/ngôn ngữ. |
| Trung bình | Duyệt nhiều nhận xét gọi API tuần tự từng mục; mỗi quy tắc lại có bước tạo embedding riêng. | Thêm API batch có giới hạn số mục/concurrency, trả kết quả riêng từng mục để admin chỉ thử lại mục lỗi. | Giảm số lượt round-trip và thời gian chờ. Vẫn cần chống ghi trùng, giới hạn tốc độ embedding và giữ thông tin lỗi từng quy tắc. |
| Trung bình | Khi tìm quy tắc lỗi hoặc chưa có kết quả, luồng chấm vẫn có thể trả phản hồi AI không dẫn nguồn; đây là fallback có chủ đích nhưng hiện khó đo tỷ lệ xảy ra. | Ghi metrics/tracing cho thời gian từng bước, lỗi AI, tỷ lệ vector-search rỗng/lỗi, retries và trạng thái cuối; không ghi nội dung bài, token hay thông tin nhạy cảm vào log. | Giúp biết nên tối ưu model, vector index hay mạng trước khi đổi thuật toán; hỗ trợ theo dõi chi phí và chất lượng sau phát hành. |
| Thấp / dọn dẹp | `lib/writing/type.ts` trùng một phần với `types.ts` và có tập category cũ hơn; `assess.ts` cũng thực hiện bước grounding trong khi có helper riêng `explain-issue.ts`. | Xác nhận import/runtime use rồi chọn một nguồn type và một luồng grounding chuẩn; xóa phần dư trong một thay đổi riêng có test. | Giảm nguy cơ hai định nghĩa/luồng phát triển lệch nhau. Không xóa chỉ dựa trên tên file; trước hết xác nhận không có import động hoặc người dùng ngoài luồng hiện tại. |

**Thứ tự thực hiện gợi ý:** (1) thêm test và đo latency/tỷ lệ lỗi, (2) lưu nháp để tránh mất bài, (3) tối ưu import/duyệt theo số liệu, (4) chuyển sang job nền nếu timeout, tải hoặc chi phí chờ đồng bộ trở thành vấn đề thực tế.

## Kiểm tra

- `npm run test:writing`: 9/9 test pass.
- `npm run typecheck`: pass sau khi sửa tích hợp.
- Chưa xác minh thao tác end-to-end với đăng nhập thật, MongoDB Atlas, AI provider hoặc vector index production.
