# Audit Writing AI: contextual correction và regression tests

**Phạm vi:** Audit source hiện tại, các test liên quan và cấu hình an toàn có thể đọc tại chỗ. Không sửa source, test, business logic hoặc cấu hình trong audit này. Chỉ tạo báo cáo này.

## Tóm tắt

**Finding nghiêm trọng nhất — P1:** `lib/writing/assess.ts` hiện chỉ chứa detection response parser và prompt builder, không export `assessWriting`. Submission route vẫn import và gọi hàm này. Vì vậy typecheck thất bại; các test pipeline không thể chạy qua assessment và đều ném `TypeError`. Đây là lỗi code-path được xác nhận từ source và test, không phải kết luận về request production cụ thể.

**Kết quả kiểm thử tại workspace hiện tại:** `npm run test:writing` có 44 tests, **16 pass / 28 fail**. Trong 28 lỗi, 26 assessment tests dừng ở `assessWriting is not a function`; hai retrieval tests không đạt vì database mock không mô phỏng riêng aggregate metadata và aggregate vector. `npx eslint` trên các file Writing/AI liên quan pass. Typecheck fail. Bộ AI gateway test riêng không chạy được do thiếu `.test-build/provider`.

Không có runtime log hoặc requestId của incident cũ được cung cấp. Nguyên nhân incident cũ vẫn **UNVERIFIED**. Không gọi live provider hoặc browser; các kết quả mocked không chứng minh LLM thực tế có phát hiện đủ correction.

## Findings

### P1 — Assessment orchestration không được export; mọi Writing assessment bị chặn

**Evidence**

- [assess.ts](../lib/writing/assess.ts#L1) hiện định nghĩa detection types/parser và prompt builder ([readDetectionResponse](../lib/writing/assess.ts#L42), [buildDetectionInstructions](../lib/writing/assess.ts#L181)); file không có import/provider call, không có `assessWriting` export và không điều phối segmentation, normalization, validation, retrieval hay verification.
- [submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L4) import `assessWriting` và gọi ở [dòng 118](../app/api/skills/writing/[id]/submissions/route.ts#L118). TypeScript xác nhận import không tồn tại. Nếu đường chạy runtime được bundle, exception sẽ đi vào nhánh lỗi, đánh dấu revision `failed`, xóa feedback và trả HTTP 503 ([dòng 145–160](../app/api/skills/writing/[id]/submissions/route.ts#L145)).
- `npx tsc --noEmit` fail với TS2305 cho route và TS2694/TS2339 cho test; các lỗi implicit `any` trong assessment test phát sinh do kiểu trả về assessment không còn tồn tại.
- `npm run test:writing`: 26 test thuộc `writing-feedback-assessment.test.ts` fail với `TypeError [Error]: assessWriting is not a function`. 16 test còn lại gồm các kiểm tra route/persistence, serialization, rich text, embedding, segmentation/normalizer độc lập và một vector search test.

**Tác động:** Không thể dùng test hoặc code hiện tại để khẳng định flow phát hiện, giữ lại, xác minh hay lưu correction hoạt động. Regression test đã được viết cho flow mong muốn nhưng orchestration thiếu khiến chúng không chạy đến logic đang kiểm tra.

**Phân loại:** P1 — đường assessment Writing bị hỏng trên toàn luồng. Không xếp P0 vì chưa có bằng chứng ảnh hưởng ngoài tính năng Writing hoặc tác động an toàn dữ liệu.

### P2 — Modules mới và mô tả implementation không khớp luồng thực tế

- [detection-contract.ts](../lib/writing/detection-contract.ts#L1), [preprocess.ts](../lib/writing/preprocess.ts#L1), [feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L135), [feedback-validator.ts](../lib/writing/feedback-validator.ts#L22) và [verify-feedback.ts](../lib/writing/verify-feedback.ts#L412) có các hàm riêng, nhưng không có orchestration `assessWriting` để nối chúng vào request.
- `assess.ts` còn chứa một parser/prompt khác thay vì import contract từ `detection-contract.ts`. Hai định nghĩa cùng mục đích có thể lệch nhau; hiện không có integration test nào xác nhận contract thực được gửi tới provider.
- [implementation report](./writing-independent-detection-implementation.md) ghi `npm run test:writing` và typecheck pass, nhưng kết quả hiện tại là 16/44 pass và typecheck fail. Báo cáo đó không còn đại diện cho trạng thái source/test hiện tại.

**Khuyến nghị:** Khôi phục/hoàn tất một orchestration entry point duy nhất, nối các module đã có, rồi chạy lại integration tests và cập nhật implementation report sau khi kiểm chứng.

### P2 — Hai test Hybrid RAG không mô phỏng độc lập metadata và vector queries

- [rule-search.ts](../lib/writing/rule-search.ts#L793) chạy `searchMetadata` và `searchVector` bằng `Promise.allSettled`. Metadata dùng Mongo aggregate ở [dòng 470 trở đi](../lib/writing/rule-search.ts#L470); vector cũng dùng aggregate ở [dòng 569 trở đi](../lib/writing/rule-search.ts#L569).
- Hai case “preserves exact metadata references when embedding generation fails” và “preserves exact metadata references when vector search is unavailable” trong [writing-rule-search.test.ts](../tests/writing-rule-search.test.ts#L83) mock `.find()` để trả metadata, trong khi code thực tế gọi `.aggregate()`. Mock aggregate của test trả rỗng hoặc ném lỗi, nên metadata candidate không được tạo.
- Kết quả là lỗi embedding/vector được ném ra khi không có reference metadata trong mock; hai test fail dù ý định của test là xác nhận metadata fallback. Test về score threshold hiện pass.

**Khuyến nghị:** Sửa fixture test để mô phỏng các pipeline aggregate metadata/vector riêng rẽ; không thay đổi ngưỡng vector. Sau khi orchestration được nối lại, bổ sung assertion rằng retrieval lỗi không xóa feedback hợp lệ.

### P2 — AI gateway regression test không có build prerequisite và không nằm trong test scripts

- [tests/core.test.cjs](../tests/core.test.cjs#L1) require `../.test-build/provider` và `../.test-build/config`.
- Không có `.test-build` trong workspace hiện tại; `node --test tests/core.test.cjs` fail ngay với `MODULE_NOT_FOUND`, chưa chạy test case nào.
- `test:writing` có test Writing/rule-search/route/serialization nhưng không gọi `tests/core.test.cjs`; package không định nghĩa build step hoặc script gateway riêng để tạo `.test-build`.
- Do đó, retry/fallback, Groq/Gemini JSON mode, finish reason truncation/content blocking, usage và free-tier guard của gateway **chưa được regression-tested trong lần audit này**.

**Khuyến nghị:** Hoặc thêm build prerequisite/script rõ ràng cho suite gateway, hoặc viết test trực tiếp trên source với dependency injection hiện có. Đưa test gateway vào pipeline CI phù hợp trước khi dựa vào kết quả.

### P2 — Một normalization test không khớp chính sách quote nguyên văn hiện tại

- [feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L178) cố ý không trim `quote` và `replacement` để bảo toàn nội dung dùng xác định anchor.
- [assessment test](../tests/writing-feedback-assessment.test.ts#L218) đặt quote/replacement có khoảng trắng bao quanh (`" I has "` và `" I have "`) nhưng mong hệ thống tự bỏ khoảng trắng và sinh anchor cho `"I has"`.
- Với normalizer hiện tại, quote có khoảng trắng không xuất hiện nguyên văn trong câu; kết quả sẽ là `QUOTE_NOT_FOUND`, không phải normalization thành anchor mong đợi. Test này hiện bị che bởi lỗi thiếu `assessWriting`, nên chưa có kết quả runtime trực tiếp trong lượt chạy.

**Khuyến nghị:** Chốt contract rõ ràng: nếu cho phép trim khoảng trắng biên từ model thì chỉ trim field của feedback, không đụng source text, sau đó re-resolve substring chính xác; nếu ưu tiên quote tuyệt đối nguyên văn thì sửa fixture/assertion để mong rejection an toàn.

### P2 — Căn cứ loại feedback trong semantic verification mới được kiểm tra hình thức

- [verify-feedback.ts](../lib/writing/verify-feedback.ts#L508) xác nhận `evidenceQuote` là substring của câu và bao gồm quote đang đánh giá, `reasonVi` có độ dài tối thiểu, và `reasonCode` nằm trong allowlist. Khi đủ điều kiện, `rejected` loại feedback ([dòng 570](../lib/writing/verify-feedback.ts#L570)).
- Các kiểm tra trên chứng minh evidence text có nguồn gốc từ câu, nhưng không chứng minh rằng lý do ngôn ngữ do verifier nêu là đúng. LLM vẫn có thể đưa ra một reason hợp lệ về mặt cấu trúc nhưng sai về ngữ nghĩa.
- Không có test trực tiếp cho `applyVerificationResponse` được chạy độc lập; assessment integration tests bị chặn ở missing export.

**Khuyến nghị:** Giữ nguyên fallback khi verdict malformed/unavailable; bổ sung unit tests trực tiếp cho các verdict có/không có bằng chứng và review chính sách mức tin cậy trước khi xem `rejected` là căn cứ loại bỏ. Không dùng `reasonCode` đơn lẻ làm bằng chứng.

### P3 — `git diff --check` phát hiện whitespace ngoài phạm vi audit

`git diff --check` trả exit code 2 vì dòng 283 trong [writing-admin.tsx](../components/admin/skills/writing-admin.tsx#L283) có trailing whitespace. File này đã dirty trong workspace trước khi tạo audit report và không được chỉnh trong task này.

## Trace pipeline theo source hiện tại

| Giai đoạn | Bằng chứng từ source | Kết luận audit |
|---|---|---|
| Detection | Prompt và parser tồn tại trong `assess.ts`, nhưng không có provider call hoặc caller nào nối chúng vào assessment. | Không biết AI đã trả bao nhiêu lỗi; không thể xác định hai correction bị bỏ ở Detection hay sau đó. |
| Sentence preprocessing | `segmentWritingSentences` dùng `Intl.Segmenter` và offsets theo `String.slice` trong [preprocess.ts](../lib/writing/preprocess.ts#L10). Có test segmentation en/fr và Unicode nằm trong assessment test, nhưng integration bị chặn. | Module tồn tại; chưa chứng minh được nó chạy trong submission path. |
| Normalization/validation | Có rejection codes và strict validator trong [feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L5) và [feedback-validator.ts](../lib/writing/feedback-validator.ts#L22). | Không được gọi từ assessment hiện tại; không thể quy lỗi cho validator. |
| Retrieval | Metadata match theo taxonomy/errorCode; vector query giữ threshold mặc định `0.55` ([rule-search.ts](../lib/writing/rule-search.ts#L82), [dòng 678](../lib/writing/rule-search.ts#L678)). Hai retrieval branch chạy độc lập; nếu có reference ở branch còn lại thì giữ lại. Nếu không có reference và branch lỗi, hàm throw ([dòng 871–876](../lib/writing/rule-search.ts#L871)). | Low score làm rỗng references, không tự loại feedback trong module retrieval. Cần assessment caller bắt lỗi để đảm bảo fallback, nhưng caller đang thiếu. |
| Semantic verification | Hàm `applyVerificationResponse` giữ `uncertain`, chỉ loại `rejected` khi qua kiểm tra evidence hình thức; reference ID/version phải khớp candidate và verdict relevant ([verify-feedback.ts](../lib/writing/verify-feedback.ts#L412)). | Module tồn tại nhưng không có caller. Chưa xác minh được chính sách này trong runtime. |
| Final feedback/persistence | Route gọi assessment, lưu `completed`, và có nhánh ghi `failed`/503 khi assessment throw ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L118)). UI hiển thị nhãn dựa trên reference trong [WritingWorkspace.tsx](../components/skills/WritingWorkspace.tsx#L58). | Persistence/idempotency test chạy qua mock và pass; không chứng minh production assessment hoạt động. |

### Câu hỏi về incident trước

1. **Detection có tạo đủ ba lỗi?** Không xác định. Không có raw AI response.
2. **Validation loại bỏ hai lỗi?** Không xác định. Orchestration/validation integration thiếu; không có rejection logs.
3. **Vector score thấp có trực tiếp loại feedback?** Module retrieval chỉ lọc reference dưới threshold hiện tại, nhưng không có caller để xác minh end-to-end.
4. **Không có candidate KB có tự loại feedback?** Source verifier hiện có đường giữ feedback khi không có reference; nhưng chưa được nối vào luồng.
5. **Semantic verification có nhầm thiếu reference thành lỗi?** Prompt ghi không được reject vì thiếu KB; apply layer không có nhánh `NO_KB_REFERENCE` để loại. Tuy nhiên module chưa được gọi.
6. **LLM fallback có hoạt động?** Gateway có provider loop, nhưng Writing assessment hiện không gọi gateway do thiếu `assessWriting`; do đó fallback cho Writing không hoạt động trong source trạng thái này.

Incident cũ tiếp tục được đánh dấu **UNVERIFIED**: không có cùng `requestId`, raw response, stage logs hoặc runtime trace để phân biệt Detection / Validation / Verification. Lỗi export hiện tại là lỗi khác, được xác nhận từ workspace source/test.

## Runtime, requestId và observability

- Submission route nhận `requestId`, dùng làm revision ID và ghi development-only persistence logs ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L58)).
- Generic provider logs task/provider/model/attempt/duration/token counts, nhưng API không nhận `requestId` trong `AIRequest` hoặc `generateWithFallback` ([provider types](../lib/ai/types.ts#L1), [provider.ts](../lib/ai/provider.ts#L540)). Không có đường nối correlation AI provider ↔ submission hiện tại.
- `assess.ts` không có stage logs; vì vậy các log Detection/Normalization/Validation/RAG/Verification được mô tả trong implementation report không xuất hiện trong source hiện tại.
- Không có runtime log nào được đính kèm hoặc tìm thấy trong phạm vi source/test. Không ghi hoặc đọc API key. Không gọi live provider.

### Cấu hình an toàn quan sát được

`.env.local` có task enabled, free-tier-only, paid provider bị chặn, budget đặt 0; providers được allow/confirm là Groq và Gemini; primary là Groq, fallback là Gemini. Model config quan sát được là `openai/gpt-oss-20b` và `gemini-3.5-flash-lite`. Các biến timeout cho Writing là `MAX_OUTPUT_TOKENS=4096`, `TOTAL_REQUEST_TIMEOUT_MS=40000`, `REQUEST_TIMEOUT_MS=25000`, `MAX_RETRIES=1`.

Đây chỉ là cấu hình local. Không xác minh được trạng thái billing/quota ở tài khoản provider, deployment config hoặc provider thực tế được chọn cho incident. Tên model trong config không phải bằng chứng đã có request live.

## Regression/testing results

| Lệnh | Kết quả |
|---|---|
| `git status --short` | Workspace đã dirty trước khi audit: thay đổi admin, provider/config, Writing modules, route/UI, schema, package và tests; nhiều tài liệu/module mới cũng đã tồn tại. Không revert hoặc sửa các thay đổi đó. |
| `git diff --stat` | 19 tracked files changed, 1,627 insertions / 471 deletions; không bao gồm các untracked files. |
| `git diff --check` | Fail: trailing whitespace ở `components/admin/skills/writing-admin.tsx:283` (P3, ngoài phạm vi). |
| `npx tsc --noEmit` | Fail: `assessWriting` không được export; các lỗi type của tests phần lớn kéo theo. |
| `npm run test:writing` | Fail: 44 tests; 16 pass, 28 fail. 26 assessment tests fail vì missing `assessWriting`; 2 rule-search tests fail vì metadata mock không khớp aggregate query như mô tả ở finding P2. |
| Targeted `npx eslint` cho AI/Writing source, routes, models, UI và tests | Pass, exit code 0. |
| `node --test tests/core.test.cjs` | Không chạy được test cases: thiếu `../.test-build/provider` (`MODULE_NOT_FOUND`). |
| Live provider / browser acceptance | **NOT RUN**. Không dùng mock để kết luận provider thực tế đã tìm thấy đủ lỗi. |

Một số unit tests độc lập như segmentation và quote ambiguity pass trong Writing suite; điều đó không chứng minh end-to-end flow. Mocked route/persistence và serialization tests pass nhờ mock assessment, không gọi `assessWriting` thật.

## Ước lượng token và latency

- **Thực tế hiện tại:** Không có assessment LLM call nào được xác nhận từ test/runtime; test mock fail trước orchestration. Token usage và latency của incident không có dữ liệu, không thể báo con số thực.
- **Cấu hình trần:** 4,096 output tokens mỗi provider response, total deadline 40 giây cho một `generateJSON`, timeout mỗi request tối đa 25 giây, một retry/provider. Với hai logical stage theo thiết kế (detection và batch verification), nominal cap là 8,192 output tokens nếu mỗi stage chỉ có một provider response.
- **Fallback/retry:** Trong trường hợp transient failure, mỗi logical stage có thể thử tối đa hai provider với retry; trần cấu hình lý thuyết là tối đa 4 response × 4,096 = 16,384 output tokens/stage, 32,768 cho hai stage. Đây là giới hạn bảo thủ, không phải mức sử dụng dự kiến; total deadline thường chặn đủ số lượt này.
- **Latency thực tế:** Không đo vì không có live provider. Retrieval timeout hiện tại gồm embedding 12 giây và vector aggregate 8 giây cho mỗi lượt query; latency end-to-end cần đo sau khi phục hồi orchestration.
- **Chi phí:** Free-tier flags được đặt đúng trong local config, nhưng không thể xác nhận chi phí bằng 0 nếu chưa kiểm tra account/provider billing và quota bên ngoài.

## Patch đề xuất — chờ phê duyệt riêng

1. Khôi phục `assessWriting` trong `assess.ts` làm orchestration duy nhất; gọi một detection `generateJSON`, preprocess toàn bài, normalize và strict-validate từng record, sau đó retrieval/verification theo batch.
2. Bọc retrieval errors tại orchestration để giữ feedback hợp lệ khi references rỗng hoặc retrieval unavailable; không giảm threshold hoặc giả tạo references.
3. Giữ verifier rejection evidence gates, nhưng viết unit tests trực tiếp cho confirmed/revised/rejected/uncertain, đặc biệt `NO_KB_REFERENCE`, sai sentenceId, evidence không chứa anchor và provider failure.
4. Hợp nhất hoặc chọn rõ một detection contract; không để `assess.ts` và `detection-contract.ts` drift.
5. Sửa fixtures cho metadata/vector query độc lập; quyết định rõ chính sách trim quote/replacement và cập nhật test phù hợp.
6. Làm cho gateway tests chạy từ source hoặc thêm build prerequisite; đưa vào test script/CI. Sau đó chạy lại typecheck, `test:writing`, gateway tests và targeted ESLint.
7. Chỉ sau khi có browser/provider environment được xác nhận an toàn, chạy acceptance live riêng và ghi cùng requestId ở route, assessment stages, provider metadata, persistence và serialization. Không log essay, raw AI payload hoặc secrets.

## Giới hạn chưa xác minh

- Nguyên nhân của incident cũ: **UNVERIFIED** do thiếu runtime evidence cùng requestId.
- Provider/model/quota thực tế ở production và có gọi live hay không.
- Raw detection, normalization rejection reasons, retrieval scores, verifier verdicts và final persisted output của incident.
- End-to-end behavior sau khi assessment orchestration được phục hồi.
- Free-tier/account billing và latency p50/p95 thực tế.
- Khả năng verifier phân biệt chính xác correction ngữ cảnh tiếng Anh/Pháp khi có evidence text hợp lệ nhưng kết luận ngôn ngữ sai.
