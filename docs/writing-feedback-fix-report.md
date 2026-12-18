# Báo cáo sửa lỗi Writing AI Feedback

## 1. Root cause

- **Đã xác nhận trong source:** `ActivityEditor` đổi trạng thái editable bằng `editor.setEditable(!readOnly)`. Mặc định của Tiptap là phát `update`, khiến Writing nhận một `onChange` không tương ứng với việc sửa nội dung. Handler cũ xóa revision và request ID vô điều kiện, nên feedback vừa nhận có thể biến mất khi `busy` trở về `false`; thay đổi chỉ định dạng cũng làm mất feedback.
- **Đã xác nhận trong source:** state và draft trong `WritingWorkspace` không được cô lập theo prompt ID nếu component được tái sử dụng khi điều hướng.
- Route submission có hai lần `revision.set()`/`attempt.save()` sau assessment. Lần lưu thứ hai là dư thừa và tạo thêm một điểm lỗi persistence. Đây là vấn đề code đã xác nhận, nhưng không chứng minh nguyên nhân của response `feedback: []` trước đây.
- **Chưa xác định:** response rỗng cụ thể đã nêu trong audit dùng `revisionId` khác với log AI có feedback. Không có bằng chứng runtime cùng `requestId` để kết luận response đó đã được sửa bởi thay đổi này.

## 2. Changes implemented

- `ActivityEditor` gọi `setEditable(!readOnly, false)`. Đồng bộ `setContent(..., { emitUpdate: false })` được giữ nguyên.
- Writing tiếp tục lưu cả plain text và HTML để autosave. Chỉ xóa revision, request ID và lỗi khi plain text dùng cho assessment thực sự thay đổi; sửa định dạng vẫn cập nhật HTML và autosave.
- `WritingWorkspace` được cô lập bằng React `key` theo prompt ID. Khi chuyển đề, draft/state được khởi tạo lại; response bất đồng bộ của instance cũ không thể cập nhật state của instance mới.
- Empty feedback của assessment đã hoàn tất hiển thị đúng câu trung tính: “Chưa có nhận xét AI cho lần kiểm tra này.” Trạng thái `processing` và `failed` vẫn có UI riêng.
- Route giữ bước tạo/lưu ban đầu ở trạng thái `processing`, sau assessment chỉ lưu completed một lần, rồi trả về revision trong attempt có đúng `requestId`. Giữ nguyên xử lý `VersionError`, phục hồi lỗi thành `failed` và idempotent replay.
- Diagnostic logging development-only và metadata-only được giữ lại; không log bài viết, token hay API key.
- Không đổi Mongoose schema, AI provider, Hybrid RAG, embedding model hoặc vector index.

## 3. Files changed

- `components/admin/activities/activity-editor.tsx`
- `components/skills/WritingWorkspace.tsx`
- `app/api/skills/writing/[id]/submissions/route.ts`
- `tests/writing-feedback-fixtures.ts`
- `tests/writing-feedback-assessment.test.ts`
- `tests/writing-feedback-route.test.ts`
- `tests/writing-feedback-serialization.test.ts`
- `package.json` — thêm các regression tests vào `test:writing`.
- `docs/writing-feedback-fix-report.md`

`ActivityEditor` còn được dùng bởi `components/admin/activities/activity-form.tsx`. Đã kiểm tra call site: form quản trị dùng editor editable mặc định; thay đổi chỉ tắt event update tổng hợp khi đổi `readOnly`, không thay đổi thao tác nhập hoặc lưu bài quản trị. Chưa có automated UI test riêng cho form này.

## 4. Before / After behavior

| Tình huống | Trước | Sau |
|---|---|---|
| `busy` chuyển về false | `setEditable` có thể phát update và xóa feedback | Toggle editable không phát update |
| Chỉ đổi định dạng | Xóa revision/request ID và feedback | Cập nhật HTML, tiếp tục autosave, giữ feedback |
| Plain text thay đổi | Xóa feedback (đúng mục đích nhưng không phân biệt format) | Xóa revision/request ID/error đúng khi text đổi |
| Chuyển prompt | State/draft cũ có thể còn trong cùng instance | Instance mới được tạo theo prompt ID |
| Completed với feedback rỗng | Có thể bị hiểu là AI xác nhận không có lỗi | Hiển thị thông báo trung tính |
| Lưu completed | Ghi cùng kết quả hai lần | Một lần lưu, tìm revision theo đúng request ID và trả revision đó |

## 5. Automated test results

- `npm run test:writing` — **PASS, 14/14**.
  - Assessment dùng mocked AI: sáu sửa lỗi qua validation và giữ lại qua semantic verification khi verdict là `uncertain`.
  - Submission route dùng mocked models/assessment: API trả đủ sáu feedback, chỉ có một lần save completed; retry cùng `requestId` trả lại revision mà không tạo attempt hoặc gọi assessment lần nữa.
  - Mock `VersionError` vẫn trả `409`; lỗi assessment vẫn phục hồi revision về `failed`.
  - Mongoose document được validate và serialize offline; test xác nhận anchor, replacement, explanation và references còn nguyên.
  - Các Writing tests hiện có tiếp tục đạt.
- `npm run typecheck` — **PASS**.
- ESLint các file source và test đã đổi — **PASS**.

**Giới hạn:** route test dùng persistence mock, không kết nối MongoDB. Mongoose schema validation/JSON serialization được kiểm tra trên document trong bộ nhớ; chưa chạy integration test đọc lại document từ MongoDB thật. Không dùng production database.

## 6. Browser verification results

- **NOT TESTED — chưa xác minh browser end-to-end.** Đã thử trang local `http://localhost:3002/skills/writing/<id>` với API mock qua browser. Trang vẫn ở “Đang tải đề bài…”, request prompt bị `401`/`ERR_ABORTED`, và browser không thực thi request mock cho route Writing. Không có phiên đăng nhập thử nghiệm được cung cấp. Vì vậy không thể xác nhận trong browser chuỗi Detection → API → React state → `FeedbackList`, reload thật hoặc các thao tác editor.
- Đã kiểm tra trực tiếp call site của editor quản trị như mô tả ở mục 3, nhưng đây không thay thế browser regression test.
- Các test tự động xác nhận backend mock dùng cùng một `requestId` cho response và idempotent replay; đây không phải bằng chứng runtime cho request rỗng đã được báo cáo.

## 7. Regression risks

- Feedback được giữ lại khi HTML đổi nhưng text không đổi vì assessment hiện dùng plain text. Nếu sau này assessment dùng HTML, khóa invalidation phải được cập nhật.
- Save test không mô phỏng MongoDB thật; optimistic concurrency được kiểm tra bằng mock `VersionError`.
- Chưa có test React DOM/browser tự động cho toggle editable, formatting-only edit, prompt transition và reload UI.
- Form quản trị dùng chung `ActivityEditor` được rà soát tại call site nhưng chưa chạy kiểm thử browser riêng.

## 8. Remaining issues

- Chưa đối chiếu được `requestId` của response rỗng với log Detection/Validation/Verification/Persistence/Serialization của cùng request. Không tuyên bố response đó hoặc cơ chế completed-idempotent replay có feedback rỗng đã được giải quyết.
- Cần chạy browser test có đăng nhập thử nghiệm và backend/database cô lập, rồi đối chiếu cùng `requestId` trên toàn luồng.
- Cần cân nhắc bổ sung UI test infrastructure nếu muốn tự động hóa các regression React/Tiptap thay vì chỉ kiểm thử browser thủ công.

## 9. Rollback instructions

- Nếu thay đổi chưa commit, hoàn tác riêng các hunk của bản sửa trong file đã liệt kê ở mục 3 và xóa ba test mới cùng fixture/report nếu không cần. Không dùng `git restore` cho toàn bộ file: workspace đang có các thay đổi chưa commit từ công việc trước.
- Nếu đã commit thành một commit riêng, dùng `git revert <commit-hash>`. Không revert các thay đổi audit/logging hoặc thay đổi Writing khác không thuộc commit này.
