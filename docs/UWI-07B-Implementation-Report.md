# UWI-07B — Tính toàn vẹn của các bản sửa phụ thuộc

**Change ID:** `UWI-07B`
**Ngày:** 2026-12-07  
**Trạng thái:** Đã triển khai; kết quả xác minh cuối cùng được ghi bên dưới.

## Phạm vi và nguyên nhân gốc

Pipeline theo từng request đã định tuyến kết quả phát hiện qua vòng đời candidate, unified registry, bước verification, resolver và các bước kiểm tra tính nhất quán cuối cùng. Các lỗi còn lại nằm ở ranh giới giữa những bước này:

1. Một native decision có bằng chứng nguồn hợp lệ có thể bị loại khi thiếu offset, dù quote duy nhất của nó đủ để xác định vị trí trong nguồn. Recovery hiện tại cũng xem một native acceptance đúng cấu trúc nhưng chưa đầy đủ là kết quả có thẩm quyền cao hơn revision legacy hoàn chỉnh đã được xác minh độc lập.
2. Nhiều candidate phụ thuộc có thể nhận cùng một revision hoàn chỉnh. Resolver xem các edit mở rộng giống hệt nhau là xung đột do chồng lấn và loại bỏ chúng, thay vì chỉ áp dụng edit chung một lần.
3. Scope Guard trước đây nới lỏng ngưỡng trùng khớp từ vựng dựa trên hình thức câu và dấu câu. Hình thức đó không chứng minh rằng chủ thể, phủ định, hành động hay ý định được giữ nguyên.
4. Final consistency đã mô phỏng và loại edit sai định dạng hoặc chồng lấn, nhưng chỉ có thể bảo vệ những correction nó nhận được; nó không thể khôi phục một edit hoàn chỉnh đã bị loại ở bước resolver.

## Kiến trúc trước khi sửa

`Detection → Candidate Lifecycle → Unified Candidate Registry → Verification → Unified Resolver → Final Feedback`

Hợp đồng native decision yêu cầu offset tường minh trước khi grounding, ngay cả khi quote là duy nhất. Legacy recovery có thể thay thế decision bị thiếu hoặc sai cấu trúc, nhưng chưa ưu tiên một revision đầy đủ được xác minh chung hơn các native accept từng phần nhưng đúng cấu trúc. Sau đó resolver loại các revision mở rộng giống nhau vì xem chúng là edit chồng lấn. Riêng Scope Guard dùng tỷ lệ giữ lại token làm đại diện cho mức độ hoàn chỉnh của bản sửa toàn câu.

## Kiến trúc sau khi sửa

- Verification stage tiếp tục dùng đúng một lượt gọi verification hiện tại và yêu cầu evidence dựa trên quote khi phù hợp. Server tính offset cho quote duy nhất trong câu đã khai báo; offset tường minh vẫn được kiểm tra nghiêm ngặt.
- Native recovery chỉ dùng decision legacy đã grounding. Khi nhiều candidate có anchor nguồn riêng biệt nhưng cùng một revision hoàn chỉnh đã xác minh, revision đó được ưu tiên áp dụng nguyên khối thay cho các native accept từng phần. Các kết quả `no_error`/`unresolved` tường minh, decision trùng lặp và decision parse được nhưng không grounding được vẫn có thẩm quyền và không bị ghi đè.
- Resolver nhận diện các revision đã grounding, trùng khớp giữa những candidate khác nhau trong cùng câu; giữ lại một edit hoàn chỉnh và đánh dấu các candidate đi kèm là bị chặn do phụ thuộc, thay vì báo xung đột edit. Vì vậy Final Feedback chỉ nhận bản sửa hoàn chỉnh một lần.
- Scope Guard luôn kiểm tra anchor nguồn chính xác, phạm vi câu, hiện tượng lặp ở ranh giới và mô phỏng atomic edit cuối cùng. Hình thức câu/dấu câu không bỏ qua kiểm tra lexical overlap. Chỉ native decision không được legacy recovery thay thế, có semantic review tường minh với grammar, meaning, scope, completeness đạt và các khẳng định participants/polarity/actions/intent đều được đánh dấu preserved mới được dùng nhánh low-overlap; legacy analysis tổng quát không cấp quyền bỏ qua guard.
- Resolver chỉ coalesce các candidate có cùng revision đầy đủ đã grounding. `accept` riêng biệt không được hấp thụ vào revision dùng chung; nếu edit của nó chồng lấn, resolver loại toàn bộ nhóm xung đột. Candidate companion được gắn provenance tới owner và edit key, được kiểm tra lại khi commit.
- Final consistency và phép chiếu feedback vẫn được giữ nguyên. Không thêm trạng thái verification nội bộ vào nội dung hiển thị cho học viên.

## Các file đã sửa

| File | Nội dung thay đổi |
|---|---|
| `lib/writing/assess.ts` | Tích hợp chuẩn bị native decision, legacy recovery đã grounding, phép chiếu kết quả cuối và chỉ cho semantic review native chưa bị recovery thay thế quyền dùng low-overlap path; pipeline audit chỉ ghi số liệu. Các thay đổi này đã có trong working tree khi bắt đầu tác vụ và được giữ nguyên. |
| `lib/writing/contracts/verification-contract.ts` | Xác định anchor chỉ có quote khi quote là duy nhất, ghi diagnostic decision, recovery native decision bị thiếu/sai cấu trúc và ưu tiên revision legacy hoàn chỉnh dùng chung mà không ghi đè các kết quả có thẩm quyền. |
| `lib/writing/pipeline/correction-resolver.ts` | Gộp các revision phụ thuộc giống hệt nhau thành một edit hoàn chỉnh; kiểm tra candidate phụ thuộc unresolved/no-error, provenance khi commit và loại toàn nhóm nếu edit thật sự xung đột. |
| `lib/writing/pipeline/verification-stage.ts` | Bổ sung hướng dẫn cho correction phụ thuộc và trả về legacy decision đã grounding để recovery sử dụng. Các thay đổi đã có trong working tree được giữ nguyên. |
| `lib/writing/verify-feedback.ts` | Bỏ việc dùng hình thức câu/dấu câu làm semantic bypass; legacy analysis không tự bỏ qua lexical guard. |
| `lib/writing/pipeline/pipeline-audit.ts` | Đếm kết quả candidate và các trường hợp thất thoát ở bước cuối mà không ghi nội dung bài làm. File chưa được track này đã có trong working tree khi bắt đầu và được giữ nguyên. |
| `tests/writing-candidate-registry.test.ts` | Kiểm thử recovery khi hợp đồng sai cấu trúc, decision có thẩm quyền, revision dùng chung, provenance, candidate phụ thuộc unresolved và xung đột edit thực sự. |
| `tests/writing-feedback-assessment.test.ts` | Bổ sung negative tests đổi chủ thể/phủ định/hành động, low-overlap không có review, fragment bị legacy analysis xác nhận; regression end-to-end bốn câu tiếng Anh và một trường hợp tiếng Pháp. Xác nhận câu sau khi áp dụng toàn bộ correction và giới hạn hai lượt gọi. |
| `docs/UWI-07B-Implementation-Report.md` | Báo cáo triển khai này. |

## Regression coverage

Kiểm thử tích hợp gửi hai phát hiện candidate phụ thuộc cho mỗi câu, nhận cùng một revision hoàn chỉnh đã grounding cho từng candidate, áp dụng feedback trả về lên câu nguồn rồi xác nhận kết quả chính xác:

1. `She decided studying harder and improving her writing skills.` → `She decided to study harder and improve her writing skills.`
2. `He wants playing football and watching movies.` → `He wants to play football and watch movies.`
3. `She enjoys to swim and to dance.` → `She enjoys swimming and dancing.`
4. `He plans visiting Paris and learning French.` → `He plans to visit Paris and learn French.`

Có thêm một regression tiếng Pháp kiểm tra cùng luồng revision phụ thuộc. Mỗi trường hợp xác nhận assessment chỉ dùng đúng hai lượt gọi `generateJSON`, tương ứng với các stage detection và verification hiện có.

## Final safety review và kết quả xác minh

Safety review phát hiện hai lỗi cần sửa sau lượt triển khai ban đầu:

1. `validateCorrectionScope` bỏ qua lexical guard khi nhận `semanticVerified=true`. Luồng legacy truyền giá trị này chỉ từ các cờ analysis chung, nên một câu fragment `"get"` có thể được xác nhận dù không bảo toàn nội dung câu. Đã bỏ bypass đó ở legacy revised/confirmed path; low-overlap chỉ được phép ở Unified Resolver khi `semanticReview` native parse hợp lệ, gồm checklist tường minh về participants, polarity, actions và intent. Contract test từ chối từng claim thiếu/sai. Complete-sentence shape hoặc dấu câu không được dùng làm bằng chứng semantic.
2. Resolver từng coalesce một native `accept` vào full-sentence `revise` chỉ vì anchor nằm trong phạm vi revision. Điều này có thể nuốt một edit xung đột như thay `"apples"` bằng `"peaches"`. Đã bỏ absorption của accept riêng biệt. Conflict hiện chặn owner revision và toàn bộ candidate thuộc shared-revision group; regression mới kiểm tra cả ba outcome đều là `suppressed: conflict`.

Provenance của companion chỉ được tạo cho các `revise` giống hệt nhau, grounded, trên anchor nguồn khác nhau và edit hiệu lực bao phủ từng anchor. Commit xác minh owner, sentence, phạm vi anchor, edit key và effective touched range. Nhóm không được áp dụng từng phần nếu candidate được chạm tới còn unresolved/no-error. `assess.ts` kiểm tra `recoveredIds` trước khi cấp semantic-review flag, nên semantic review được tổng hợp từ legacy output không mở lại low-overlap bypass. Kiểm thử native complete quyết định ngăn shared legacy revision ghi đè decision hợp lệ.

Kết quả thực tế của lần chạy cuối:

- `npm run typecheck` — **PASS** (exit code 0).
- `npm run test:writing` — **PASS**, 247 test thành công, 0 test thất bại (exit code 0).
- `git diff --check` — **PASS** (exit code 0).

## Các điểm cần lưu ý

- Tính đúng đắn về ngữ nghĩa phụ thuộc vào semantic review của mô hình verification; grounding nguồn, scope, grouping, provenance và áp dụng atomic edit được kiểm tra cục bộ. Regression test dùng provider mock xác định, không chứng minh chất lượng review của provider thật.
- Các revision phụ thuộc chỉ được gộp khi verifier trả về cùng một edit đầy đủ đã grounding cho các candidate liên quan. `accept` khác biệt hoặc chưa đủ bằng chứng không được coalesce; các edit chồng lấn bị loại thay vì chọn một correction theo thứ tự.
- Không chạy toàn bộ test suite của repository hoặc production build vì không nằm trong yêu cầu; việc xác minh chỉ gồm Writing suite, typecheck và diff check được yêu cầu.

## UWI07B-FIX — Verb Form Correction Integrity

**Change ID:** `UWI07B-FIX`

### Nguyên nhân và điểm mất feedback

- `GRAM_VERB_FORM` đã được taxonomy cho phép dưới category `grammar`; các bước normalize, candidate, evidence, scope, resolver và final consistency không có bộ lọc riêng loại mã này. Mock end-to-end xác nhận correction được giữ nguyên trong cả legacy lẫn native resolver khi verifier trả quyết định hợp lệ.
- Detection và verification trước đây nhắc chung đến infinitive/gerund nhưng không yêu cầu tách rõ `to` làm dấu hiệu to-infinitive, `to` làm giới từ cần gerund và bare infinitive sau modal; cũng không mô tả việc thêm/bỏ `to` cùng thay đổi dạng động từ như một correction thống nhất. Đã bổ sung hướng dẫn tổng quát cho tiếng Anh, không liệt kê động từ/câu mẫu.
- Tầng trực tiếp ẩn correction trên giao diện là `WritingWorkspace`: feedback `language_error` chỉ được hiển thị khi `verificationStatus === "verified"`. Đây là hàng rào an toàn, không phải nguyên nhân để bỏ qua verification; không nới lỏng hoặc thay đổi nó. Khi detector/verifier không đồng ý hoặc chưa grounding được correction, feedback không hiện là đúng theo policy hiện tại.
- Không có bằng chứng code cho thấy `GRAM_VERB_FORM` bị loại do taxonomy hoặc KB. Regression mock xác nhận cả hai chế độ không gọi Knowledge Base. Không thay đổi KB.

### File thay đổi

| File | Nội dung |
|---|---|
| `lib/writing/detection-contract.ts` | Hướng dẫn tiếng Anh phân biệt infinitive marker, prepositional `to`, modal bare infinitive, và xử lý đồng bộ việc thêm/bỏ marker với dạng động từ. |
| `lib/writing/verify-feedback.ts` | Thêm cùng phép phân biệt vào kiểm chứng; bắt buộc mô phỏng correction trong câu đầy đủ. Không nới Scope Guard. |
| `tests/writing-feedback-assessment.test.ts` | Thêm mock end-to-end cho bảy lỗi, chạy qua cả legacy và native paths; xác nhận correction áp dụng cho ra câu đích, trạng thái verified để UI hiển thị, 2 LLM calls và 0 KB calls. Thêm negative test câu hợp lệ không bị gắn lỗi. |
| `docs/UWI-07B-Implementation-Report.md` | Bổ sung kết quả UWI07B-FIX vào báo cáo hiện có. |

### Regression và xác minh

Đã kiểm tra thêm/bớt `to` và đổi dạng động từ sau `to` cho:

- `I want eat apples.` → `I want to eat apples.`
- `She wants eating apples.` → `She wants to eat apples.`
- `He decided go home.` → `He decided to go home.`
- `She enjoys to swim.` → `She enjoys swimming.`
- `He can to swim.` → `He can swim.`
- `I need to studying.` → `I need to study.`
- `I look forward to meet you.` → `I look forward to meeting you.`
- Negative: `I want to eat apples.` không sinh language-error.

Kết quả lần chạy sau UWI07B-FIX:

- `npm run typecheck` — **PASS**, exit code 0.
- `npm run test:writing` — **PASS**, 249 passed, 0 failed.
- `git diff --check` — **PASS**, exit code 0.

### Mock và live AI

Các regression trên là mock tests: chúng kiểm tra pipeline từ detection envelope qua legacy/native verification, grounding, Scope Guard, resolver, final feedback và điều kiện hiển thị khi provider trả correction/evidence hợp lệ. Chúng không chứng minh live model luôn phát hiện hoặc xác minh các lỗi này.

Đã mở `http://127.0.0.1:3002/skills/writing`; trang vẫn ở trạng thái “Đang tải đề Writing…” và tài khoản còn “Đang kiểm tra tài khoản”, kèm lỗi WebSocket HMR. Không thể thực hiện submission bằng live AI trong browser hiện tại; không tuyên bố live AI PASS. Cần xác minh lại bằng tài khoản và cấu hình provider đang hoạt động.
