# Writing AI regression recheck

**Ngày kiểm tra:** 2026-12-04

**Phạm vi:** Source Writing AI, regression tests liên quan và ba lệnh kiểm thử được yêu cầu. Chỉ audit; không thay đổi source hoặc test. Không gọi live LLM.

## Kết luận

`assessWriting` **đã được khôi phục** và hiện điều phối Detection → Normalization → Validation → Hybrid RAG → Contextual Verification → Final feedback. `npx tsc --noEmit` pass. Mock MongoDB trong `writing-rule-search.test.ts` đã phân biệt metadata aggregate với vector aggregate; toàn bộ test file này pass trong lần chạy.

`npm run test:writing` có **56 tests: 52 PASS / 4 FAIL**. Ba failures liên quan đến references phù hợp bị bỏ khi verifier trả `uncertain`; một failure do quote/replacement có khoảng trắng biên không được normalize như assertion kỳ vọng. Feedback correction vẫn được giữ trong các trường hợp KB rỗng, vector score thấp và vector retrieval unavailable. Không thể kết luận hệ thống hoạt động chính xác cho live provider vì không chạy LLM thật.

Không có finding P1 được xác nhận trong phạm vi lần recheck này. Có hai lỗi P2 ảnh hưởng references/normalization và một lỗ hổng P3 về test coverage.

## Findings

### P2 — References đã được verifier đánh dấu relevant bị bỏ khi correction verdict không phải `confirmed`

**Evidence**

- `applyVerificationResponse` lọc `verifiedReferences` theo `entryId`, `version`, sentenceId và verdict `relevant` tại [verify-feedback.ts](../lib/writing/verify-feedback.ts#L468).
- Tuy nhiên `keepOriginal` chỉ thêm `item` vào feedback, không gọi `addVerifiedReferences` và không ghi các references hợp lệ vào kết quả ([dòng 480](../lib/writing/verify-feedback.ts#L480)).
- Nhánh `uncertain`, `rejected` thiếu evidence, và `revised` không hợp lệ đều gọi `keepOriginal` ([dòng 560](../lib/writing/verify-feedback.ts#L560), [dòng 589](../lib/writing/verify-feedback.ts#L589), [dòng 601](../lib/writing/verify-feedback.ts#L601)). Chỉ nhánh `confirmed` gắn references vào feedback ([dòng 612–615](../lib/writing/verify-feedback.ts#L612)).
- Test `defaultVerifier` chủ động trả correction `uncertain` nhưng references `relevant` ([writing-feedback-assessment.test.ts](../tests/writing-feedback-assessment.test.ts#L39)). Vì vậy ba test sau thất bại ở assertion references, trong khi assertion giữ đủ correction trước đó pass:
  - KB có metadata và vector references: mong 3 feedback có references, nhận 0 ([dòng 154–165](../tests/writing-feedback-assessment.test.ts#L154)).
  - KB có một rule: mong 1 reference, nhận 0 ([dòng 171–179](../tests/writing-feedback-assessment.test.ts#L171)).
  - Embedding retrieval fail nhưng metadata candidate còn: `feedback.length === 3` pass; assertion metadata reference tồn tại fail ([dòng 196–205](../tests/writing-feedback-assessment.test.ts#L196)).

**Tác động:** Correction vẫn được giữ, nhưng citation hợp lệ bị mất và UI có thể hiển thị “AI đề xuất” thay vì “Tham chiếu kho Writing”. Điều này không tương thích với việc xác minh relevance reference độc lập với correction verdict.

**Đề xuất sửa:** Trong nhánh giữ original, chỉ attach `verifiedReferences` đã khớp đúng identity/version và được verifier đánh dấu relevant; đồng thời cập nhật `VerificationResult.references` nhất quán. Không attach references ở nhánh `revised` nếu correction đã thay đổi mà chưa xác minh lại nguồn. Bổ sung test cho `uncertain` + relevant citation và `rejected` thiếu evidence + relevant citation.

### P2 — Normalization không trim quote/replacement nhưng test yêu cầu trim

**Evidence**

- Normalizer cố ý giữ nguyên `quote` và `replacement`; chỉ các trường khác được trim ([feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L176)).
- Test đưa `quote: " I has "` và `replacement: " I have "` rồi mong anchor quote `"I has"` và replacement `"I have"` ([writing-feedback-assessment.test.ts](../tests/writing-feedback-assessment.test.ts#L218)).
- Quote có khoảng trắng không xuất hiện nguyên văn trong câu gốc nên `resolveAnchor` từ chối record; test nhận 2 feedback thay vì 3 ở dòng 232.

**Nguyên nhân gốc:** Contract giữa prompt/test và normalizer không thống nhất. Prompt yêu cầu quote nguyên văn, trong khi test mong normalization loại khoảng trắng biên. Không có thay đổi text gốc hay offset source.

**Đề xuất sửa:** Thực hiện normalization an toàn trên field do model trả về: có thể trim khoảng trắng biên khi quote sau trim khớp chính xác một substring trong sentence tương ứng; sau đó tính lại anchor từ source nguyên bản. Trim replacement chỉ theo contract đã chốt, không tự suy diễn nội dung. Giữ rejection nếu quote sau trim vẫn mơ hồ hoặc không khớp. Không sửa assertion chỉ để ép test pass.

### P3 — Chưa có regression test riêng cho verdict `revised`

**Evidence**

- Source có nhánh `revised`, evidence gate và `revalidateRevision` dùng lại normalization/strict validation, giữ nguyên anchor/identity ([verify-feedback.ts](../lib/writing/verify-feedback.ts#L211), [dòng 529–560](../lib/writing/verify-feedback.ts#L529)).
- Các test hiện có bao phủ `uncertain`, `rejected`, `NO_KB_REFERENCE`, sai sentenceId, hallucinated references và provider failure; không có fixture trả verdict `revised` và kiểm tra replacement đã sửa / revision không hợp lệ.

**Tác động:** Typecheck không chứng minh logic revision đúng; trường hợp revised thành công và fallback về original chưa được xác nhận tự động.

**Đề xuất sửa:** Thêm test cho revision hợp lệ giữ nguyên anchor, revision đổi vị trí/quote bị từ chối và giữ feedback gốc, replacement không hợp lệ, category/errorCode malformed, cùng reference không được tái sử dụng sau khi correction đổi. Không thay đổi logic chỉ để đáp ứng test.

## Kiểm tra yêu cầu cụ thể

### Pipeline và contract

| Thành phần | Kết quả |
|---|---|
| `assessWriting` | Đã export tại [assess.ts](../lib/writing/assess.ts#L102); route có thể import hàm. |
| Detection | Một `generateJSON` call với toàn bài, sentence map, taxonomy, criteria và coverage ([assess.ts](../lib/writing/assess.ts#L111)). Contract dùng chung từ [detection-contract.ts](../lib/writing/detection-contract.ts#L48). |
| Sentence-aware | `Intl.Segmenter` tạo IDs và offsets; các test English/French, Unicode và source slicing pass. Coverage chỉ được ghi nhận, không dùng để tự thêm feedback. |
| Normalization/validation | Mỗi record normalize rồi strict validate riêng; lỗi một record không làm mất record khác ([assess.ts](../lib/writing/assess.ts#L126)). Sai sentenceId/quote/occurrence vẫn bị reject. |
| Hybrid RAG | Metadata và vector retrieval song song ở [rule-search.ts](../lib/writing/rule-search.ts#L808); threshold hiện tại giữ nguyên. Caller bắt lỗi mỗi candidate và tiếp tục với references rỗng ([assess.ts](../lib/writing/assess.ts#L64)). |
| Verification | Tối đa một batched call nếu có candidate; lỗi provider hoặc malformed envelope giữ feedback ban đầu ([assess.ts](../lib/writing/assess.ts#L136)). |
| Final feedback | Kết quả verification được nối lại theo feedback ID; feedback assignment/word-limit không bị đưa vào contextual verifier ([assess.ts](../lib/writing/assess.ts#L151)). |

### Verdicts

- **confirmed:** Giữ correction; attach references nếu identity/version khớp và verifier đánh dấu `relevant`.
- **revised:** Chỉ nhận revision language-error khi evidence grounded và replacement/category/anchor vượt qua normalization cùng strict validation; nếu không, giữ original như uncertain. Source có triển khai, nhưng **chưa có regression test revised**.
- **rejected:** Chỉ loại khi evidence quote là substring của câu, bao gồm anchor, cùng reason text/code hợp lệ. Không đủ evidence thì giữ original và tăng `rejectedWithoutEvidence`.
- **uncertain:** Giữ correction. Tuy nhiên, lỗi P2 nêu trên làm mất references đã được xác nhận relevant ở verdict này.
- **Không có KB reference:** `NO_KB_REFERENCE` không thuộc allowlist; test xác nhận feedback không bị loại.

Lưu ý: grounded-evidence gate kiểm tra nguồn gốc/định dạng evidence, không thể tự chứng minh lập luận ngôn ngữ của LLM đúng. Không chạy live model để đánh giá độ chính xác ngữ nghĩa.

### MongoDB mock và retrieval fallback

- [writing-rule-search.test.ts](../tests/writing-rule-search.test.ts#L182) phân loại aggregate có `$vectorSearch` thành vector pipeline; aggregate còn lại là metadata pipeline. Hai nhóm có results/errors riêng và test giữ danh sách pipeline để assert.
- Toàn bộ retrieval tests trong `test:writing` pass, bao gồm metadata giữ lại khi embedding fail, metadata giữ lại khi vector unavailable, vector giữ lại khi metadata lỗi, merge/version/provenance, empty success và cả hai nhánh unavailable.
- Pipeline integration tests xác nhận **feedback** vẫn còn khi KB rỗng, vector score thấp, vector unavailable và embedding lỗi. Riêng embedding failure test fail ở **citation** bị mất, không phải feedback bị mất.

## Kết quả lệnh kiểm thử

| Lệnh | Kết quả |
|---|---|
| `npx tsc --noEmit` | **PASS**, exit code 0. |
| `npm run test:writing` | **FAIL — 56 tests: 52 pass, 4 fail.** Ba lỗi references ở [test lines 165, 179, 204](../tests/writing-feedback-assessment.test.ts#L165); một lỗi normalization ở [line 232](../tests/writing-feedback-assessment.test.ts#L232). Toàn bộ tests `writing-rule-search.test.ts` pass. |
| `git diff --check` | **FAIL**, exit code 2: trailing whitespace tại [writing-admin.tsx](../components/admin/skills/writing-admin.tsx#L283), ngoài phạm vi Writing AI logic được audit. |

`git status --short` trước audit cho thấy nhiều source/test/doc đã modified hoặc untracked. Không revert hay sửa các thay đổi đó; trong audit này chỉ tạo báo cáo.

## Đề xuất sửa theo thứ tự

1. Sửa `keepOriginal` để giữ references đã được xác minh độc lập với correction verdict; chạy lại ba assertions references và test “uncertain”.
2. Đồng bộ normalization contract cho quote/replacement whitespace; chỉ resolve anchor từ exact substring của source và không sửa source text.
3. Bổ sung test deterministic cho `revised` thành công và fallback an toàn.
4. Cân nhắc dùng [feedback-consolidator.ts](../lib/writing/feedback-consolidator.ts#L59) thay cho helper `consolidate` cục bộ trong [assess.ts](../lib/writing/assess.ts#L45), hoặc kiểm thử rõ trường hợp dedupe/narrowing để tránh hai implementation lệch nhau.
5. Chạy lại đúng ba lệnh trên; chỉ coi regression suite đạt khi cả 56+ tests liên quan pass. Sau đó kiểm tra lại trailing whitespace ngoài phạm vi riêng nếu được phê duyệt.

## Giới hạn

- Không chạy live LLM, browser hoặc deployment.
- Mock providers/retrieval chỉ xác nhận code path theo fixtures; không chứng minh LLM production phát hiện đủ correction.
- Không có runtime evidence của incident production cùng requestId; kết luận về incident cụ thể vẫn **UNVERIFIED**.
