# Triển khai Writing AI: Independent Detection và Hybrid RAG

**Ngày:** 2026-12-04
**Trạng thái:** Đã triển khai và kiểm tra bằng mocked regression tests. Không chạy live-provider test.

## Architecture trước / sau

### Trước

```text
Một LLM call (detection)
  -> strict validation trực tiếp trên từng output
  -> tối đa 6 RAG lookups
  -> verifier có thể reject dù retrieval rỗng
  -> lưu feedback
```

Detection chỉ trả về một mảng không gắn sentence; code không thể biết câu nào đã được xem và không thể tìm lỗi bị bỏ sót. Category phải trùng chính xác enum. Quote được dò trên toàn bài; thiếu occurrence với quote lặp sẽ bị loại. `rejected` từ verifier có thể xóa feedback mà không cần bằng chứng từ bài viết.

### Sau

```text
Tách câu gốc bằng Intl.Segmenter (en/fr), gán sentenceId và UTF-16 offsets
  -> một LLM detection call: toàn bài + sentence map + JSON contract + coverage
  -> normalize từng feedback riêng
  -> strict validation từng feedback và resolve anchor trong sentenceId
  -> metadata + vector lookup từng feedback hợp lệ
  -> tối đa một batched verification call:
       kiểm correction độc lập với KB
       kiểm reference độc lập với correction
  -> chỉ gắn reference đúng ID/version và được xác nhận relevant
  -> chỉ xóa rejection có reasonCode, lý do cụ thể và evidence quote khớp câu gốc
  -> trả feedback còn lại, kể cả khi RAG/verifier unavailable
```

Coverage do LLM báo cáo chỉ phục vụ chẩn đoán; không được dùng để kết luận câu không có lỗi hoặc để tự sinh feedback còn thiếu. Nếu detector chỉ trả một trong ba lỗi, hệ thống chỉ trả lỗi đó; normalization và RAG không được mô tả là có thể tự phục hồi lỗi chưa từng được phát hiện.

## Thay đổi đã triển khai

- Thêm sentence-aware preprocessing cho tiếng Anh/Pháp bằng `Intl.Segmenter`. Mỗi câu có `sentenceId`, `start`, `end`, `text`; offsets dùng nguyên văn bài gốc và tương thích với JavaScript/Mongoose anchor offsets.
- Thay prompt detection bằng contract JSON dùng chung cho Groq/Gemini JSON mode hiện tại. Contract tách rõ `language_error`, `style_suggestion`, `prompt_requirement`; yêu cầu kiểm tra từng câu, toàn bài, ngữ cảnh liên câu, coherence và assignment criteria.
- Detection truyền toàn bài cùng sentence map trong **một** call thông thường. Coverage có `sentenceId`, `inspected`, `findingCount`; kết quả coverage không ảnh hưởng validation hay số feedback.
- Kiểm tra envelope JSON tại local nhưng xử lý từng feedback độc lập: record hỏng không làm mất các record còn hợp lệ. Giới hạn tối đa 20 feedback, dành một slot nếu hệ thống thêm word-limit finding.
- Thêm normalization có giới hạn cho category/kind/severity/errorCode, trim/type/length checks, sentenceId và occurrence. Chỉ bỏ errorCode không hợp taxonomy; không tự tạo quote/replacement. SentenceId/quote được resolve theo câu trước, occurrence chỉ được suy ra khi kết quả là duy nhất.
- Giữ strict validation cho category, severity, criterion, explanation, quote và correction; anchor được tính lại từ substring chính xác trong bài gốc.
- RAG chạy cho từng language/style feedback có anchor, tìm metadata theo errorCode và giữ vector search/threshold hiện tại. Kết quả được gắn nguồn metadata/vector để observability; lỗi retrieval không xóa feedback. Metadata match đã tìm được vẫn còn khi embedding/vector search lỗi.
- Verification dùng tối đa một call theo batch. Correction verdict và reference relevance là hai trường riêng. `rejected` chỉ được áp dụng khi sentenceId khớp, reasonCode thuộc allowlist, lý do đủ cụ thể và evidence quote tồn tại nguyên văn trong câu, bao gồm quote đang đánh giá. `NO_KB_REFERENCE`, verdict malformed, verdict không rõ hoặc provider failure không xóa feedback.
- Reference chỉ được đính kèm khi identity/version khớp một candidate retrieval thực tế và verifier đánh dấu relevant. Không tạo ID/version từ output LLM.
- Thêm development-only logs, cùng `requestId`, cho preprocessing, detection, normalization, validation, retrieval, verification và final output. Log chỉ chứa counts, reason codes, provider usage nếu có, latency và error names; không log bài viết, raw AI payload, API key hay thông tin cá nhân.
- Không đổi AI provider/config, MongoDB schema, vector index, embedding model, vector threshold, UI, submission persistence, idempotency hoặc DOCX ingestion.

## Detection contract

Detection trả một JSON object:

```json
{
  "feedback": [
    {
      "kind": "language_error",
      "sentenceId": "s1",
      "category": "grammar",
      "errorCode": "GRAM_SVA",
      "quote": "<exact source substring>",
      "occurrence": 0,
      "replacement": "<minimal correction>",
      "severity": "minor",
      "explanationVi": "<reason in Vietnamese>"
    },
    {
      "kind": "style_suggestion",
      "sentenceId": "s1",
      "quote": "<exact source substring>",
      "occurrence": 0,
      "suggestionVi": "<suggestion>",
      "explanationVi": "<reason in Vietnamese>"
    },
    {
      "kind": "prompt_requirement",
      "sentenceId": null,
      "criterionId": "<criterion id>",
      "severity": "major",
      "suggestionVi": "<suggestion>",
      "explanationVi": "<reason in Vietnamese>"
    }
  ],
  "coverage": [
    { "sentenceId": "s1", "inspected": true, "findingCount": 1 }
  ]
}
```

Provider vẫn dùng Groq `json_object` và Gemini `application/json`, sau đó validate output tại local. Không bật JSON Schema mode vì chưa xác minh hỗ trợ đồng nhất của provider/model đang cấu hình. Provider fallback và free-tier-only policy không bị thay đổi.

## Normalization và strict validation

### Quy tắc normalization

- Canonicalize kind/category/severity không phân biệt hoa thường; hỗ trợ alias phổ biến như `grammar_error`, `spelling_error`, `structure`, `vocab`, `language-error`.
- Chuẩn hóa errorCode sang dạng uppercase underscore; chỉ giữ code có trong taxonomy và phù hợp category. Code sai/không rõ bị bỏ riêng, không làm mất correction còn hợp lệ.
- Trim trường chuỗi và áp dụng giới hạn độ dài. Không sửa text nguồn hoặc Unicode-normalize quote.
- SentenceId hợp lệ sẽ giới hạn quote search trong câu đó. SentenceId không hợp lệ bị reject, không fallback dò một câu khác.
- Nếu sentenceId thiếu, chỉ resolve khi quote/occurrence xác định được đúng một vị trí. Quote lặp không có đủ thông tin bị reject.
- Occurrence được tính trong phạm vi sentenceId; anchor offsets được tạo từ vị trí substring nguyên văn trong bài.
- Không bịa quote, replacement, criterion hoặc reference.

### Validation rejection codes

Các code đang dùng: `MALFORMED_FEEDBACK`, `UNKNOWN_KIND`, `INVALID_FIELD_TYPE`, `FIELD_TOO_LONG`, `MISSING_EXPLANATION`, `INVALID_SENTENCE_ID`, `QUOTE_NOT_FOUND`, `AMBIGUOUS_OCCURRENCE`, `INVALID_OCCURRENCE`, `MISSING_QUOTE`, `INVALID_CATEGORY`, `MISSING_REPLACEMENT`, `INVALID_REPLACEMENT`, `INVALID_SEVERITY`, `INVALID_CRITERION`, `MISSING_SUGGESTION`, `UNEXPECTED_FIELD`.

Log phát rejection theo tổng số và map code → count, cùng `requestId`; khi cần phân biệt field, key có dạng `INVALID_FIELD_TYPE:category`. Không ghi giá trị nội dung bị loại. ErrorCode không hợp lệ được đếm riêng trong `normalizationWarningCounts`.

## Verification policy

| Verdict | Kết quả |
|---|---|
| `confirmed` | Giữ correction. Chỉ đính kèm references mà candidate identity/version khớp và verifier đánh dấu `relevant`. |
| `uncertain` | Giữ correction ban đầu; reference vẫn chỉ được thêm nếu được xác minh độc lập. |
| `rejected` có căn cứ | Chỉ loại nếu sentenceId khớp, reasonCode hợp lệ, reason cụ thể, evidence quote là substring nguyên văn của câu và bao gồm quote đang xét. |
| `rejected` thiếu căn cứ / malformed | Giữ feedback như chưa xác minh; ghi count `rejectedWithoutEvidence` và `REJECTED_WITHOUT_GROUNDED_EVIDENCE`. |
| Verifier unavailable | Giữ feedback; không gắn reference chưa được xác minh. |

ReasonCode không được xem là bằng chứng tự thân. Hiện không lưu trạng thái verification riêng trong MongoDB/UI; feedback giữ nguyên nếu chưa xác minh, tránh schema change ngoài phạm vi.

## Files changed

- `lib/writing/assess.ts` — orchestration, correlation logging, RAG fallback và verification.
- `lib/writing/preprocess.ts` — sentence segmentation và vị trí gốc.
- `lib/writing/detection-contract.ts` — output envelope, prompt contract và feedback cap.
- `lib/writing/feedback-normalizer.ts` — normalization, sentence/quote/occurrence resolution và rejection codes.
- `lib/writing/feedback-validator.ts` — strict typed validation.
- `lib/writing/verify-feedback.ts` — verification schema, evidence policy, reference verification.
- `lib/writing/error-taxonomy.ts` — chuẩn hóa và validate taxonomy code.
- `lib/writing/rule-search.ts` — đánh dấu nguồn metadata/vector cho từng reference; giữ nguyên index, embedding model và threshold.
- `tests/writing-feedback-assessment.test.ts` — deterministic mocked pipeline regressions.
- `tests/writing-feedback-fixtures.ts` — fixtures riêng cho acceptance sample.
- `tests/writing-rule-search.test.ts` — threshold và metadata fallback khi embedding/vector search lỗi.
- `package.json` — thêm `writing-rule-search.test.ts` vào `test:writing`.
- `docs/writing-independent-detection-implementation.md` — báo cáo này.

Không sửa Frontend Feedback Fix, route submission, persistence schema, idempotency, AI provider/config hoặc DOCX ingestion trong đợt này.

## Regression test results

**`npm run test:writing`: PASS — 44/44 tests.**

Bao gồm:

1. KB nhiều rule.
2. KB chỉ có một rule.
3. KB rỗng.
4. Vector score dưới threshold hiện tại bị loại khỏi references, không loại feedback.
5. Embedding thất bại; metadata references đã lấy được vẫn còn.
6. Vector search unavailable; metadata references đã lấy được vẫn còn.
7. Category/errorCode/enum normalization, exact quote và anchor.
8. Verifier `uncertain`.
9. `rejected` có evidence ngôn ngữ hợp lệ loại đúng một false positive.
10. Input đúng không bị ép tạo language error.

Các trường hợp bổ sung: verifier chỉ nói `NO_KB_REFERENCE`, sentenceId verifier sai, hallucinated reference, feedback malformed cạnh feedback hợp lệ, sentenceId detection sai, quote lặp/occurrence ambiguous, anchor Unicode/tiếng Pháp, sentence segmentation English/French, coherence liên câu, coverage tự khai báo, feedback vượt 20, và word-limit slot.

Acceptance sample `I has a book. She go to school. I like eatting apples.` được kiểm tra với detector mock trả đủ ba correction. Ba lỗi được giữ nguyên trong KB nhiều rule, một rule, rỗng, score thấp, embedding fail và vector unavailable. Một test riêng xác nhận detector chỉ trả một lỗi thì output chỉ chứa lỗi đó; không giả định hệ thống có thể khôi phục hai lỗi chưa được detect.

- `npm run typecheck`: **PASS**.
- Targeted ESLint trên source/tests Writing đã đổi: **PASS, không warning**.
- `git diff --check` toàn workspace: **có một whitespace warning/error có sẵn ngoài phạm vi** tại `components/admin/skills/writing-admin.tsx:283`; file này đã dirty trước triển khai và không bị sửa trong task này.

### Mocked trace (không phải live provider)

Với mock `requestId=11111111-1111-4111-8111-111111111111`, test ghi nhận: 3 sentences; 3 raw/normalized/valid feedback; 0 rejection; 0 metadata/vector refs; 3 no-reference feedback; 3 `uncertain`; 3 final feedback. Mock provider khai báo 280 token ở detection và 290 ở verification; tổng latency quan sát trong process test khoảng 15 ms.

Đây chỉ là kiểm tra correlation/log shape trong mocked runtime. **Không dùng kết quả này để khẳng định Groq/Gemini thực tế phát hiện đủ ba lỗi.** Live provider test chưa chạy. Incident cũ tiếp tục được đánh dấu **UNVERIFIED** vì không có runtime evidence của cùng requestId.

## Token usage và latency

- Luồng bình thường: một detection `generateJSON` và tối đa một batched verification `generateJSON`. Không thêm LLM call cho mỗi feedback. Provider retry/fallback giữ nguyên config.
- Token counts thật được log từ `AIResult.usage` nếu provider trả về. Test mock dùng số 280/290 chỉ để xác nhận observability; không đại diện token tiêu thụ thực tế.
- RAG chạy tối đa cho 20 feedback có anchor, concurrency 2 và cache lookup giống nhau. Vì vậy tối đa 20 embedding requests / 10 batches khi mọi feedback khác nhau. Mỗi embedding request timeout 12 giây; vector aggregate giới hạn 8 giây. Trường hợp xấu lý thuyết có thể gần 200 giây cho retrieval batches, chưa tính database metadata lookup và hai LLM stages. Đây là giới hạn latency cần đo trên deployment thực; số thực tế thường thấp hơn khi có cache, early response hoặc ít feedback.
- Token dùng cho detection tăng vì gửi toàn bài kèm sentence map để có thể trả sentenceId. Không có live measurements hoặc giá/quota provider thực để tính chi phí tiền chính xác. Chế độ free-tier-only được giữ nguyên; quota miễn phí vẫn phụ thuộc provider.

## Limitations còn lại

- LLM có thể bỏ sót lỗi dù prompt yêu cầu kiểm tra từng câu; coverage tự báo cáo không thể chứng minh đã kiểm tra đủ. Nếu detector chỉ trả một lỗi thì hệ thống không tự suy diễn các lỗi còn lại.
- Không chạy live-provider acceptance test, nên chưa xác nhận model/provider đang cấu hình thật có trả đủ ba corrections hay tuân thủ contract ổn định.
- Incident requestId/raw response/runtime logs chưa có; Detection, Validation hay Verification là nguyên nhân thực tế vẫn **UNVERIFIED**.
- Full retrieval cho tối đa 20 feedback có thể tăng latency/quota; cần đo staging trước khi thay đổi concurrency hoặc giới hạn.
- ReasonVi của verifier chỉ dùng để quyết định nội bộ sau khi qua kiểm tra quote/reasonCode; trạng thái chưa xác minh không được persist riêng vì không cần schema change cho yêu cầu này.

## Rollback instructions

Hoàn tác riêng các thay đổi của implementation này; không revert toàn workspace vì trước đó đã có thay đổi chưa commit.

1. Khôi phục phần thay đổi trong `lib/writing/assess.ts`, `lib/writing/rule-search.ts`, `lib/writing/error-taxonomy.ts`, `package.json`, `tests/writing-feedback-assessment.test.ts`, `tests/writing-feedback-fixtures.ts`, và `tests/writing-rule-search.test.ts` bằng cách revert đúng các hunk thuộc task này.
2. Xóa các module mới `lib/writing/preprocess.ts`, `lib/writing/detection-contract.ts`, `lib/writing/feedback-normalizer.ts`, `lib/writing/feedback-validator.ts`, `lib/writing/verify-feedback.ts`, cùng report implementation này nếu rollback đầy đủ được yêu cầu.
3. Không rollback `components/skills/WritingWorkspace.tsx`, submission route, schema, persistence hoặc các file admin/import; chúng không thuộc implementation này.
4. Chạy lại `npm run typecheck` và `npm run test:writing` sau rollback.
