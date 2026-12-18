# Writing AI V4 — Audit và sửa lỗi

## Kết luận

**Nguyên nhân chính xác của incident trước: UNVERIFIED.** Runtime trace được cung cấp chỉ có thống kê theo request, chưa có `feedbackId` và các trường tương ứng ở Detection, Normalization, Validation, Consolidation, Retrieval, Verification và Final. Vì vậy chưa thể kết luận riêng lỗi `She go` bị bỏ ở Detection, bị loại ở Validation hay bị Verification từ chối. Các kiểm thử mock không thay thế được bằng chứng từ live provider.

Audit source xác nhận `assessWriting` nối đủ pipeline: sentence-aware Detection → Normalization → Strict Validation → Consolidation → Hybrid Retrieval → Batched Verification → Final Feedback. Detection chỉ gọi một lần và nhận cả bài viết lẫn danh sách câu. Coverage do LLM báo cáo được ghi nhận để chẩn đoán, không dùng để suy ra rằng câu không có lỗi.

## Phát hiện và sửa

| Mức | Phát hiện | Kết quả |
|---|---|---|
| P1 | Correction dựa vào verdict `scope: pass` do verifier trả về; backend trước đây chỉ kiểm tra anchor/simulation. Một anchor bao trùm cả câu cùng replacement chỉ là một từ có thể làm mất chủ ngữ, bổ ngữ hoặc ngữ cảnh. | Thêm kiểm tra scope độc lập trên anchor gốc và câu sau thay thế. Correction bao trùm cả câu hoặc anchor dài nhưng làm mất phần lớn token theo thứ tự được đánh dấu `unsafe`; replacement và references không được hiển thị như đáp án đáng tin cậy. |
| P1 | `uncertain` và verifier unavailable giữ correction nhưng không có trạng thái riêng, khiến UI hiển thị giống correction đã được xác nhận. | Thêm trạng thái tùy chọn `verified`, `unverified`, `unsafe`; UI hiển thị nhãn và ẩn replacement khi `unsafe`. Field Mongoose là tùy chọn, tương thích dữ liệu cũ; không cần migration collection/index. |
| P2 | References chỉ được gắn ở nhánh `confirmed`; verdict correction và relevance của reference bị trộn vào một quyết định. | Xác minh references độc lập theo đúng `entryId`, `version`, `verdict: relevant`. References hợp lệ có thể được giữ cùng correction `unverified`; không gắn references cho correction `revised`, `rejected` hoặc `unsafe`. Reference sai identity/version hoặc không relevant không được lưu. |
| P2 | Log trước đây không đủ chi tiết để theo dõi `errorCode`, correction hoặc reference qua từng feedback. | Thêm log theo `requestId` và `feedbackId` xuyên suốt các stage, kèm rejection/reference reason codes, provider/model, usage, latency và các bộ đếm. Nội dung câu chỉ log khi `NODE_ENV=development` **và** `WRITING_AI_DEBUG_CONTENT=true`. Không log toàn bài, raw payload hoặc API key. |
| P2 | Chưa có automated test chứng minh provider thật trong gateway chọn route độc lập khi hai assessment chạy đồng thời. | Thêm test gọi `createAIProvider` với `fetch` mock: xác nhận hai request đồng thời chọn model riêng và preferred-provider failure fallback sang provider free-tier đã cấu hình. Không gọi mạng/provider thật. |
| P3 | Không thể xác định nguồn `errorCode: null` trong trace cũ. | Log giá trị qua Detection → Normalization → Validation → Consolidation → Retrieval → Verification → Final. Khi revision cùng category nhưng verifier không trả code, giữ code taxonomy hợp lệ ban đầu; nếu category đổi và không có code hợp lệ mới thì để trống, không đoán. |

### Phạm vi audit provider

Writing gọi `lib/ai/provider.ts`; `lib/ai/core/gateway.ts` chỉ có khai báo `aiGateway` và không được Writing sử dụng. Cross-model verification hiện tạo environment object riêng cho request, không sửa `process.env`. Test provider mock xác nhận routing song song và fallback, nhưng **không** xác nhận quota/tính hợp lệ của credential trên tài khoản thật.

## Kiến trúc trước / sau

**Trước:** một lần Detection và tối đa một lần batched Verification; các bước normalize/validate nghiêm ngặt; metadata/vector retrieval bổ sung knowledge; aggregate logs theo request. Verdict `uncertain` giữ correction nhưng không thể hiện trạng thái; scope của correction phụ thuộc nhiều vào phản hồi LLM; retrieval/reference counts không cho biết chính xác lý do từng feedback mất citation.

**Sau:** giữ nguyên số lần gọi LLM và thứ tự pipeline. Mỗi raw feedback nhận trace ID ổn định từ lúc Detection; khi hợp lệ, ID đó trở thành `feedbackId` dùng ở các stage tiếp theo. Retrieval ghi số metadata/vector reference và status theo từng feedback. Verification ghi verdict, reason code, revision và kết quả kiểm tra scope. Feedback `uncertain` hoặc verifier unavailable vẫn được giữ dưới trạng thái `unverified` nếu scope an toàn; scope không an toàn giữ cảnh báo nhưng ẩn replacement. Không có KB/reference không phải lý do để loại feedback.

## Contract, normalization và rejection

- Detection contract sentence-aware hiện có tiếp tục yêu cầu `sentenceId`, quote, occurrence, category, replacement hoặc fields riêng cho `style_suggestion`/`prompt_requirement`; input vẫn gồm toàn văn, câu đã tách, taxonomy và coverage.
- Normalization tiếp tục chuẩn hóa kind/category aliases, enum casing, explanation, errorCode theo taxonomy, và resolve quote/occurrence/anchor trên nguyên văn. Không sửa source text hoặc tự tạo quote/replacement. Sentence ID sai, quote không khớp hoặc occurrence mơ hồ tiếp tục bị loại theo Strict Validation.
- Rejection codes hiện có gồm `MALFORMED_FEEDBACK`, `UNKNOWN_KIND`, `INVALID_FIELD_TYPE`, `FIELD_TOO_LONG`, `MISSING_EXPLANATION`, `INVALID_SENTENCE_ID`, `QUOTE_NOT_FOUND`, `AMBIGUOUS_OCCURRENCE`, `INVALID_OCCURRENCE`, `MISSING_QUOTE`, `INVALID_CATEGORY`, `MISSING_REPLACEMENT`, `INVALID_REPLACEMENT`, `INVALID_SEVERITY`, `INVALID_CRITERION`, `MISSING_SUGGESTION`, `UNEXPECTED_FIELD`.
- Scope diagnostics gồm `MISSING_CORRECTION_ANCHOR`, `CORRECTION_ANCHOR_MISMATCH`, `CORRECTION_CONTEXT_CHANGED`, `WHOLE_SENTENCE_CONTEXT_LOSS`, `CORRECTION_ANCHOR_CONTEXT_LOSS`. Kiểm tra token LCS chỉ là guard bảo toàn scope, không phải grammar parser hay bằng chứng ngữ nghĩa.
- Reference diagnostics phân biệt `REFERENCE_NOT_CITED`, `REFERENCE_VERDICT_MISSING`, `ENTRY_ID_MISMATCH`, `VERSION_MISMATCH`, `HALLUCINATED_ENTRY_ID`, `HALLUCINATED_VERSION`, `REFERENCE_IRRELEVANT`, `VERIFICATION_MISSING` và `VERIFICATION_SENTENCE_MISMATCH`.
- `rejected` chỉ được xử lý khi có reason code được cho phép, reason cụ thể và evidence quote thực sự tồn tại trong câu, chứa anchor. `NO_KB_REFERENCE` không thuộc tập reason hợp lệ và không thể tự làm feedback bị loại. Reason code do LLM trả về không được xem là bằng chứng độc lập.

## Files thay đổi trong lần triển khai này

- `lib/writing/assess.ts` — trace ID, stage/per-feedback diagnostics, latency/token usage, trạng thái fallback.
- `lib/writing/verify-feedback.ts` — backend correction-scope guard, verdict/reference diagnostics, trạng thái verified/unverified/unsafe, giữ reference độc lập, preserve errorCode khi revision cùng category.
- `lib/writing/feedback-validator.ts` — nhận ID trace do orchestrator cấp.
- `lib/writing/rule-search.ts` — gắn `requestId`/`feedbackId` vào log metadata/vector hiện có; không đổi index, model hoặc threshold.
- `lib/writing/types.ts`, `src/models/writing/schemas.ts` — field verification status tùy chọn.
- `components/skills/WritingWorkspace.tsx` — badge trạng thái và ẩn replacement của correction unsafe.
- `tests/writing-feedback-assessment.test.ts`, `tests/writing-feedback-serialization.test.ts`, `tests/writing-provider-routing.test.ts` — regression và mocked provider routing.
- `package.json` — thêm provider-routing test vào `test:writing`.
- `components/admin/skills/writing-admin.tsx` — xóa một dòng whitespace tồn tại từ trước để `git diff --check` sạch.
- `docs/WRITING-AI-V4-AUDIT-AND-FIX.md` — báo cáo này.

Các file còn dirty trong worktree đã có thay đổi từ trước và không thuộc danh sách triển khai ở trên.

## Regression test results

`npm run test:writing`: **75 PASS / 0 FAIL**. Bộ test gồm:

- KB đủ rules, một rule, rỗng; vector dưới threshold; embedding failure; vector unavailable.
- Normalization category/errorCode/anchor; malformed feedback không làm mất item hợp lệ; sai sentence ID, quote lặp, Unicode/tiếng Pháp; coverage không bù lỗi detector chưa trả.
- Verdict uncertain, grounded rejection, `NO_KB_REFERENCE`, identity/version reference mismatch và hallucinated references.
- Anchor toàn câu hoặc anchor dài làm mất nội dung; multiword correction và deletion; contextual revision; giới hạn 20 feedback; bài đúng không bị ép sinh lỗi.
- Reference relevant được tách khỏi verdict correction; errorCode giữ/loại theo category của revision.
- Request-scoped provider concurrency và free-provider fallback bằng fetch mock; persistence serialization của verification status; log redaction và debug opt-in.

Kiểm thử trên chỉ xác nhận hành vi với fixture/mock. Nếu detector fixture chỉ chứa một lỗi, pipeline không tự suy diễn thêm hai lỗi; normalization và RAG không thể phục hồi lỗi Detection chưa phát hiện.

Các lệnh:

| Lệnh | Kết quả |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npm run test:writing` | PASS — 75/75 |
| Targeted `npx eslint` trên modules/UI/tests đã sửa | PASS — 0 lỗi, 0 cảnh báo |
| `git diff --check` | PASS |

## Token, latency và kiểm thử live

- LLM calls mặc định không tăng: tối đa **1 Detection + 1 batched Verification** như trước. Không đổi prompt contract trong lần sửa này, không thêm provider hoặc paid path; chi phí token dự kiến tăng **0**.
- Scope check là local; chỉ dùng token-LCS cho anchor rộng/toàn câu. Với giới hạn bài 6.000 ký tự, bộ nhớ LCS dùng hai hàng; độ trễ thực tế chưa benchmark trên production. Stage logs mới ghi latency/usage thực tế nếu provider cung cấp.
- **Live provider A–F: NOT RUN.** Không xác thực được quota free-tier của tài khoản; không gọi live LLM và không dùng mocked test để kết luận detector thực tế tìm đủ ba lỗi.
- **NLP local POC: NOT RUN.** Máy có Python 3.9.6 nhưng thiếu `spacy`, `stanza`, `language-tool-python`; Java executable tồn tại nhưng không có Java Runtime; `languagetool` CLI cũng không có. Không cài package/model, không giả lập kết quả NLP. Chưa tích hợp LanguageTool.

## Giới hạn còn lại

1. Detection vẫn là xác suất của pre-trained LLM. Chỉ live provider test trên cùng input/request mới xác nhận liệu `I has`, `She go`, `eatting` được phát hiện đủ.
2. `verified` nghĩa là verifier LLM xác nhận và backend scope guard vượt qua; không phải chứng minh hình thức về ngữ pháp. Scope guard bảo vệ nội dung bị cắt/anchor quá rộng, nhưng không phát hiện mọi lỗi ngữ nghĩa của replacement ngắn, ví dụ lựa chọn giữa participle/adverb tùy ngữ cảnh.
3. Heuristic LCS có thể gắn `unsafe` cho một số rewrite câu rộng hợp lệ; cần live review và NLP POC trước khi cân nhắc nới guard.
4. Khi revision đổi category nhưng không có errorCode hợp lệ mới, `errorCode` vẫn `null`; metadata lookup có thể bị skip. Vector retrieval và feedback vẫn chạy độc lập. Log mới xác định được chính xác stage làm mất code trong request kế tiếp.
5. Root cause của request incident cũ vẫn **UNVERIFIED** vì log lịch sử không có trace per-feedback đủ chi tiết.

## Rollback

- Khi cần ngừng ghi nội dung debug, bỏ `WRITING_AI_DEBUG_CONTENT` hoặc đặt giá trị khác `true`; nội dung chỉ được log khi đồng thời ở development.
- Rollback code bằng revert commit triển khai này, không dùng `git checkout`/`reset` trên toàn bộ worktree vì repository đang chứa các thay đổi Writing khác từ trước.
- Trường `verificationStatus` là optional và dữ liệu cũ không cần migrate. Nếu rollback UI/schema, không xóa dữ liệu feedback đã persisted; field không còn được đọc sẽ được xem như metadata dư, không ảnh hưởng anchor/revision.
- Không cần rollback MongoDB index, embedding model, vector threshold hay provider configuration; các phần đó không thay đổi.
