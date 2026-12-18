# Writing AI: kiến trúc, luồng và triển khai

Tập hợp audit, thiết kế UWI/WIA, báo cáo triển khai, kiểm thử hồi quy và hướng dẫn quản trị Writing.

> Nội dung được giữ theo từng tài liệu nguồn; trạng thái/kết quả trong các báo cáo là theo thời điểm ghi trong chính tài liệu.

## Mục lục tài liệu nguồn

- [FINAL-ARCHITECTURE-AUDIT.md](#source-final-architecture-audit-md)
- [GA-README.md](#source-ga-readme-md)
- [LFA-06-Final.md](#source-lfa-06-final-md)
- [LFA-06-Independent-Architecture-Audit.md](#source-lfa-06-independent-architecture-audit-md)
- [UWI-01-FULL-WRITING-AI-ARCHITECTURE-AUDIT.md](#source-uwi-01-full-writing-ai-architecture-audit-md)
- [UWI-01B-DEEP-DATA-FLOW-AND-DECISION-LIFECYCLE-AUDIT.md](#source-uwi-01b-deep-data-flow-and-decision-lifecycle-audit-md)
- [UWI-01C-UNIFIED-WRITING-INTELLIGENCE-ARCHITECTURE-DESIGN.md](#source-uwi-01c-unified-writing-intelligence-architecture-design-md)
- [UWI-07B-Implementation-Report.md](#source-uwi-07b-implementation-report-md)
- [UWI-07C-Architecture-Simplification.md](#source-uwi-07c-architecture-simplification-md)
- [WIA-02-SEPARATION-OF-CONCERNS.md](#source-wia-02-separation-of-concerns-md)
- [WIA-04-AI-CONTRACT-V2.md](#source-wia-04-ai-contract-v2-md)
- [WIA-06-FINAL-CONSISTENCY-ENGINE.md](#source-wia-06-final-consistency-engine-md)
- [WIA-07-RUNTIME-INTEGRATION-AUDIT.md](#source-wia-07-runtime-integration-audit-md)
- [WRITING-AI-FULL-ARCHITECTURE-AUDIT.md](#source-writing-ai-full-architecture-audit-md)
- [WRITING-AI-V4-AUDIT-AND-FIX.md](#source-writing-ai-v4-audit-and-fix-md)
- [WRITING-FLOW-AUDIT.md](#source-writing-flow-audit-md)
- [WRITING-GAR-EP-IMPLEMENTATION-ACCEPTANCE.md](#source-writing-gar-ep-implementation-acceptance-md)
- [WRITING-MANUAL-TOPIC-CREATION.md](#source-writing-manual-topic-creation-md)
- [WRITING-V1-INTEGRATION.md](#source-writing-v1-integration-md)
- [writing-contextual-correction-audit.md](#source-writing-contextual-correction-audit-md)
- [writing-feedback-audit.md](#source-writing-feedback-audit-md)
- [writing-feedback-fix-report.md](#source-writing-feedback-fix-report-md)
- [writing-independent-detection-audit.md](#source-writing-independent-detection-audit-md)
- [writing-independent-detection-implementation.md](#source-writing-independent-detection-implementation-md)
- [writing-regression-recheck.md](#source-writing-regression-recheck-md)

---

<a id="source-final-architecture-audit-md"></a>

## FINAL ARCHITECTURE AUDIT — ALICE TEACHINGLAND WRITING AI

**Tài liệu nguồn:** `FINAL-ARCHITECTURE-AUDIT.md`


### A. Executive Summary

Audit đã hoàn tất trên source code, unit/regression tests và checkpoint GAR-09E hiện có. Không sửa source code hoặc chạy Live AI API.

Kết luận chính:

- Writing AI phát hiện thực tế bằng LLM-first: Knowledge Base không bắt buộc và checkpoint GAR-09E chạy với `knowledgeCount: 0`.
- Nguyên nhân gốc của correction incompleteness đã xác nhận: Secondary Review nhận draft đã có primary correction, nhưng không bắt buộc backend kiểm tra lại toàn bộ câu sau khi áp dụng toàn bộ edit.
- GAR-09B.2 đã cải thiện overlap/narrowing nhưng chưa giải quyết kiểm tra completeness: cập nhật hẹp của Gemini có thể thay `advise` bằng `advice` trong khi giữ sai cấu trúc `a useful advice`.
- Kết quả `reviewStatus: complete` nghĩa là review contract không partial theo payload/anchor; không đồng nghĩa câu cuối đã đạt đủ ngữ pháp.
- `verificationStatus: verified` cũng chỉ nghĩa outcome của pipeline là `reviewed`, không phải chứng minh mọi lỗi còn lại đã bị loại bỏ.
- Benchmark GAR-09E đánh giá thấp hoặc sai lệch trong trường hợp alternate correction: engine có giải thích and/strict detection nhưng checkpoint này cho `fp=1`, `fn=1` dù candidate là một phần đúng và replacement khác Gold.
- Có đủ bằng chứng để kết luận `CONDITIONAL GO — Targeted architecture improvements required`, chưa đủ để NO-GO redesign.

### B. Current Architecture — AS-IS

#### Entry points

- Submission API: [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts:118)
- Production assessment: [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:11)
- Core orchestration: [assessment.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/assessment.ts:159)

#### AS-IS flow

1. API snapshot prompt và tạo/reuse revision.
2. `createAssessmentContext()` tạo sentence, chunk và word-limit feedback.
3. Optional Hybrid RAG retrieval lấy tối đa rules phù hợp language/CEFR.
4. Primary LLM quét toàn văn bản với instruction.
5. Primary response được parse, anchor, normalize và apply thành `correctedText`.
6. Nếu review mode, Secondary LLM nhận original text, primary draft, simulated `correctedText`, sentences và referenceNotes.
7. Secondary trả KEEP/UPDATE/REJECT/SPLIT/ADD.
8. Backend merge và validate quyết định.
9. Explanation resolver/checker thay hoặc fallback giải thích.
10. Projection tạo feedback và verification status.
11. API lưu revision completed hoặc failed.

#### Dependencies

- Groq/Gemini via `generateJSON`.
- MongoDB Writing Prompt/Revision.
- Optional RAG metadata/keyword/vector.
- Local explanation and semantic guards.
- Local deterministic Unicode equivalence.
- Local provider cooldown.

#### Failure handling

- Primary failure in review mode: independent assessment bằng provider thứ hai.
- Review failure: draft-fallback, `reviewStatus: failed`, không được đánh dấu verified.
- Partial merge: missing/invalid decisions, overlap, span reduction giữ primary draft nhưng downgrade outcome.
- Provider 429/503: fallback/cooldown/retry theo config.
- Assessment failure: API lưu feedback rỗng và `assessmentStatus: failed`.

### C. Source Code Inventory

- Primary/review orchestration: [assessment.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/assessment.ts:159)
- Evidence schema: [explanation-evidence.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/explanation-evidence.ts:3)
- Evidence renderer: [explanation-engine.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/explanation-engine.ts:5)
- Grounded explanation: [grounded-explanation.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/grounded-explanation.ts:6)
- Linguistic closed facts: [linguistic-facts.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/linguistic-facts.ts:1)
- Reference validation: [explanation-grounding.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/explanation-grounding.ts:12)
- Review merge: [review-merge.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/review-merge.ts:15)
- Anchor precision: [anchor-precision.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/anchor-precision.ts:5)
- Unicode equivalence: [unicode-equivalence.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/unicode-equivalence.ts:12)
- Final projection: [projection.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/projection.ts:5)
- Production RAG: [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts:1939)
- Provider/cooldown: [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts:600)
- Benchmark runner/evaluation: [runner.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/writing-benchmark/runner.ts:1), [evaluation.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/writing-benchmark/evaluation.ts:1)

### D. Confirmed Root Causes

#### ISSUE-01 — Secondary Review không đảm bảo correction completeness

- **Severity:** P1
- **Files:** [assessment.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/assessment.ts:194), [review-merge.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/review-merge.ts:15)
- **Functions:** `reviewLLMFirst`, `mergeReview`
- **Evidence:** GAR-09E: primary phát hiện `a useful advise`; Gemini dùng `UPDATE` để đổi còn `advise -> advice`, giữ `a useful advice`; review complete.
- **Root cause:** Prompt yêu cầu review kết quả mô phỏng, nhưng backend không chạy một detector pass cuối trên toàn câu sau merge. Merge chỉ kiểm tra anchor, schema, overlap, atomic edit và effective span.
- **Impact:** Câu sửa vẫn còn countability/determiner error; correction được đánh dấu verified/reviewed.
- **Proposed solution:** Sau merge thành công, chạy deterministic consistency pass hoặc third logical role ở sau merge? Bị giới hạn bởi hai logical calls, nên pass này phải là backend/local hoặc đưa vào review provider prompt và bắt buộc structured final-check summary.
- **Regression risk:** False positive với British/American variants và countability ambigous.
- **Acceptance criteria:** Với `She gave me a useful advise`, final corrected text phải là `She gave me some useful advice` hoặc `She gave me useful advice`.

#### ISSUE-02 — Effective span không biểu diễn completeness của dependent edit

- **Severity:** P1
- **Files:** [review-merge.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/review-merge.ts:66)
- **Functions:** `mergeReview`
- **Evidence:** GAR-09B so effective changed span mới với span cũ để phát hiện narrowed coverage. Đây vẫn chỉ là anchor containment, không kiểm tra determiner, noun modifiers hoặc direct object.
- **Root cause:** span safety được dùng thay cho linguistic final-state validation.
- **Impact:** update hẹp có thể bỏ phần dependent nhưng vượt qua merge.
- **Proposed solution:** Deterministic consistency layer cho noun phrase/determiner, agreement, complements.
- **Regression risk:** Hardcoding fixed fixtures hoặc blanket removing articles.
- **Acceptance criteria:** UPDATE chỉ được accepted nếu final-state pass không tìm thấy remaining known dependent construction.

#### ISSUE-03 — `verified` chưa nghĩa toàn bộ câu đã sửa đầy đủ

- **Severity:** P1
- **Files:** [projection.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/projection.ts:5), [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:54)
- **Functions:** `projectLFA`, `FeedbackList`
- **Evidence:** GAR-09E marks both corrections verified after review complete despite `a useful advice` còn lỗi.
- **Root cause:** projection chỉ map outcome `reviewed` thành `verified`.
- **Impact:** Học viên hiểu nhầm correction đã được toàn diện xác minh.
- **Proposed solution:** Thêm trạng thái granular như `provider_agreement`, `structural_validation`, `linguistic_completeness_pending`; giữ `verified` chỉ khi final correction pass đủ điều kiện.
- **Regression risk:** Frontend cần migration/copy update.
- **Acceptance criteria:** Không hiển thị verified cho incomplete final sentence.

#### ISSUE-04 — Explanation accuracy không được bảo đảm bởi coverage

- **Severity:** P1
- **Files:** [explanation-engine.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/explanation-engine.ts:5), [explanation-grounding.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/llm-first/explanation-grounding.ts:67)
- **Evidence:** equipment được mô tả đúng trong checkpoint. Nhưng audit trước ghi nhận lời giải thích sai `tập thể/mạo tận/mạo động từ` và character diff sai cho advise/advice.
- **Root cause:** Explanation coverage đo chỉ có text không rơi fallback. Nó không đo tính chính xác ngôn ngữ.
- **Impact:** 100% coverage có thể đi cùng 0–low explanation accuracy.
- **Proposed solution:** Tách resolution facts, renderer facts và human review accuracy.
- **Regression risk:** Quá strict có thể đưa factual explanations sang fallback.
- **Acceptance criteria:** Human/closed-fact accuracy cho từng evidence class trên unseen set.

#### ISSUE-05 — Benchmark engine đánh thấp alternate correction

- **Severity:** P2
- **Files:** [evaluation.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/writing-benchmark/evaluation.ts:1)
- **Evidence:** GAR-09E mixed: TP 1, FP 1, FN 1 trong khi output sửa `are` đúng và `advise -> advice` đúng nhưng thiếu determiner. Strict và equivalent đều đánh edit không hoàn chỉnh.
- **Root cause:** Gold correction matching theo anchor/overlap/effective replacement. Nó không reject incomplete correction như `a useful advice` nếu không nằm Gold; nó đánh FP/FN dựa edit units thay vì final-state equivalence.
- **Impact:** KPI không phân biệt correction hợp lệ một phần và correction sai hoàn toàn.
- **Proposed solution:** Thêm human-review and final-sentence correctness; giữ diagnostic detection metrics riêng.
- **Regression risk:** Không nên sửa Gold Dataset hoặc công thức để ép pass.
- **Acceptance criteria:** Mixed benchmark có correction completeness, semantic preservation và alternate equivalence riêng.

### E. Suspected Root Causes

- Gemini có thể quá tập trung vào draft correction hiện có thay vì thực hiện independent full-sentence scan, dù prompt có yêu cầu fresh scan.
- 429 có thể là account-level/project/provider-side bucket khác với remaining request/token headers; dữ liệu hiện tại không đủ xác định loại quota.
- RAG retrieval có thể ảnh hưởng explanation hoặc cung cấp context, nhưng không thay thế LLM detection.
- Strict evidence schema có thể làm một correction valid bị reclassified hoặc explanation fallback, nhưng không là root cause chính của countability omission trong GAR-09E.

### F. Detection and Correction Audit

Chưa có deterministic grammar engine đầy đủ. Hệ thống chủ yếu dùng LLM và closed checks:

- Primary/secondary prompt scan có kiến thức broad.
- Local fact resolver có `linguistic-facts.ts` cho một số irregular tense, être/avoir agreement, complement.
- Countability/determiner còn thiếu general linguistic consistency.
- `a useful advise/advice` là dependent correction: head noun replacement `advise -> advice` làm nguyên tắc countability xuất hiện, còn determiner vẫn phụ thuộc noun count.

Primary detection được GAP: GAR-09E cho primary two edits, và secondary cập nhật lại vocabulary thành narrow grammar edit. Primary không bỏ sót hoàn toàn, nhưng secondary không ADD or adjust noun phrase đầy đủ.

Secondary review có `draft.correctedText`; code review payload truyền draft, which includes correctedText. `review-merge` áp dụng merged edits. Tuy nhiên không có pass backend final-state.

### G. Secondary Review Audit

- KEEP: giữ correction/evidence/revision hoặc change explanation.
- UPDATE: overlap được yêu cầu và effective span giảm sẽ downgrade hoặc retain draft.
- REJECT: loại correction.
- ADD: parse original anchor, check overlap, budget.
- SPLIT: chỉ nếu independent và reconstructed replacement đúng.
- Missing/invalid decision: partial.
- Correction ID: immutable based on draft start/end.
- GAR-09B và 09B.2 làm merge an toàn hơn, nhưng GAR-09B.2 cho phép context overlap resolution khi hợp lý và không tự động bỏ thêm edit độc lập.

Gap: không có “final correctness contract” sau ADD/UPDATE/KEEP.

### H. Verification Integrity Audit

- `verified`: chỉ do `outcome === "reviewed"` tại projection.
- `assessed`: direct, independent, fallback and non-reviewed outcomes.
- `unsafe`: chưa thấy được projection trong current paths; type tồn tại.
- `reviewStatus complete`: merge không partial/invalid.
- `reviewStatus partial`: missing/invalid/addition conflict/retain draft.
- `reviewStatus failed`: provider/review contract failure.
- `assessmentStatus completed/failed/processing`: persistence state.
- `providerPath`: `review`, `independent`, `partial_review`, `draft_fallback`, `direct`.
- `outcome`: `reviewed`, `independent`, `fallback`, `direct`.

Điểm quan trọng: two providers đồng thuận không luôn đồng nghĩa complete linguistic correctness. Frontend hiện chỉ hiển thị verified/assessed đồng bộ và không giải thích khác biệt.

### I. Explanation Accuracy Audit

Coverage tại GAR-09E:

- Mixed: 2/2 explanations non-fallback.
- C1: 1/1 non-fallback.
- Explanation fallback: 0.

Nhưng coverage không đo:

- equipment: uncountable noun chưa được xác minh ở mọi correction.
- advice: part-of-speech change.
- advise/advice: explanation trong checkpoint mô tả sau adjective dùng uncountable noun, đúng hướng nhưng không mô tả countability/determiner issue còn lại.
- terminology: sai historical findings ngoài checkpoint.

Đề xuất: ưu tiên factual character diff và closed linguistic facts thay vì tin Explanation text của LLM.

### J. Hybrid RAG Audit

- RAG retrieval: metadata + keyword + optional vector, RRF/candidate merge.
- Language isolation: rule retrieval dùng `query.language`.
- Adaptive retrieval: bounded by budget/deadline.
- Checkpoint GAR-09E mixed: `knowledgeEnabled: true`, `knowledgeCount: 0`, `retrievedCount: 0`.

Với kiểm thử này, RAG không tạo correction completeness. Hệ thống vẫn hoạt động nhờ LLM primary/secondary.

Nếu không có dữ liệu: pipeline assessment tiếp tục, không block.
RAG can reduce knowledge noise but is not correction completeness engine.
Knowledge rules may constrain explanations, but prompt remains independent of KB for detection.

### K. Provider Reliability Audit

- Groq primary and Gemini secondary; Gemini primary/configured opt-in supported.
- Provider-specific token budget and Gemini response schema.
- Groq 429: code captures HTTP 429 and quota headers, but:
  - remaining requests/tokens và reset headers có thể không cùng bucket;
  - không có trạng thái quota của daily/minute/provider-side account rõ ràng;
  - `AI_HTTP_429` is reason for cooldown regardless high remaining values.
- 503: separate retry behavior.
- Persistent cooldown: provider-local process state.
- Gemini may be primary when quality/stability is acceptable and free-tier policy permits, but current evidence not enough to make it default.
- Max logical calls remains 2.

### L. Benchmark Accuracy Audit

GAR-09E:

- Two successful rows, no execution errors.
- Anchor passed: 2/2.
- Explanation coverage: 1.0.
- Mixed: detection F1 0.5; C1: 1.0.
- Overall precision/recall/F1: 0.667.

Một phương án valid khác Gold cũng có thể bị strict-match phạt. Multiple corrections gộp/tách được hỗ trợ by overlap equivalence, nhưng benchmark still unit matches edits and not final text completeness.

Benchmark engine tests:

- 28/28 passed.
- Tests cover exact, missing, wrong replacement, style, task, unsafe, duplicate and aggregate.
- They do not prove live linguistic quality.

### M. Regression Test Results

Executed:

- `npm run typecheck`: PASS.
- `npm run test:writing`: 258/258 PASS.
- `node --experimental-strip-types --test tests/gar-provider-cooldown.test.mjs`: 3/3 PASS.
- Benchmark tests: 28/28 PASS.
- `git diff --check`: PASS.
- Total: 289/289 PASS.

Mock coverage includes:

- GAR-09B dependent UPDATE span coverage.
- GAR-09B.2 overlap resolution.
- GAR-09E Gemini schema and JSON fence recovery.

Coverage gap: no test asserts “She gave me a useful advise” final state must not remain `a useful advice`.

### N. Architecture Alternatives

#### A. Keep architecture, improve Primary Detection

- Correction Accuracy: Medium
- Completeness: Medium
- Explanation: Medium
- English/French: Medium
- Generalization: High in LLM
- False Positive: Medium
- Latency: Low impact
- Quota: None additional
- Maintenance: Low
- Recommended: partial, insufficient alone

#### B. Redesign Secondary Review for independent final-state scan

- Correction Accuracy: High
- Completeness: High
- Explanation: Medium
- Generalization: Medium/High
- Latency: Same two calls if prompt redesign
- Quota: unchanged
- Complexity: Medium
- Risk: Medium
- Recommended: most promising minimal change

#### C. Deterministic Linguistic Consistency Layer

- Covers countability, determiners, agreement, complements.
- High correctness for selected constructions.
- False positives require conservative contexts.
- Good for two-call limit.
- Recommended with B.

#### D. Local/self-hosted LanguageTool

- Good broad grammar coverage.
- English/French support limited to rules/config and local quality.
- Extra maintenance/process/dependencies.
- Not yet justified.

#### E. Hybrid LLM + rule-based engine

- Best balance in principle.
- Must remain focused and not become full grammar engine.
- Highest architecture complexity.
- Potentially strongest final-state completeness.

### O. Recommended Architecture — TO-BE

Giữ LLM-first + two-call architecture:

1. Primary: broad detection.
2. Secondary: independent final-state review on original text and simulated full correction.
3. Backend: merge and deterministic consistency pass.
4. Final projection: only verified after provider review and consistency pass.

The first implementation should add no third LLM call:

- Improve secondary contract.
- Require secondary to return a final-state verification list or explicit dependent ADD/UPDATE.
- Add only closed English/French consistency checks for countability/determiners and agreement.

### P. Prioritized Implementation Roadmap

1. P0: Add final corrected-text completeness check in mocked unit tests.
2. P0: Fix `a/an/the`, countability and uncountable noun phrase states.
3. P1: Separate provider-agreement status from linguistic completeness status.
4. P1: Upgrade benchmark human review and alternate correction completeness.
5. P1: Add no-result RAG case coverage.
6. P2: Add more closed linguistic fact modules.
7. P2: Consider LanguageTool only after rule gaps from a local prototype are measured.

### Q. Final Go/No-Go Decision

**CONDITIONAL GO — Targeted architecture improvements required**

Kiến trúc có thể tiếp tục và không cần redesign ngay. Tuy nhiên không nên tiếp tục tăng chỉ số benchmark hoặc thêm technology trước khi sửa correction completeness và verification semantics.

### Câu trả lời kết luận bắt buộc

1. **Nguyên nhân gốc khiến sửa chưa đầy đủ:** Secondary Review không có final-state correctness guarantee sau toàn bộ merge; effective span không thay thế linguistic completeness.
2. **Thuộc lỗi của LLM, Prompt, Backend, RAG hay tổ hợp:** Kết hợp Prompt/LLM behavior và Backend thiếu final consistency pass. RAG không phải root cause trong checkpoint GAR-09E.
3. **Có module dư thừa?** Hiện chưa có bằng chứng module rõ ràng dư thừa. RAG, explanation, benchmark và provider cooldown đều phục vụ trách nhiệm riêng.
4. **Bản vá trước tạo xung đột/regression?** GAR-09B/09B.2 ngăn mất span và overlap, nhưng chưa kiểm tra final-state completeness. Chúng làm merge an toàn hơn, không tạo root regression bị xác nhận.
5. **Có thực sự cần LanguageTool?** Chưa. Cần đo rule gap bằng audit/mock trước.
6. **Hai LLM calls có đủ cải thiện?** Có, nếu Secondary được yêu cầu review final corrected text và backend thực hiện consistency guard.
7. **Tiếp tục GAR-09B.3 hay đổi hướng?** Tiếp tục current architecture bằng GAR-09B.3 kiểu targeted final-state review, không redesign.
8. **Một bản vá hiệu quả nhất:** Thêm deterministic countability/determiner consistency check cho final corrected text, bắt đầu bằng uncountable noun + adjective phrase.
9. **Production?** Chưa fully qualified. Architecture usable nhưng correction completeness và verification semantics còn gap.
10. **Bằng chứng còn thiếu:** Live repeatability, human linguistic review của unseen cases, full 144 benchmark only with approval, and final-state metrics.

---

<a id="source-ga-readme-md"></a>

## Generalization Acceptance (GA-01 to GA-06)

**Tài liệu nguồn:** `GA-README.md`

Additive toolkit; no production changes. Run from project root with existing free-tier environment.

    WRITING_LFA_PRIMARY=groq node --conditions=react-server --env-file-if-exists=.env --env-file-if-exists=.env.local --import tsx scripts/benchmark-writing-generalization.ts fresh en 1

Repeat with fr. Filters also support fixture ID and en-A1 etc. Reports are saved after each case. Stop if provider quotas are exhausted. No expected answers are passed to assessWriting. Style cases always require manual review; optional stylistic suggestions must not be treated as grammatical errors. Mixed cases combine other fresh cases, so results are correlated. Review alternative valid corrections manually, including typography and gender ambiguity. Compare final feedback with source and expected corrections; inspect primary/secondary diagnostics, added/rejected edits, anchor validity and explanation text. Missing/fallback explanations count as not useful. Report error-level recall and precision separately from case exact match; do not count clean cases as detected errors. Review taskMatch separately. No live API or full typecheck performed in packaging environment.

---

<a id="source-lfa-06-final-md"></a>

## LFA-06 Final — Architecture Consolidation

**Tài liệu nguồn:** `LFA-06-Final.md`


- LFA06D: unconditional LFA dispatch; existing context and word limit retained.
- LFA06E: remove 16 legacy modules (5,390 physical lines); retire two legacy-specific suites (162 top-level test declarations); retain three preprocessing tests and add two context tests. Keep all other suites and persisted DTO fields.
- LFA06F: benchmark accepts only lfa; legacy comparison requires pre-migration tag. Obsolete flags in supplied TypeScript: WRITING_LFA_ENABLED, WRITING_UNIFIED_RESOLVER_ENABLED, WRITING_SECONDARY_DETECTION_ENABLED, AI_WRITING_CROSS_MODEL_ENABLED, WRITING_AI_DEBUG_CONTENT. Remove from local/deployment config only after checking other consumers. Keep WRITING_LFA_PRIMARY, WRITING_KNOWLEDGE_FIRST_ENABLED, retrieval flags and free-provider policy.

Apply on top of 06A and 06B. Commit a clean checkpoint and tag writing-pre-lfa06-final first. Apply git patch with git apply --check, then git apply. Full typecheck, test:writing and live smoke required locally. Rollback by reverting migration commit or redeploying checkpoint; old flag no longer selects legacy. No database migration.

Validation: 30 isolated tests passed using TypeScript compilation and a server-only stub for the context test. Full suite/build/live not executed: supplied source is partial and dependencies unavailable. Known quality issues BUG-LFA-01 through 07 deferred to LFA-07; no correction logic changes. Style suggestions, per-feedback references and detailed error codes are not emitted by LFA; old schema retained. Legacy tests remain recoverable from checkpoint. Audit limited to supplied source; check whole repository for remaining imports/config consumers.

---

<a id="source-lfa-06-independent-architecture-audit-md"></a>

## LFA-06 — Independent Architecture Audit

**Tài liệu nguồn:** `LFA-06-Independent-Architecture-Audit.md`


**Loại công việc:** Independent, read-only architecture review
**Ngày:** 2026-12-07
**Phạm vi:** Writing AI từ submission API đến persistence và editor highlighting
**Change ID:** LFA-06

### 1. Executive Summary

Kiến trúc hiện tại đã có một orchestration LLM-First thực sự ở đường chạy production: feature gate `WRITING_LFA_ENABLED=true` chuyển `assessWriting()` sang `runLLMFirstProduction()`, thay vì chạy pipeline legacy [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts:32). Đường LFA có tối đa hai logical LLM calls: draft/assessment và cross-provider review; provider fallback/retry nằm trong gateway [llm-first.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/experimental/llm-first.ts:98), [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts:567).

Kết luận quan trọng:

1. **Pipeline LFA hiện là ứng viên production thực**, không phải prototype bị cô lập: route submission gọi `assessWriting()`, `assess.ts` dynamic-import production runner, runner gọi RAG tùy chọn, assessment hai lượt và projection feedback [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts:118), [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:9).
2. **Legacy không phải là một module duy nhất**. `legacy-assessment.ts` điều phối ít nhất chín stage/module; ngoài ra toàn bộ candidate lifecycle, detector, verifier, registry, resolver, recovery và final consistency vẫn tồn tại cho nhánh legacy [legacy-assessment.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/legacy-assessment.ts:39).
3. Không tìm thấy circular dependency kiểu relative import trong `lib/writing/` ở snapshot đã đo. Tuy nhiên dependency graph vẫn phức tạp do legacy giữ 123 relative import edges và 9.239 LOC.
4. RAG hiện được dùng như supporting context trong LFA, retrieval không chặn assessment và các rule không được dùng làm mandatory correction gate [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:11).
5. LFA đã kiểm soát exact anchor, overlapping edits, dependent spans, correctedText consistency, max corrections, repeated quote, EN/FR và task feedback bằng backend; các guards này là đúng và nên giữ [llm-first.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/experimental/llm-first.ts:14).
6. Không có independent semantic-preservation verification hình thức trong LFA. Bảo toàn ngữ nghĩa chủ yếu phụ thuộc prompt, exact-edit simulation, extreme rewrite rejection và two-provider review. Đây là risk cần benchmark trước khi xóa legacy; không nên thêm verification layer mới nếu chưa chứng minh lớp review hiện không đủ.
7. Tên thư mục `experimental/` là naming debt, không phải evidence về isolation runtime: cả production và test đều import trực tiếp các module này [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:3), [writing-llm-first.test.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/tests/writing-llm-first.test.ts:1).
8. Test tập cấu hình mặc định không bao gồm `tests/writing-llm-first.test.ts` trong `test:writing`; test đã được chạy trực tiếp riêng trong audit này và đạt 25/25.

### 2. Current Architecture

#### 2.1 Submission-to-feedback flow

1. `WritingWorkspace` gửi văn bản, HTML, requestId và prompt version đến submission route [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:84).
2. Route xác thực user, tạo khóa attempt ổn định theo user/prompt/requestId, kiểm tra prompt version, lưu revision `processing/completed/failed`, gọi `assessWriting()` và serialize revision [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts:42).
3. Route replay trả lại revision completed hiện có theo idempotency; route không xem lại provider nếu revision đã completed [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts:92).
4. `assessWriting()` tạo context, word-limit feedback và dispatch theo `WRITING_LFA_ENABLED === "true"` [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts:32), [assessment-context.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/assessment-context.ts:39).
5. Khi LFA bật, production runner truy xuất note RAG tùy chọn, chạy assessment/review, project feedback và append word-limit feedback [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:9).
6. Mongo schema validate anchor, revision ownership và feedback kind; existing revisions/submissions vẫn compatible với common feedback schema [WritingAttempt.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/WritingAttempt.ts:16), [writing/schemas.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/writing/schemas.ts:65).
7. UI chỉ render language/prompt/style feedback đã được filter; LFA `assessed`/`verified` đều có thể render language feedback, nhưng không hiển thị internal status như trạng thái verification [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:27).
8. Editor lấy anchor exact offsets và dựng ProseMirror decorations; invalid/unsafe anchor không highlight [editor-highlight.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/editor-highlight.ts:20).

#### 2.2 LFA execution

- Số logical calls: một call `direct`; hoặc primary call + independent secondary call/review. Có independent fallback nếu primary call thất bại; primary và secondary không được trùng provider [llm-first.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/experimental/llm-first.ts:98).
- Trong review, data có `draft.correctedText`; review cũng nhận toàn bộ original text, sentence map, task criteria và reference notes. Đây là một cross-model self-review, không phải legacy detector+candidate+verification [llm-first.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/experimental/llm-first.ts:111).
- Provider gateway áp dụng free-tier policy, provider list, timeout/retry; production LFA overrides primary/fallback thành provider chính xác cho từng logical call [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:32), [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts:64).

#### 2.3 Legacy execution

Nhánh legacy có detection call, candidate normalization/retrieval, second verification call, optional secondary recovery, native/legacy resolution, và final consistency [legacy-assessment.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/legacy-assessment.ts:39). Khi gate LFA tắt, đường chạy vẫn chọn nhánh này. Vì lý do này, legacy components không được coi là unreachable chỉ vì production hiện đang chạy LFA theo gate.

### 3. Dependency Graph

#### 3.1 Metrics measured

| Scope | TypeScript files | LOC |
|---|---:|---:|
| `lib/writing/` | 38 | 9.239 |
| `lib/ai/` | 6 | 2.137 |
| Writing submission API routes | 4 | 298 |
| `src/models/` (toàn bộ models scope, không chỉ Writing) | 22 | 2.332 |
| `components/skills/` | 18 | 7.058 |
| Writing tests | 11 | 6.242 |

`lib/writing/` có **123 relative import edges** được đo bằng static TypeScript import/from matching. Không tính package imports, dynamic import alias, hay call graph. Không phát hiện SCC/circular relative import trong snapshot này.

#### 3.2 Major modules

| Module | LOC | Role |
|---|---:|---|
| `rule-search.ts` | 2.545 | Hybrid RAG, metadata/keyword/vector retrieval |
| `verify-feedback.ts` | 1.212 | Legacy verification, scope, revision/projection |
| `contracts/verification-contract.ts` | 853 | Legacy/native contract, grounding, recovery |
| `feedback-processing.ts` | 537 | Legacy normalization/anchor/validation |
| `legacy-assessment.ts` | 442 | Legacy orchestration |
| `candidate-lifecycle.ts` | 397 | Legacy detection-to-candidate pipeline |
| `verification-stage.ts` | 266 | Legacy verification call |
| `final-consistency.ts` | 259 | Legacy final batch consistency |
| `candidate-registry.ts` | 258 | Legacy/native candidate state |
| `final-feedback-builder.ts` | 238 | Legacy projection |
| `correction-resolver.ts` | 186 | Legacy/native resolution |
| `recovery-stage.ts` | 168 | Secondary detection recovery |
| `llm-first.ts` | 132 | LFA envelope, exact edits, review/recovery |
| `lfa-projection.ts` | 37 | LFA feedback projection |
| `llm-first-production.ts` | 39 | LFA production adapter |

#### 3.3 Direct/indirect dependencies

- LFA production: `assess.ts` -> `llm-first-production.ts` -> `llm-first.ts` + `rule-search.ts` + `atomic-edit.ts` + `assessment-context.ts` + `lfa-projection.ts`.
- LFA `rule-search.ts` phụ thuộc `embedding.ts`, `types.ts`, `error-taxonomy.ts`.
- Legacy: `legacy-assessment.ts` trực tiếp điều phối 11 module; nó dùng candidate lifecycle, registry, verification, knowledge context, resolver, recovery và final builder.
- Persistence: submission route -> `WritingAttempt`/`WritingPrompt` -> shared Writing schema [WritingAttempt.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/WritingAttempt.ts:47), [writing/schemas.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/writing/schemas.ts:65).
- Highlight: `WritingWorkspace` -> `ActivityEditor`/shared feedback anchor -> `editor-highlight.ts` [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:114), [editor-highlight.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/editor-highlight.ts:48).
- Dynamic imports: `assess.ts` động import đúng một production branch; legacy hoặc LFA module được tải tùy gate [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts:46).

#### 3.4 Circular dependencies and dead-code assessment

- **Không đo được circular dependency hiện tại** trong static relative graph của `lib/writing/`.
- Không có đủ bằng chứng để gọi legacy modules “unreachable”: chúng được selected tại runtime qua feature gate và được import/test trực tiếp.
- Candidate modules có thể giảm reachability sau khi gate migration hoàn tất, nhưng phải migration parity trước.
- `detection-contract.ts`, `feedback-processing.ts`, `verify-feedback.ts` và toàn bộ stage legacy có zero hoặc chỉ legacy callers; vẫn không phải dễ remove trước một rollback gate.
- `writing-llm-first.test.ts` không nằm trong `test:writing`. Đây là test-only coverage gap, không phải module dead code.
- `scripts/benchmark-writing-llm-first.ts` là benchmark-on-demand; không được package script hóa.

### 4. Complexity Metrics

- `lib/writing/` ~9.239 LOC gồm cả LFA, legacy và RAG.
- `rule-search.ts` alone ~2.545 LOC; đây là RAG/admin shared infrastructure, không phải legacy detector.
- Legacy orchestration khoảng 442 LOC, còn hàng nghìn LOC phụ thuộc.
- LFA production core thực tế khoảng 208 LOC (132 + 37 + 39 + 43 atomic edit), trước các shared module.
- Logical LLM calls trong LFA: 1 direct; tối đa 2 review; primary failure cũng dùng 2 independent logical calls.
- Retrieval: tối đa một pre-assessment RAG retrieval trong production LFA khi knowledge gate bật; review không thực hiện retrieval bổ sung.
- Validation stages LFA: envelope, correction shape, exact sentence/quote/occurrence, overlap/atomic simulation, correctedText consistency, extreme rewrite, feedback budget, task criteria, partial-sentence recovery.
- Gateway retries: HTTP/retry nằm ngoài logical call; có thể tạo nhiều HTTP attempts nhưng không làm assessment call vượt quá hai logical decisions.

### 5. Legacy Module Classification

| Component | Classification | Responsibility and evidence | Callers/dependencies | Risk | Required migration |
|---|---|---|---|---|---|
| `pipeline/legacy-assessment.ts` | **DEFER** | Orchestrator detector→candidate→verification→resolver→feedback | `assess.ts` fallback branch; imports stage modules | Cao: rollback/compat path | Chỉ xóa sau migration parity và rollback gate |
| `pipeline/detection-stage.ts` | **REMOVE** sau parity | Một detection LLM call và pre-detection RAG | Legacy assessment; rule search | Trung-cao: mất detection-only behavior nếu benchmark không phủ | Không cần trước khi LFA trả đủ correction coverage |
| `detection-contract.ts` | **REMOVE** sau parity | Parse detection response và limit | Candidate lifecycle/detection stage | Thấp-trung | Thay bằng LFA envelope; giữ export limit tới lúc shared limit đổi |
| `pipeline/candidate-lifecycle.ts` | **REMOVE** sau parity | Normalize, validate, consolidate, RAG, candidate creation | Legacy assessment and RAG/verify modules | Cao | Chứng minh LFA fixes independent/dependent/EN/FR |
| `pipeline/candidate-registry.ts` | **REMOVE** sau parity | Legacy candidate/hypothesis state | Legacy assessment; resolver; RAG context | Cao: provenance | Không cần registry nếu không còn nhánh legacy |
| `pipeline/verification-stage.ts` | **REMOVE** sau parity | Verification call và native/legacy response | Legacy assessment | Cao | Thay bằng cross-model review LFA đã có |
| `verify-feedback.ts` | **REMOVE** sau parity | Legacy verification/scope/revision logic | Verification stage, lifecycle, recovery, final builder | Cao | Tách shared atomic/scope components trước; không xóa nếu scope guard test mới chưa tồn tại |
| `contracts/verification-contract.ts` | **MERGE/REMOVE** | Native/legacy contract grounding/recovery | Legacy assessment/resolver/verify | Cao | Sau khi không còn legacy/native contracts |
| `contracts/reference-dictionary.ts` | **REMOVE** sau parity | Legacy reference payload compression | Verification stage | Thấp-trung | Được thay RAG notes optional |
| `pipeline/correction-resolver.ts` | **REMOVE** sau parity | Legacy/native candidate resolution/conflict | Legacy assessment | Trung-cao | LFA không cần candidate resolver |
| `pipeline/recovery-stage.ts` | **REMOVE** sau parity | Secondary detection recovery | Legacy assessment | Trung-cao | Review partial recovery đã thay thế một phần |
| `pipeline/final-feedback-builder.ts` | **REMOVE** sau parity | Merge, cap và legacy final consistency | Legacy assessment | Trung-cao | LFA projection đơn giản |
| `correction/final-consistency.ts` | **REMOVE** sau parity | Legacy final atomic/consistency guard | Final feedback builder | Trung-cao | Giữ atomic edit shared; bỏ class-level legacy guard |
| `feedback-processing.ts` | **REMOVE** sau parity | Legacy normalization/validation/consolidation | Lifecycle/recovery/final/verify | Cao | Migration cần retained edit normalizer mới chỉ ở LFA |
| `pipeline/knowledge-context.ts` | **REMOVE** sau parity | Legacy knowledge reference reconciliation | Legacy assessment | Trung | RAG references trong LFA chưa được attached nếu không cung cấp entry refs |
| `pipeline/pipeline-audit.ts` | **REMOVE** cùng legacy | Internal counters for legacy stages | Legacy assessment | Thấp | Không hiển thị student |
| `experimental/llm-first.ts` | **REFACTOR** | Core LFA assessment/review/anchor guard | Production runner, tests, benchmark | Trung | Rename/merge to production location; vẫn giữ logic |
| `experimental/lfa-projection.ts` | **MERGE** | Projection LFA -> `WritingFeedback` | Production runner/tests | Thấp | Move or inline vào production module |
| `pipeline/llm-first-production.ts` | **KEEP/REFACTOR** | Production LFA adapter/RAG | `assess.ts` | Thấp-trung | Rename production and slim if needed |
| `pipeline/assessment-context.ts` | **KEEP** | Sentence/chunk/context/word budget | LFA and legacy | Thấp | Shared |
| `preprocess.ts` | **KEEP** | Sentence segmentation, chunks | LFA and legacy | Thấp | Shared exact sentence IDs |
| `correction/atomic-edit.ts` | **KEEP** | Atomic edit simulation and overlap | LFA and legacy | Trung | Shared final integrity primitive |
| `rule-search.ts` | **KEEP** | Hybrid RAG | LFA, legacy, admin | Cao | Preserve RAG/Hybrid RAG |
| `embedding.ts`/`rule-store.ts`/`rule-search.ts` admin | **KEEP** | Ingestion, approval, embedding | Admin and worker | Cao | Preserve admin/worker policy |
| `import-jobs.ts`, `ingestion.ts` | **KEEP** | Import and worker | Admin worker | Cao | Preserve ingestion |
| `editor-highlight.ts` | **KEEP** | Exact editor highlight | Workspace | Trung | Preserve anchor compatibility |

### 6. Feature Parity Matrix

| Feature | Legacy | LFA | Evidence | Criticality |
|---|---|---|---|---|
| Independent grammar/spelling/vocab/structure | Detection+verifier | Single-model first pass + cross-model review | `llm-first.ts:95`, `llm-first.ts:111` | Essential |
| Assignment requirements | Candidate/type and task extraction | Separate `taskFeedback` | `llm-first.ts:95`, `llm-first.ts:57` | Essential |
| Word-limit feedback | Assessment context legacy/final | Shared before LFA dispatch | `assessment-context.ts:39`, `assess.ts:14` | Essential |
| Dependent corrections | Candidate/atomic spans | One large or separate non-overlap spans; atomic simulation | `llm-first.ts:95`, `llm-first.ts:14` | Essential |
| Semantic preservation | Prompt+scope/verifier | Prompt; review; extreme rewrite and edit consistency | `llm-first.ts:95` | Essential; LFA needs benchmark |
| RAG knowledge | Detection/retrieval/verification | Optional pre-assessment notes, max 8 | `llm-first-production.ts:9` | Supporting, not mandatory |
| Knowledge references | Legacy candidate/knowledge context | LFA currently projects no rule references | `lfa-projection.ts:5` | Optional unless source evidence requires |
| English/French | Coverage via pipeline | `language`, sentence segmenter, review and test | `llm-first.ts:95`, test | Essential |
| Exact anchor | Normalize/validate/scope | Exact quote + occurrence/sentenceId + narrowed spans | `llm-first.ts:14` | Essential |
| Editor highlighting | Shared anchor schema | Shared anchor schema/status filter | `editor-highlight.ts:48` | Essential |
| Provider fallback | Legacy provider gateway/cross-model | Gateway fallback + independent secondary provider | `provider.ts:567`, `llm-first.ts:98` | Essential |
| Partial response recovery | Sentence recovery in legacy | Sentence-batch review recovery preserving draft | `llm-first.ts:68` | Essential |
| Existing submissions | Shared Mongo revision schema | Shared Mongo schema and route replay | `submissions/route.ts:92`, `WritingAttempt.ts:16` | Essential |
| Style suggestions | Legacy kind support | Type supports feedback kinds but LFA instruction does not emit style category; task feedback only | `types.ts:51`, `llm-first.ts:95` | Optional/review |
| Error taxonomy | Legacy taxonomy/errorCode | LFA categories only: grammar/spelling/vocabulary/sentence_structure | `llm-first.ts:1`, `types.ts:51` | Essential category; detailed errorCode optional |
| Verification status | verified/unverified/unsafe | projection sets `verified` only for full review, otherwise `assessed` | `lfa-projection.ts:5` | UI filters both; status internal |

### 7. Architectural Risks

1. **Semantic safety không được chứng minh bằng implementation độc lập.** LFA phụ thuộc prompt và review cross-model; backend không so sánh subject/polarity/action/intent theo trật tự hình thức. Extreme rewrite rejection chỉ là một guard rất thô.
2. **Fallback có thể hiển thị draft chưa review.** Nếu schema/review thất bại nhưng draft hợp lệ, outcome là `fallback` và projection đổi thành `assessed`; UI render language feedback. Điều này không hiển thị trạng thái nội bộ nhưng có thể làm feedback giống review hoàn tất.
3. **Partial review recovery có thể mất edit.** `recoverReview` chỉ giữ draft hoặc whole recovered sentence batches; nó tránh mix failed sentence, nhưng không có bằng chứng live/benchmark cho mọi dependent sentence.
4. **RAG references are absent in LFA.** Hybrid RAG vẫn truyền reference notes cho provider nhưng projected feedback không có `references`; tính năng knowledge references không được giữ.
5. **Test suite omission.** `tests/writing-llm-first.test.ts` không nằm trong `npm run test:writing`; một người chạy test mặc định không biết LFA bị fail.
6. **Feature gate plus legacy implementation doubles architecture.** Hai pipeline, nhiều contract và stage vẫn shipped trong production bundle. Đây là rollback capacity, nhưng không phải giữ vĩnh viễn.
7. **Provider fallback semantics.** `generateWithFallback` có retry và fallback theo config; production wrapper tự ép provider vào cả primary/fallback. Logical call count remains at two, but HTTP attempts/retries can exceed if gateway config retries.
8. **Live AI evidence chưa được test trong audit.** Mock tests chứng minh contract/anchor, không chứng minh correction quality provider thật.
9. **No worker for assessment.** Submission route calls assessment synchronously and persists later; writing worker only import/embedding, not assessment [writing-worker.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/writing-worker.ts:1).
10. **Schema compatibility.** LFA feedback uses common fields and anchor schema. Mongo validation already prevents invalid anchor, but route failure path returns 503 and sets `failed`; this is established behavior.

### 8. Alternative Architecture Comparison

#### A. Minimal cleanup

Giữ cả hai pipeline, đổi tên LFA, tách projection, thêm test script và xóa naming duplication.

- Maintainability: trung bình
- Correction quality: không đổi
- Runtime: ít thay đổi
- Effort: thấp-trung
- Regression: thấp
- Rollback: cao
- **Nhận định:** phù hợp trước khi có parity evidence.

#### B. Complete migration to a single LFA pipeline

Xóa legacy assessment/stages sau parity gate.

- Maintainability: cao
- Correction quality: phụ thuộc benchmark và live review
- Runtime: thấp hơn nhánh legacy
- Effort: cao
- Regression: cao
- Rollback: chỉ an toàn với git/release gate
- **Nhận định:** mục tiêu dài hạn phù hợp.

#### C. Further consolidation

Gộp RAG, atomic edit, exact projection, provider review thành một “all-in-one validator”.

- Maintainability: thấp hơn nếu vocabulary/provenance/inngestion mixed
- Correction quality: chưa chứng minh tăng
- Runtime: không chắc giảm
- Effort: cao
- Regression: rất cao
- Rollback: kém
- **Nhận định:** không khuyến nghị; gộp guard không tạo invariant, chỉ làm root lớn hơn.

**Recommendation:** chọn **A trước, sau đó B theo các Change ID**, không chọn C.

### 9. Recommended Target Architecture

1. Một public entry `assessWriting()` giữ backward compatibility.
2. Một LFA production module làm assessment/review adapter.
3. Chỉ một envelope core: exact quote/occurrence/sentenceId, corrected text, feedback, task feedback.
4. Chỉ một shared exact-edit primitive: sentence segmentation, atomic simulation, overlap, anchor narrowing và correctedText consistency.
5. RAG là optional supporting retrieval, không gate corrections.
6. Provider gateway giữ free-tier/free-provider/fallback policy.
7. Student feedback model giữ language/prompt/style kinds và exact anchors; internal status không render.
8. Legacy stage modules được giữ trong một compatibility window, sau đó xóa chỉ khi parity và live benchmark đạt.

### 10. Proposed File Removal and Modification List

#### Modify

- `package.json`: thêm `tests/writing-llm-first.test.ts` vào `test:writing` hoặc tạo script riêng được CI discover.
- `lib/writing/assess.ts`: giảm remaining legacy branch sau migration parity.
- `lib/writing/pipeline/llm-first-production.ts`: đổi tên/narrow production responsibilities.
- `lib/writing/experimental/llm-first.ts`: move from experimental folder to production pipeline name; không đổi semantics trước parity.
- `lib/writing/experimental/lfa-projection.ts`: merge projection hoặc rename as production projection.
- `lib/writing/pipeline/assessment-context.ts`: giữ shared context/word-limit.
- `lib/writing/correction/atomic-edit.ts`: keep shared primitive.
- `lib/writing/rule-search.ts`, `embedding.ts`, `rule-store.ts`, ingestion/worker: keep with no removal.
- `lib/writing/types.ts`: keep shared feedback schema; remove legacy-only fields only after consumers migrate.
- `components/skills/WritingWorkspace.tsx`/`editor-highlight.ts`: keep; add regression for LFA-only and old revisions.

#### Candidate deletion after approval

- `lib/writing/pipeline/legacy-assessment.ts`
- `lib/writing/pipeline/detection-stage.ts`
- `lib/writing/detection-contract.ts`
- `lib/writing/pipeline/candidate-lifecycle.ts`
- `lib/writing/pipeline/candidate-registry.ts`
- `lib/writing/pipeline/verification-stage.ts`
- `lib/writing/verify-feedback.ts`
- `lib/writing/contracts/verification-contract.ts`
- `lib/writing/contracts/reference-dictionary.ts`
- `lib/writing/pipeline/correction-resolver.ts`
- `lib/writing/pipeline/recovery-stage.ts`
- `lib/writing/pipeline/final-feedback-builder.ts`
- `lib/writing/correction/final-consistency.ts`
- `lib/writing/feedback-processing.ts`
- `lib/writing/pipeline/knowledge-context.ts`
- `lib/writing/pipeline/pipeline-audit.ts`

**No deletion in LFA-06**; this report only recommends a future approved migration.

### 11. Implementation Roadmap

#### LFA-06A — Test and naming cleanup

- Add LFA test file to configured suite.
- Rename/move LFA modules out of `experimental/`.
- Merge `lfa-projection.ts` or state it clearly as compatibility.
- Acceptance: typecheck, test:writing, direct LFA test 25/25, no provider call increase.
- Rollback: revert package/module moves.

#### LFA-06B — LFA benchmark parity

- Benchmark grammar, spelling, vocabulary, structure, EN/FR, assignment, word-limit, dependent edits and clean text.
- Compare with legacy only as a measurement reference, not as correctness oracle.
- Acceptance: no regression on exact anchors, correctedText, task feedback, provider fallback, 1/2 logical calls.
- Rollback: keep legacy gate.

#### LFA-06C — Semantic safety evidence

- Create live and mock fixtures for subject/polarity/action/intent and excessive rewrite.
- Determine whether one cross-model review is sufficient; do not add third call by default.
- Acceptance: no subject/polarity/action/intent changes and no assignment rewrite.
- Rollback: keep gate.

#### LFA-06D — Legacy isolation

- Mark legacy modules behind a compatibility-only gate.
- Remove test-only imports and move remaining shared helpers.
- Acceptance: LFA route and direct tests pass with legacy branch unavailable in build.
- Rollback: feature gate.

#### LFA-06E — Legacy removal

- Delete legacy modules only after parity/live evidence and release approval.
- Update imports, tests and docs.
- Acceptance: full writing suite, test:writing, typecheck, diff check and live smoke.
- Rollback: release branch/tag containing legacy modules.

### 12. Regression and Rollback Strategy

Minimum regression set:

- clean English and French text remains no language feedback;
- independent errors are non-overlap;
- repeated quote uses sentenceId/occurrence correctly;
- dependent edits apply atomically;
- unlisted change rejected;
- budget >20 rejected;
- review missed error adds with exactly two calls;
- primary failure uses independent secondary;
- partial review preserves valid sentence;
- task feedback separated from language edits;
- assignment rewrite rejected;
- word-limit feedback retained;
- old completed revisions serialize/highlight correctly;
- RAG retrieval failure does not block LFA.

Rollback:

1. `WRITING_LFA_ENABLED=false` returns to legacy, preserving old route/model/API.
2. Keep existing submissions/idempotency and schema unchanged.
3. Do not expose review/assessment status to student.
4. Release legacy deletion only after one rollback window with benchmark evidence.

### 13. Actual Validation Results

- `npm run typecheck`: **PASS** — `tsc --noEmit` exit code 0.
- `npm run test:writing`: **PASS** — 254 tests passed, 0 failed.
- Direct LFA test: **PASS** — `tests/writing-llm-first.test.ts`, 25 passed, 0 failed.
- `git diff --check`: **PASS** for tracked worktree changes, exit code 0.
- No source code modified for this audit.
- Live provider/UI: not executed as a live AI production validation in this audit. The authenticated Writing route could not be used without session credentials; no live PASS claimed.

### 14. Limitations and Unverified Assumptions

- Static metrics use relative imports and LOC physical lines; they do not represent runtime call frequency or dynamic alias imports.
- The 123-edge graph is static, not a call graph.
- Mock tests prove structural behavior, not live provider quality.
- `.env.local` effective values and live provider credentials were not exposed or treated as evidence.
- Legacy removal parity is not proven end-to-end.
- Knowledge references in LFA remain unverified; RAG is supporting context only.
- The source worktree contains prior UWI/LFA changes; audit does not revert or retest every prior report claim.
- Live HTTP/DB/worker behavior is not fully established.

### 15. Final Recommendation

**Adopt LFA-06A through LFA-06C as a controlled minimal cleanup before any legacy deletion.**

The current architecture has a valid LLM-First production core and should not be expanded with new verification layers or “single mega-validator.” It also cannot currently justify complete legacy removal because semantic parity, live provider quality, RAG references and partial recovery need benchmark evidence.

Recommended sequence:

1. Add LFA test to standard suite.
2. Rename/relocate LFA modules.
3. Measure live and mock quality with fixed benchmarks.
4. Keep rollback gate and legacy modules isolated.
5. Delete legacy modules in a later approved Change ID only after migration parity.

---

<a id="source-uwi-01-full-writing-ai-architecture-audit-md"></a>

## UWI-01 — Full Writing AI Architecture Audit

**Tài liệu nguồn:** `UWI-01-FULL-WRITING-AI-ARCHITECTURE-AUDIT.md`


### 1. Executive Summary

Kiến trúc hiện tại là một pipeline Writing hybrid gồm:

- Pre-detection Knowledge Retrieval
- Detection
- Candidate normalization/consolidation
- Targeted retrieval
- Cross-model verification
- Revision
- Secondary recovery
- Final consistency guards
- Persistence và frontend highlighting

Hệ thống đã có lớp orchestration rõ ràng hơn các implementation trước, nhưng responsibility của verification và candidate lifecycle vẫn tập trung trong các module lớn.

**Kết luận chính:**

- Consolidation có thể loại alternative classification trước verification.
- Revision phải có evidence grounded và scope hợp lệ.
- Recovery candidate luôn `unverified` và không chạy independent verification.
- Frontend không hiển thị Knowledge Base references.
- Không có runtime/live provider replay trong audit, nên nguyên nhân chính xác của KGV-10 LIVE-01 đến LIVE-05 chưa thể khẳng định hoàn toàn.

**Kiến trúc được chọn:** **B. Current architecture is viable but requires responsibility and data-flow consolidation.**

### 2. Audit Scope and Limitations

Đã kiểm tra:

- Production entry points
- Writing pipeline
- Feedback normalization/consolidation
- Verification và revision
- Recovery
- Knowledge retrieval
- Persistence
- Frontend rendering/highlighting
- Existing tests và documentation
- Git status, typecheck và regression tests

Không thực hiện:

- Live LLM requests
- MongoDB reads/writes
- Embedding creation
- Environment changes
- Source patches
- Data modification

Do đó exact LLM output cho LIVE-01 đến LIVE-05 không thể replay.

### 3. Current Architecture Diagram

```mermaid
sequenceDiagram
    participant U as Student
    participant UI as WritingWorkspace
    participant API as Submissions API
    participant AC as Assessment Context
    participant DS as Detection Stage
    participant KB as Knowledge Retrieval
    participant CL as Candidate Lifecycle
    participant VS as Verification Stage
    participant RS as Recovery Stage
    participant FC as Final Consistency
    participant DB as MongoDB

    U->>UI: Submit “Kiểm tra bài”
    UI->>API: POST text/contentHtml/requestId/version
    API->>DB: Idempotency lookup / prompt validation
    API->>AC: Create immutable document context
    AC->>DS: Segmentation + chunks
    DS->>KB: Pre-detection retrieval
    KB-->>DS: Compact knowledge rules
    DS->>DS: Primary LLM detection
    DS-->>CL: Raw feedback
    CL->>CL: Normalize + resolve anchors
    CL->>CL: Validate taxonomy and correction
    CL->>CL: Consolidate duplicate candidates
    CL->>KB: Targeted retrieval per candidate
    KB-->>CL: References
    CL->>VS: Consolidated candidates
    VS->>VS: Cross-model verification
    VS-->>RS: Verifications + additional findings
    RS->>RS: Normalize/revalidate recovery candidates
    RS-->>FC: Recovered candidates
    FC->>FC: Anchor/scope/taxonomy/final guards
    FC-->>API: Final feedback
    API->>DB: Persist completed revision
    API-->>UI: Revision and feedback
    UI->>UI: Render feedback and editor highlights
```

### 4. Actual End-to-end Execution Flow

1. Frontend gửi text, HTML, request ID và prompt version.
2. API xác thực user, ObjectId, payload và rich-text limit.
3. API tạo deterministic attempt ID để idempotency.
4. Assessment context tạo immutable original text, sentence ranges và chunk ranges.
5. Pre-detection retrieval chạy khi flag được bật.
6. Primary Detection gọi `generateJSON()`.
7. Raw feedback được normalize, resolve anchor, validate, consolidate và retrieve targeted references.
8. Cross-model verification chạy khi còn candidate hoặc secondary recovery được bật.
9. Revision được revalidate bằng normalization và strict validation.
10. Secondary findings được normalize và simulated atomic edit.
11. Final consistency kiểm tra anchor, overlap, taxonomy, verification status và recovery groups.
12. API persist feedback hoặc chuyển revision sang `failed`.

### 5. Source File and Module Inventory

#### Inventory

- 44 Writing-related source files trong lib/writing, Writing API và frontend.
- Tổng 8.243 dòng trong các module đã đo.
- 163 test cases trong các file `tests/writing-*.test.ts`.

#### Modules lớn nhất

| Module | Dòng |
|---|---:|
| `rule-search.ts` | 2.545 |
| `verify-feedback.ts` | 1.206 |
| `feedback-processing.ts` | 526 |
| `assess.ts` | 417 |
| `candidate-lifecycle.ts` | 379 |
| `final-consistency.ts` | 259 |
| `verification-stage.ts` | 245 |
| `WritingWorkspace.tsx` | 235 |

`verify-feedback.ts` chịu nhiều trách nhiệm:

- Scope validation
- Revision revalidation
- Verification parsing/application
- Reference reconciliation
- Decision logging
- Candidate data construction
- Instruction construction

### 6. Dependency Graph

- `submissions/route.ts -> assess.ts`
- `assess.ts -> detection-stage -> rule-search`
- `assess.ts -> candidate-lifecycle -> feedback-processing -> rule-search`
- `candidate-lifecycle -> verify-feedback`
- `assess.ts -> verification-stage -> verify-feedback -> reference-dictionary`
- `assess.ts -> recovery-stage -> feedback-processing -> atomic-edit`
- `assess.ts -> final-feedback-builder -> final-consistency`

Fan-out cao nhất thuộc `verify-feedback.ts`, `rule-search.ts`, `assess.ts` và `candidate-lifecycle.ts`.

### 7. Data Transformation Matrix

| Representation | Transformations | Identity | Anchor | ErrorCode | References | Verification |
|---|---|---|---|---|---|---|
| Raw detection | Unknown → record | Chưa có | Quote/occurrence | Giữ hoặc bỏ | Không có | Không có |
| Normalized | Resolve sentence/anchor | Chưa có | Anchor UTF-16 | Normalize taxonomy | Không có | Không có |
| Validated | Build `WritingFeedback` | UUID mới | Exact source | Canonicalized | Không có | Không có |
| Consolidated | Narrow/deduplicate | Giữ/ghi đè | Có thể narrow | Có thể thay hypothesis | Không có | Không có |
| Candidate | Validated + references | Giữ | Giữ | Giữ | Retrieved | `unverified` |
| Verification | Apply verdict/revision | Giữ candidate ID | Revision có thể expand | Có thể revised | Reconcile candidate rules | Verified/unsafe/rejected |
| Recovery | Normalize + validate | UUID mới | Exact source | Normalize | Không có | `unverified` |
| Final | Apply consistency guards | Giữ | Exact enforcement | Taxonomy normalize | Final subset | Final status |
| Persisted | Mongoose serialization | Giữ | Mongoose guard | Giữ | EntryId/version | Giữ |

### 8. Candidate Lifecycle State Diagram

```mermaid
stateDiagram-v2
    [*] --> Raw
    Raw --> RejectedNormalization: malformed/unknown/anchor failure
    Raw --> Normalized
    Normalized --> RejectedValidation: invalid taxonomy/replacement/scope
    Normalized --> Valid
    Valid --> Consolidated
    Consolidated --> ConsolidatedOut: cap/deduplication
    Consolidated --> Candidate
    Candidate --> VerificationPending
    VerificationPending --> Verified
    VerificationPending --> RevisedVerified
    VerificationPending --> Rejected
    VerificationPending --> Unverified
    VerificationPending --> Unsafe
    RawSecondary --> RecoveredUnverified
    RecoveredUnverified --> RemovedIncompleteGroup
    RecoveredUnverified --> FinalCap
    Verified --> Final
    RevisedVerified --> Final
    Unverified --> Final
    Unsafe --> FinalNeutralized
    FinalNeutralized --> [*]
    Final --> [*]
```

Candidate ID được tạo bằng `randomUUID()` trong candidate lifecycle. Revision giữ cùng ID candidate gốc.

### 9. Responsibility Ownership Matrix

| Responsibility | Detection | Verification | Consolidation | Recovery | Final Guard |
|---|---|---|---|---|---|
| Error discovery | Có | Có thông qua missing findings | Không | Có | Không |
| Classification | Có | Có quyền revised | Tie-break | Có | Taxonomy only |
| ErrorCode | Có | Có quyền revised | Giữ | Có | Normalize |
| Correction | Có | Revised | Narrow | Có | Reject unsafe |
| Explanation | Có | Có quyền revised | Giữ | Có | Inconsistency guard |
| Evidence | Không | Có | Không | Không | Không |
| Knowledge applicability | Không trực tiếp | Có | Không | Không | Không |
| Candidate rejection | Không | Có | Dedup | Overlap/budget | Final guard |
| Missing error recovery | Không primary | Có secondary | Không | Có | Group guard |

### 10. Knowledge Lifecycle Analysis

- Pre-detection retrieval chạy theo document/context.
- Targeted retrieval cache theo category, quote, sentence, errorCode và replacement.
- Cross-category shared rules được bổ sung khi sentence/quote matching tồn tại.
- Reference dictionary deduplicate entryId/version.
- Final reference chỉ được attach nếu provider xác nhận relevant và reference tương thích candidate/revision.

Retrieval thành công không đồng nghĩa rule được áp dụng đúng ngữ cảnh. Applicability vẫn phụ thuộc verification.

### 11. Revision and Recovery Analysis

Revision có thể:

- Thay replacement
- Thay category
- Thay ErrorCode
- Thay explanation
- Mở rộng quote khi span chứa anchor ban đầu

Revision không thể mở rộng qua candidate khác hoặc span whole-sentence không được decompose duy nhất.

Recovery:

- Chỉ nhận exact source anchors
- Reject overlap
- Có thể tạo recovery group
- Group chỉ accepted nếu members đầy đủ
- Dùng atomic edit simulation
- Recovery candidate không độc lập cross-model verify
- Recovery candidate luôn `unverified`

### 12. Validation and Guard Analysis

Các guard chính:

- `normalizeFeedback`: structural, field, anchor
- `validateNormalizedFeedback`: taxonomy, replacement, criterion
- `validateCorrectionScope`: correction scope
- `parseVerificationRecordV2`: contract
- `evidenceIsGrounded`: evidence/occurrence
- `revalidateRevision`: revised anchor/category/replacement
- `simulateAtomicEdits`: non-overlap exact replacement
- `runFinalConsistency`: final combined consistency

Structural simulation không chứng minh grammatical correctness tuyệt đối; nó chỉ chứng minh edits có thể áp dụng atomically.

### 13. Context Engineering

Các stage chia sẻ `AssessmentContext`:

- Immutable original text
- Sentence ranges
- Chunk ranges
- Prompt and criteria
- Revision ID

Không reconstruct candidate context từ text đã sửa.

Limitations:

- Chunk là focus hint, không phải syntactic clause boundary.
- Sentence may lose cross-sentence candidates nếu compact payload không giữ đủ context.
- Recovery relies on `sentenceRanges/focusRanges`, chỉ là hints.
- Knowledge và candidate context được reconstruct riêng trong compact verification payload.

### 14. Redundant and Legacy Logic Findings

- Old candidate lifecycle đã được split, nhưng `feedback-processing.ts` và `verify-feedback.ts` vẫn có normalize/validate theo cùng pipeline.
- `assess.ts` duy trì nhiều diagnostic maps và result state riêng.
- `verify-feedback.ts` kết hợp verification và reference reconciliation.
- `rule-search.ts` lớn 2.545 dòng, kết hợp metadata, keyword, vector, ranking và budgets.
- UI có reference type nhưng không có reference presentation.

Không đủ bằng chứng xác nhận tính legacy của toàn bộ module. Một số duplicate là guard theo different phase.

### 15. LIVE-01 to LIVE-05 Root Cause Analysis

#### LIVE-01 — Coordinated Verb Agreement

**Observed:** Chỉ `wake up` corrected; `go` missing.

**Production path:** Detection → candidate lifecycle → verification/recovery.

**Confirmed mechanics:**

- Secondary recovery chỉ chạy khi flag enabled.
- Recovery candidate cần exact anchor và atomic simulation.

**Unconfirmed:**

- Detector đã phát hiện hay bỏ qua `go`
- Verifier có trả additional recovery hay không
- Effective runtime flag
- Exact provider response

**Confidence:** Suspected / Medium

#### LIVE-02 — Cross-sentence Temporal Context

**Observed:** `cook -> cooked` retained; `tell -> told` removed.

**Confirmed mechanics:**

- Cross-sentence context được đưa trong original text và instructions.
- Revision có thể expand/decompose.
- Rejected revision có thể leave original candidate removed.

**Suspected cause:**

- Revision shared được narrow hoặc rejected cho independent candidate.
- Candidate thiếu grounded evidence.
- Test suite chỉ có temporal fixture một candidate.

**Confidence:** Suspected / Medium

#### LIVE-03 — Parallel Structure

**Observed:** Chỉ `decided studying -> decided to study`; companion `improving -> improve` missing.

**Confirmed mechanics:**

- Revision span có thể expand exact anchor.
- Existing test confirms exact grounded revision có thể produce complete correction.

**Unconfirmed:**

- Runtime verifier response
- Evidence grounding
- Secondary recovery execution

**Confidence:** Suspected / Medium

#### LIVE-04 — Exact Anchor Resolution

**Observed:** Correct repeated anchor được chọn nhưng remains unverified.

**Confirmed mechanics:**

- Repeated clear cần context/evidence targeting exact occurrence.
- Missing ErrorCode làm targeted metadata lock không đầy đủ.
- Ungrounded revision giữ original correction và có thể unverified.

**Suspected cause:**

- Missing ErrorCode làm metadata retrieval thiếu taxonomy lock.
- `REVISION_WITHOUT_GROUNDED_EVIDENCE`.

**Confidence:** Confirmed mechanics / Live outcome Not Reproduced

#### LIVE-05 — Contextual Classification

**Observed:** `eatted`, `forgetted`, `homewrok` corrections correct and verified.

**Confirmed mechanics:**

- Consolidation có spelling-first tie-break.
- Cross-category candidate retrieval tồn tại.
- Verification có thể revise category và reconcile references.
- Test suite xác nhận revised `spelling -> grammar` cho `eatted`.

**UI finding:**

- `FeedbackList` không render `references`.

**Confidence:** Suspected / Medium

### 16. Architecture Complexity and Performance

#### Logical LLM calls

- Detection: 1 logical call.
- Verification: 1 logical call nếu có candidate hoặc recovery enabled.
- Upper logical flow: 2 calls.

#### Physical provider attempts

- Detection và verification có thể retry và fallback.
- `AI_MAX_RETRIES=1` cho tối đa 2 attempt per provider.
- Cross-model verification yêu cầu provider khác detection provider.

#### Retrieval và database

- Pre-detection retrieval có thể dùng metadata, keyword, vector và embeddings.
- Targeted retrieval chạy theo batch candidate và có cache.
- MongoDB query count runtime chưa được đo.
- Exact runtime query counts cần development logs/live DB diagnostics.

#### Complexity

- 44 source files
- Một số module orchestration lớn
- Compact/deduplicated payloads is justified by payload bounds
- Independent normalization, evidence, scope và atomic guards tạo validation cost

### 17. Regression Test Results

#### Commands

| Command | Result |
|---|---|
| `git status --short` | Existing dirty workspace captured |
| `npm run typecheck -- --pretty false` | Passed |
| `npm run test:writing` | 200/200 passed |
| `git diff --check` | Passed |

#### Coverage

- Coordinated verbs: covered
- Cross-sentence temporal: limited fixture
- Parallel structure: covered
- Repeated anchors: covered
- Alternative classifications: covered
- Multi-anchor revisions: limited
- Evidence conflicts: covered
- Anchor expansion/narrowing: covered
- Correction rejection: covered
- Recovery: covered
- Knowledge applicability: partially covered
- Reference identity: covered
- Missing ErrorCode: limited
- Clean English/French: covered
- Provider failure: covered
- Persistence/UI highlighting: covered in mocks
- Exact live KGV-10 runtime: not covered

Mocked tests prove deterministic behavior, not live linguistic accuracy.

### 18. Consolidated Findings Register

#### UWI01-F001 — Consolidation can replace alternative hypotheses

- **Severity:** High
- **Status:** Confirmed mechanism / Live replay Not Reproduced
- **File:** `lib/writing/feedback-processing.ts`
- **Function:** `preference`, `consolidateFeedback`
- **Source evidence:** Spelling candidate được ưu tiên trước grammar cho cùng edit.
- **Technical impact:** Alternative hypothesis có thể mất trước verification.
- **Affected stages:** Normalization, consolidation, retrieval, verification.
- **Related tests:** KGV07, contextual revision tests.
- **Confidence:** High for mechanism, Medium for LIVE-05 cause.

#### UWI01-F002 — Revised outcomes require strict grounded evidence

- **Severity:** High
- **Status:** Confirmed
- **File:** `lib/writing/verify-feedback.ts`
- **Function:** `applyVerificationResponse`
- **Source evidence:** `revised` chỉ thành verified nếu evidence/revision/context checks pass.
- **Technical impact:** Legitimate revision có thể bị suppress hoặc giữ unverified.
- **Affected stages:** Verification, revision, final feedback.
- **Related tests:** repeated anchor, revision conflict, revision without evidence.
- **Confidence:** High.

#### UWI01-F003 — Missing ErrorCode biases metadata retrieval

- **Severity:** Medium
- **Status:** Confirmed mechanism
- **File:** `lib/writing/pipeline/candidate-lifecycle.ts`
- **Function:** `retrieveCandidates`
- **Source evidence:** `errorCode` chỉ được truyền khi candidate có field này.
- **Technical impact:** Targeted metadata retrieval loses taxonomy lock.
- **Affected stages:** Targeted retrieval, verification references.
- **Confidence:** High.

#### UWI01-F004 — Recovery is not independently verified

- **Severity:** High
- **Status:** Confirmed
- **File:** `lib/writing/pipeline/recovery-stage.ts`
- **Function:** `runRecoveryStage`
- **Source evidence:** Recovery feedback được marked `unverified`.
- **Technical impact:** Secondary detection phụ thuộc deterministic structural validation.
- **Affected stages:** Secondary detection, recovery, final feedback.
- **Related tests:** secondary detection và recovery group tests.
- **Confidence:** High.

#### UWI01-F005 — Reference data is not exposed in UI

- **Severity:** Medium
- **Status:** Confirmed
- **File:** `components/skills/WritingWorkspace.tsx`
- **Function:** `FeedbackList`
- **Source evidence:** UI renders category, status, anchor, explanation và suggestion nhưng không render `item.references`.
- **Technical impact:** Backend references không visible.
- **Affected stages:** Frontend feedback rendering.
- **Confidence:** High.

#### UWI01-F006 — Verification module concentrates too many responsibilities

- **Severity:** Medium
- **Status:** Confirmed
- **File:** `lib/writing/verify-feedback.ts`
- **Evidence:** 1.206 dòng; scope, contract, revision, evidence, references và instructions cùng tồn tại.
- **Technical impact:** Complexity cao và trách nhiệm chồng lấn.
- **Affected stages:** Verification/revision/reference reconciliation.
- **Confidence:** High.

#### UWI01-F007 — Provider failure falls back safely but loses confidence

- **Severity:** Medium
- **Status:** Confirmed
- **File:** `lib/writing/assess.ts`
- **Function:** `assessWriting`
- **Evidence:** Verification failure retains existing candidates as unverified hoặc unsafe.
- **Technical impact:** Feedback vẫn visible nhưng confidence degraded.
- **Affected stages:** Verification, persistence, UI.
- **Related tests:** provider failure tests.
- **Confidence:** High.

### 19. Architectural Assessment

**Conclusion: B — Current architecture is viable but requires responsibility and data-flow consolidation.**

Lý do:

- End-to-end orchestration rõ ràng.
- Immutable assessment context tồn tại xuyên suốt stage.
- Anchor và atomic edit guards khá đầy đủ.
- Cross-model verification và recovery đã được tách.
- Major issues chủ yếu là consolidation preference, revision evidence, reference reconciliation và oversized responsibility modules.
- Chưa đủ bằng chứng để thay thế toàn bộ architecture.

### 20. Unresolved Questions and Required Evidence

1. Exact provider response cho từng LIVE-01 đến LIVE-05.
2. Effective runtime values cho:
   - `WRITING_SECONDARY_DETECTION_ENABLED`
   - `WRITING_KNOWLEDGE_FIRST_ENABLED`
   - `WRITING_PRE_VECTOR_ENABLED`
   - `AI_WRITING_CROSS_MODEL_ENABLED`
3. MongoDB live rules và embeddings cho `eatted`, `forgetted`, `homewrok`.
4. Exact verification `evidenceQuote`, `revision`, `reasonCode` và `analysis`.
5. Recovery `additionalFeedback` cho coordinated verbs.
6. Browser screenshot và network response cho reference visibility.
7. Integration tests với MongoDB/provider thực thay vì mocks.

### Final Summary

- **Total confirmed findings:** 7
- **Suspected findings:** 3
- **Critical findings:** 0
- **High-severity findings:** 3
- **Regression test results:** 200 Writing tests passed; typecheck passed; diff check passed
- **Audit limitations:** No live LLM, MongoDB, embeddings hoặc original runtime logs
- **Production source files modified by this audit:** **ZERO**

---

<a id="source-uwi-01b-deep-data-flow-and-decision-lifecycle-audit-md"></a>

## UWI-01B — Deep Data-flow and Decision Lifecycle Audit

**Tài liệu nguồn:** `UWI-01B-DEEP-DATA-FLOW-AND-DECISION-LIFECYCLE-AUDIT.md`


### 1. Executive Summary

Audit này tiếp tục UWI-01 và tập trung vào loss of candidate information, decision ownership, revision/recovery coordination và shared assessment context.

Các kết luận có thêm source-level evidence:

1. `AssessmentContext` là input context và diagnostic container nhẹ, không phải authoritative assessment state.
2. Candidate state được chia cắt giữa `AssessmentContext`, `candidate-lifecycle`, `Map` trace, `Map` retrieval, `assess.ts`, `verification`, `recovery` và `final-consistency`.
3. Consolidation không preserve alternative hypotheses; nó chọn một candidate theo effective edit key và scoring.
4. Với LIVE-05, hypothesis grammar `like eatted` có thể bị narrow về `eatted -> eating`, sau đó spelling candidate override grammar candidate nếu cùng effective edit.
5. `evidenceIsGrounded` validates evidence against original anchor, sentence and exact occurrence; revised spans phải pass separate `revalidateRevision` checks.
6. Contract có 4 verdict: confirmed, revised, rejected, uncertain. Không có state riêng để represent “error exists but correction is incomplete” ngoài revision/rejected/uncertain.
7. Recovery cannot independently verify an additional finding. Recovery findings are structural candidates marked `unverified`.
8. Rejected candidates remain occupied anchors/tombstones in recovery, preventing same-anchor resurrect.
9. Reference reconciliation happens twice conceptually: reference retrieval per candidate and relevant-reference filtering for accepted final correction.
10. 200 passing mocked tests do not cover exact end-to-end provider behavior for all interaction branches.

**Architecture decision readiness:**

Sufficient source evidence exists to evaluate candidate-state consolidation and responsibility boundaries. A replacement architecture is not yet selected.

### 2. AssessmentContext Structure

Exact type:

```ts
export type AssessmentContext = {
  requestId: string;
  revisionId: string;
  originalText: string;
  prompt: AssessmentSnapshot;
  promptWithCriteria: AssessmentSnapshot;
  sentences: WritingSentence[];
  chunks: WritingChunk[];
  limit: number;
  wordLimitFeedback?: import("../types").WritingFeedback;
};
```

Evidence:

- Source: `lib/writing/pipeline/assessment-context.ts`
- Function: `createAssessmentContext`
- Exact lines: 14-59

Field classification:

| Field | Mutable/immutable | Authority |
|---|---|---|
| `requestId` | Immutable identifier | Request diagnostics |
| `revisionId` | Immutable identifier | Candidate persistence |
| `originalText` | Immutable source | All stages |
| `prompt` | Immutable snapshot | Original prompt |
| `promptWithCriteria` | Reconstructed immutable snapshot | Validation |
| `sentences` | Immutable per assessment | Anchors/context |
| `chunks` | Immutable per assessment | Detection/recovery hints |
| `limit` | Immutable derived value | Candidate budget |
| `wordLimitFeedback` | Immutable optional candidate | Final output |

There is no knowledge context field, candidate array, verification result, correction group state or decision history in `AssessmentContext`.

Independent state containers are created in:

- `valid`, `consolidated`, `traces`, `retrievalDiagnostics` in candidate lifecycle
- `coverage`, `retrievalById`, `candidateDataById` in `assess.ts`
- `verification result`, `counts`, `decisions`, `reference maps`
- `recovered`, `recoveryRejections`, `groupByFeedbackId`, `membersByGroup`
- `finalById`, `combined`, `consistency`

**Verdict:** `AssessmentContext` is a shared immutable input context, not an authoritative state container.

### 3. State Ownership Map

| State | Owner | Exact lines | Mutability |
|---|---|---|---|
| Raw detection | Detection stage result | `detection-stage.ts:25-129` | Immutable return |
| Normalized candidates | Local `valid` array | `candidate-lifecycle.ts:197-379` | Rebuild once |
| Consolidated candidates | Local `consolidated` array | `candidate-lifecycle.ts:315-379` | Rebuild once |
| Trace history | `traces: Map` | `candidate-lifecycle.ts:197-337` | Mutable diagnostics map |
| Target retrieval | `retrieveCandidates/cache` | `candidate-lifecycle.ts:69-195` | Promise/cache local |
| Verification decisions | `applyVerificationResponse` local result | `verify-feedback.ts:686-1032` | Immutable output |
| Revised feedback | `revalidateRevision` local object | `verify-feedback.ts:360-600` | Immutable return |
| Recovery findings | `runRecoveryStage` local arrays/maps | `recovery-stage.ts:25-168` | Mutable then returned |
| Final consistency | `runFinalConsistency` local candidate array | `final-consistency.ts:108-220` | Rebuild |
| Persistence | Mongoose revision | `src/models/WritingAttempt.ts:1-82` | Save-state mutation |

### 4. Candidate Information Loss Matrix

#### Raw detection to normalized

Source: `normalizeFeedback`

- Exact lines: `lib/writing/feedback-processing.ts:137-306`
- Identity: none; lifecycle assigns UUID later.
- Preserved: category, ErrorCode, quote, replacement, explanation, severity.
- Discarded: unknown fields.
- Overwritten: category aliases normalized, kind canonicalized, ErrorCode normalized.
- Lost: original raw representation after return.

#### Normalized to validated

Source: `validateNormalizedFeedback`

- Exact lines: `lib/writing/feedback-processing.ts:308-391`
- Identity: UUID assigned by lifecycle.
- Preserved: anchor exact offsets, replacement, category, ErrorCode, explanation, severity.
- Discarded: raw occurrence/context fields except anchor context and normalized fields.
- Overwritten: feedback `status=open`, `revisionId`, `id`.

#### Validated to consolidated

Source: `consolidateFeedback`

- Exact lines: `lib/writing/feedback-processing.ts:496-524`
- Identity: losing candidate has its ID discarded. Winner ID survives.
- Preserved: winner fields.
- Discarded:
  - losing anchor representation
  - losing replacement
  - losing explanation
  - losing category
  - losing ErrorCode
  - losing raw detection index and original candidate
- Overwritten: winning candidate anchor/replacement only in `narrow()`.
- Trace map retains limited consolidated category/ErrorCode/quote/replacement, but alternative IDs and explanations are gone.

#### Consolidated to candidate

Source: `runCandidateLifecycle`

- Exact lines: `lib/writing/pipeline/candidate-lifecycle.ts:197-379`
- Preserved: winner feedback ID, sentence ID, references.
- Discarded: `consolidatedAll` can differ from capped list, but alternatives already removed.
- Independent IDs for losing duplicates do not survive.

#### Candidate to verification

Source: `applyVerificationResponse`

- Exact lines: `lib/writing/verify-feedback.ts:686-1032`
- Preserved: candidate ID and revision ID for revised candidate.
- Discarded: old references on revision; revised object clears `references`.
- Overwritten: replacement, category, ErrorCode, explanation, verification status.

#### Candidate to recovery

Source: `runRecoveryStage`

- Exact lines: `lib/writing/pipeline/recovery-stage.ts:25-168`
- Identity: recovery UUID new, not tied to rejected candidate.
- Preserved: exact anchor, replacement, category, ErrorCode, explanation.
- Discarded: knowledge references.
- Verification status forced to `unverified`.

#### LIVE-05 exact consolidation

Input:

- Hypothesis A: `eatted`, `eating`, spelling, `SPELL_TYPO`
- Hypothesis B: `like eatted`, `like eating`, grammar, `GRAM_VERB_FORM`

Mechanism:

- `narrow()` compares whitespace/punctuation boundaries.
- For Hypothesis B, unchanged prefix `like ` is stripped; effective quote becomes `eatted`, effective replacement becomes `eating`.
- Effective edit key:

```ts
[
  anchor.start + change.prefix,
  anchor.end - change.suffix,
  change.replacement
]
```

Source: `feedback-processing.ts:502-523`.

Both hypotheses then produce the same effective edit key `eatted -> eating`.

Preference is not linguistic:

```ts
(item.category === "spelling" ? 4 : 0) +
(item.errorCode ? 2 : 0)
```

Source: `feedback-processing.ts:496-500`.

If A arrives after B, A wins; if B arrives after A, A remains preferred because spelling B has score 6 and grammar has 2. Any losing explanation/category/replacement/ID is discarded. This is intentional duplicate removal plus information loss of alternative hypothesis.

Related tests:

- `KGV07 revised classification reconciles only compatible cited candidate rules`
- `contextual revision` tests
- Exact line references in `tests/writing-feedback-assessment.test.ts:676-701`, `2012-2030`

### 5. Decision Ownership Matrix

| Function | Can create/modify/reject | Authority | Exact lines |
|---|---|---|---|
| `normalizeFeedback` | Modify normalized fields, reject malformed candidate | Structural/anchor normalization | `feedback-processing.ts:137-306` |
| `validateNormalizedFeedback` | Build candidate, modify IDs/status, reject taxonomy/correction | Structural validation | `feedback-processing.ts:308-391` |
| `narrow` | Modify anchor/replacement | Deduplication normalization | `feedback-processing.ts:470-493` |
| `consolidateFeedback` | Remove/replace candidate | Final consolidation within detected batch | `feedback-processing.ts:496-524` |
| `runCandidateLifecycle` | Assign UUID, trace and cap | Candidate lifecycle orchestration | `candidate-lifecycle.ts:197-379` |
| `retrieveCandidates` | Attach/remove references | Knowledge retrieval | `candidate-lifecycle.ts:69-195` |
| `validateCorrectionScope` | Mark unsafe/remove actionable fields | Correction scope authority | `verify-feedback.ts:263-355` |
| `revalidateRevision` | Modify all revision fields, preserve ID | Revision authority | `verify-feedback.ts:360-600` |
| `applyVerificationResponse` | Change status/category/ErrorCode/replacement/references/reject | Verification decision authority | `verify-feedback.ts:686-1032` |
| `runRecoveryStage` | Create new candidate, reject overlap/group/budget | Secondary recovery authority | `recovery-stage.ts:25-168` |
| `analyzeFinalCorrections` | Mark unsafe/remove replacement/reference | Structural final authority | `final-consistency.ts:14-63` |
| `runFinalConsistency` | Suppress groups, normalize taxonomy, remove groups | Final output authority | `final-consistency.ts:108-220` |
| `buildFinalFeedback` | Select final array and cap | Final assembly authority | `final-feedback-builder.ts:55-120` |

Conflicting authority exists between:

- Consolidation and verifier for category
- Verification and final consistency for status
- Recovery and final consistency for group completeness
- Revision and original candidate evidence
- Reference retrieval and reference reconciliation

### 6. Verdict Semantics Matrix

Contract source:

- Type: `verification-contract.ts:3-20`
- Parser: `verification-contract.ts:34-104`
- Applicator: `verify-feedback.ts:686-982`

| Situation | Verdict / reason | Candidate state | Original correction survives | Recovery eligible | References | Actionable |
|---|---|---|---|---|---|---|
| A. Text correct | Usually `rejected + evidence`; possible `uncertain` | `rejected` or `unverified` | Not if grounded rejection | No original tombstone; different anchor may recover | Removed for grounded rejection | Rejected removed |
| B. Replacement incorrect | `revised`, or grounded `rejected SEMANTIC_MISMATCH/CORRECTION_UNSUPPORTED` | Revised verified or rejected/original unverified | Original survives only uncertain/revision fail | Tombstone may block same anchor | Revision reconciles accepted correction | Depends status |
| C. Replacement incomplete | `revised` needed; `scope fail` makes unsafe | `unsafe` or revised verified | Original survives if revised rejected; lost if revised accepted | Distinct companion may recover | Removed on unsafe | Unsafe not actionable |
| D. Replacement correct, category/ErrorCode wrong | `revised CATEGORY_MISMATCH` | Revised candidate verified | Replaced by revised category/code | Existing ID preserved | Must match accepted category/code | Actionable |
| E. Multiple corrections | Revision may decompose or recovery group | Verified revised or incomplete group suppressed | Partial state possible | Separate findings/groups | Revised or recovery | Complete only |
| F. Evidence missing/malformed | `REVISION_WITHOUT_GROUNDED_EVIDENCE`, `REJECTED_WITHOUT...`, uncertain | `unverified` or `unsafe` | Original survives | Tombstone remains | Usually removed for revision | Depends original scope |
| G. Provider unusable | Catch in `assess.ts` | `unverified` or `unsafe` | Original survives | Recovery not run | No attached refs | Scope-safe still actionable |

Ambiguity:

- `rejected` with insufficient evidence is not the same as grounded rejection, but state can remain original candidate with `unverified`.
- `revision` rejected can mean rejected replacement, not rejected original error.
- `uncertain` cannot distinguish “error absent”, “correction wrong” and “correct replacement incomplete”.
- A missing provider verdict and malformed record both effectively become uncertain/missing.

### 7. Revision Evidence Branch Analysis

#### `evidenceIsGrounded`

Exact lines: `verify-feedback.ts:763-798`.

Predicates:

1. Exact sentence exists.
2. `evidenceQuote` non-empty and <= 600.
3. Evidence span uniquely equals one source span.
4. Evidence contains original anchor.
5. For repeated quote, evidence uniquely targets selected occurrence.
6. `reasonVi` length 12-1000.
7. `reasonCode` is one of five allowed reason codes.

Branch behavior:

- Grounded revised: revalidate revision.
- Ungrounded revised: `REVISION_WITHOUT_GROUNDED_EVIDENCE`, original candidate survives if scope-safe.
- Grounded rejected: candidate removed.
- Ungrounded rejected: remains uncertain/unverified.

#### `revalidateRevision`

Exact lines: `verify-feedback.ts:360-600`.

Predicates:

- Only language_error.
- Replacement and explanation valid.
- Category valid.
- Original anchor exact.
- Sentence exact.
- Revision quote, if present, unique and containing original anchor.
- Revision span cannot overlap other candidate or accepted candidate.
- Revised anchor exact after normalize/validate.
- Revision identity, status and severity preserved.

Behavior:

- Valid revision returns candidate with same ID but `references=[]`.
- Invalid revision returns `INVALID_REVISION`.
- Expanded revision only accepted if exact span and evidence contain span.
- Decomposition narrows shared span to each existing candidate.

Exact source branches:

- Shared revision decomposition: `verify-feedback.ts:426-447`
- Expansion: `verify-feedback.ts:449-474`
- Normalize/validate revised payload: `verify-feedback.ts:514-568`
- Identity preservation: `verify-feedback.ts:588-596`

#### Conflict and unsafe branches

`VERDICT_REVISION_CONFLICT`

- Predicate: verdict not revised but `correction.revision` exists.
- Lines: `verify-feedback.ts:816-821`.
- Result: candidate uncertain; original correction survives unverified or unsafe.

`REVISION_WITHOUT_GROUNDED_EVIDENCE`

- Predicate: revised verdict but evidence fails grounded predicate.
- Lines: `verify-feedback.ts:868-878`.
- Result: original candidate survives according to scope.

`SEMANTIC_MISMATCH`

- Valid only as verification reasonCode.
- Grounded rejected removes candidate.
- Ungrounded rejected retains uncertain original.
- Used in revision evidence but can also be standalone rejection.

Unsafe:

- Original scope unsafe: `validateCorrectionScope` returns unsafe.
- Revised scope unsafe: `REVISED_SCOPE_UNSAFE`.
- Revised analysis incomplete: `REVISED_ANALYSIS_INCOMPLETE`.
- Explicit failed analysis or revised grounded integrity failure: `CORRECTION_INTEGRITY_FAILED`.

Evidence coverage:

- Evidence validates original candidate/revised request relationship.
- It does not separately prove every revised atom in a multi-anchor replacement.
- Atomic decomposition adds structural validation, not full linguistic evidence.

### 8. Revision–Recovery Interaction Analysis

#### Scenario A — Coordinated verb agreement

Text:

```text
My sister usually wake up early and go to school by bus.
```

Static behavior:

- One existing candidate may be revised to span both coordinated verbs.
- `revalidateRevision` allows expansion only if span contains original anchor and evidence contains span.
- Other candidate can be independently verdicted.
- If only first candidate revision is accepted and companion is missing/undetected, it is not added as a separate candidate.
- Separate recovery finding can add `go -> goes`, but original/revised anchor overlap may block it.
- Final consistency may preserve both independent edits or neutralize if overlap/conflict.

Related test: `controlled revision expands an exact grounded anchor for coordinated verbs`, `tests/writing-feedback-assessment.test.ts:1184-1195`.

#### Scenario B — Cross-sentence temporal context

Text:

```text
Last weekend, we visited our grandparents. My grandmother cook dinner and my grandfather tell us stories.
```

Static behavior:

- `cook` and `tell` are independent candidates.
- Shared revision can decompose full sentence/span into two independent edits.
- Test demonstrates both revisions survive only if both accept independently.
- If one candidate is rejected, decomposition logic does not resurrect rejected candidate.
- Rejected candidate remains tombstone for recovery.

Evidence:

- `WIA03 shared revision narrows each independently revised candidate`, lines 1339-1353.
- `WIA03 shared revision never resurrects an independently rejected candidate`, lines 1356-1366.

#### Scenario C — Parallel structure

Text:

```text
She decided studying harder and improving her writing skills.
```

Static behavior:

- Revision can expand `studying` to `studying harder and improving`.
- Decomposition/narrowing can produce `studying -> to study` and `improving -> improve`.
- If revision is ungrounded, original `decided studying -> decided to study` survives; companion remains missing.
- If `improving` already exists as candidate and revision expansion overlaps, revision can be rejected as conflict.
- Recovery can add `improving -> improve` as separate unverified candidate if it does not overlap occupied anchors.
- Recovery group is suppressed if any member missing, unsafe or budget invalid.

### 9. Knowledge Decision Lifecycle

Retrieval:

- Pre-detection retrieval uses document context in `detection-stage.ts:25-129`.
- Target retrieval is candidate-specific and cache-keyed in `candidate-lifecycle.ts:69-195`.
- Target key includes category, quote, sentence, ErrorCode, replacement and explanation.

Reference dictionary:

- `buildReferenceDictionary` deduplicates entryId/version in `reference-dictionary.ts:28-87`.
- `normalizeVerificationReferenceIds` resolves `referenceId` or backward-compatible entryId/version in `reference-dictionary.ts:117-156`.

Verification:

- Candidate can cite supplied references.
- `applyVerificationResponse` reconciles against accepted final item, not detector hypothesis.
- Revised candidate is cleared of old references by `revalidateRevision`.
- Attach references only if `attachReferences=true` and provider marks exact identity relevant.

Final corrections:

- Reference survives only if:
  - language matches
  - category matches revised category
  - ErrorCode is compatible
  - provider cited exact entryId/version relevant

Branches:

- `CORRECTION_REVISED` appears as `referenceDisposition` only when verdict revised and status not verified.
- `ENTRY_ID_MISMATCH` in `getReferenceDecisionCodes` means provider did not select an expected entry; it does not prove provider used a different rule identity.
- `HALLUCINATED_ENTRY_ID` means provider cited entry absent from candidate dictionary.
- A revision proposed but not accepted keeps original candidate and no revision references.
- Reference inconsistency is possible in diagnostics even if final candidate strips references.

### 10. Guard Responsibility Analysis

| Guard | Class | Purpose | Source |
|---|---|---|---|
| `normalizeFeedback` | Structural/anchor | Field shape and exact anchor | `feedback-processing.ts:137-306` |
| `validateNormalizedFeedback` | Contract/structural | Taxonomy/replacement/status | `feedback-processing.ts:308-391` |
| `narrow/edit` | Anchor/dedup | Effective edit comparison | `feedback-processing.ts:470-524` |
| `parseVerificationRecordV2` | Contract | Verdict shape | `verification-contract.ts:34-104` |
| `validateCorrectionScope` | Scope/structural | No context copy/whole sentence loss | `verify-feedback.ts:263-355` |
| `evidenceIsGrounded` | Evidence/semantic | Evidence contains exact candidate | `verify-feedback.ts:763-798` |
| `revalidateRevision` | Structural/anchor/contract | Revised span valid | `verify-feedback.ts:360-600` |
| `decomposeRevision` | Structural | Shared revision decomposition | `atomic-edit.ts:26-43` |
| `simulateAtomicEdits` | Structural | Exact non-overlap application | `atomic-edit.ts:10-24` |
| `analyzeFinalCorrections` | Output/anchor | Combined edits valid | `final-consistency.ts:14-63` |
| `runFinalConsistency` | Output/semantic taxonomy | Group/status/taxonomy consistency | `final-consistency.ts:108-220` |

Atomic simulation is structural. It proves that edits can be applied without overlap and exact anchors. It does not prove grammatical correctness.

Repeated checks are necessary at separate trust boundaries:

- Detection/normalization validates provider record.
- Verification validates revision.
- Recovery validates a second provider output.
- Final consistency validates combined candidate set.

### 11. Function-level Dependency Graph

```mermaid
graph TD
    AC[AssessmentContext] --> DS[DetectionStage]
    AC --> CL[CandidateLifecycle]
    DS --> CL
    CL --> FP[normalize/validate/consolidate]
    CL --> RSrch[retrieveCandidates]
    CL --> VS[VerificationStage]
    VS --> VF[verify/apply/revalidate]
    VF --> RD[ReferenceDictionary]
    VS --> REC[RecoveryStage]
    REC --> AE[simulateAtomicEdits]
    VF --> FC[FinalConsistency]
    REC --> FFB[FinalFeedbackBuilder]
    FC --> FFB
    FFB --> API[Submissions API]
    API --> DB[WritingAttempt persistence]
```

#### Independent state containers

1. `assessmentContext`
2. `detection.value`
3. `valid/consolidated/consolidatedAll`
4. `traces`
5. `retrievalDiagnostics`
6. `candidate references`
7. `verification result/decisions/counts`
8. `recovery recovered/rejections/maps`
9. `final combined/consistency`
10. Mongoose revision

#### Repeated transformations

- Raw normalize → validate in initial lifecycle.
- Recovery normalize → validate.
- Revision normalize → validate.
- Scope validation in lifecycle, verification and recovery.
- Reference resolution in retrieval and verification.
- Combined anchor validation in verification and final consistency.
- Taxonomy normalization in validation and final consistency.

### 12. Test Gap Matrix

| Area | Test type | Status | Evidence |
|---|---|---|---|
| Normalization and repeated anchors | Mocked unit | Covered | `writing-feedback-assessment.test.ts:434-450` |
| Shared revision narrowing | Mocked integration | Covered | `:1338-1366` |
| Evidence conflict | Mocked provider | Covered | `:1013-1049` |
| Coordinated revisions | Mocked provider + unit | Covered | `:1184-1195` |
| Parallel structure | Mocked provider + unit | Covered | `:1140-1195` |
| Temporal context | Unit fixture | Limited | `:1727-1740` |
| Recovery duplicate/conflict | Unit | Covered | `:1598-1638` |
| Recovery groups | Unit | Covered | `:1625-1638`, `1841-1968` |
| Missing provider | Mocked provider | Covered | `:624-626`, `1800-1805` |
| Provider routing/fallback | Mocked HTTP | Covered | `writing-provider-routing.test.ts:60-100` |
| Reference reconciliation | Mocked retrieval/provider | Covered | `:2012-2030` |
| Persistence | Mongoose-like mocked | Covered | `writing-feedback-serialization.test.ts:6-20` |
| Highlighting | ProseMirror unit | Covered | `writing-highlight.test.ts:15-35` |
| Live MongoDB | None | Missing | No integration suite |
| Live LLM response replay | None | Missing | No live benchmark fixture |
| Exact Scenario A live provider | None | Missing | Static/hypothetical only |
| Exact Scenario B live provider | None | Missing | Static/hypothetical only |
| Exact Scenario C live provider | None | Missing | Static/hypothetical only |

Why 200 tests do not prevent observed failures:

- Tests often mock one stage and prescribe verdict/revision.
- Exact full end-to-end provider behavior is not replayed.
- Runtime provider can omit ErrorCode, evidence, analysis or revision quote.
- Cross-stage interaction with real retrieval and real provider is missing.
- Consolidation is tested narrowly and doesn't cover every multi-hypothesis combination.
- Live rate, timeout, fallback and provider differences can alter response shape.

### 13. Consolidated Root Causes

#### UWI01B-F001 — Alternative hypothesis destruction

- **Finding ID:** UWI01B-F001
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/feedback-processing.ts`
- **Function:** `narrow`, `consolidateFeedback`
- **Line range:** 470-524
- **Minimal source excerpt:**

```ts
// A spelling diagnosis wins over a competing grammar diagnosis for the same edit.
return (item.category === "spelling" ? 4 : 0) +
  (item.errorCode ? 2 : 0);
```

- **Impact:** Alternative classifications and original IDs do not survive.
- **Related test:** KGV07 and contextual revision tests.
- **Confidence:** High.

#### UWI01B-F002 — Candidate state is distributed across maps and arrays

- **Finding ID:** UWI01B-F002
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/assess.ts`
- **Function:** `assessWriting`
- **Line range:** 71-410
- **Minimal source excerpt:** independent `coverage`, `retrievalById`, `candidateDataById`, `final`, `counts`, `recovered`, `recoveryMetadata`.
- **Impact:** Multiple representations can diverge; no centralized authoritative transition history.
- **Confidence:** High.

#### UWI01B-F003 — Revision evidence and revision validity are separate gates

- **Finding ID:** UWI01B-F003
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/verify-feedback.ts`
- **Function:** `applyVerificationResponse`, `revalidateRevision`
- **Line range:** 360-600 and 763-982
- **Impact:** A valid revision can be rejected by evidence, and evidence can ground a revision span without full independent linguistic proof.
- **Related test:** repeated anchors, revision conflicts, unsafe revisions.
- **Confidence:** High.

#### UWI01B-F004 — Recovery cannot independently verify

- **Finding ID:** UWI01B-F004
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/pipeline/recovery-stage.ts`
- **Function:** `runRecoveryStage`
- **Line range:** 25-168
- **Minimal source excerpt:**

```ts
recovered.push({
  ...item,
  references: undefined,
  verificationStatus: "unverified",
});
```

- **Impact:** Secondary additions rely on structural validation and provider self-report, not independent verification.
- **Related test:** secondary detection and recovery group tests.
- **Confidence:** High.

#### UWI01B-F005 — Rejected candidates become tombstones

- **Finding ID:** UWI01B-F005
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/pipeline/recovery-stage.ts`
- **Function:** `runRecoveryStage`
- **Line range:** 36-38, 97-106
- **Impact:** A rejected candidate blocks same-anchor recovery even though original error may remain.
- **Related test:** `WIA05 recovery respects remaining budget and original rejected anchors`.
- **Confidence:** High.

#### UWI01B-F006 — Final guard can neutralize after verification

- **Finding ID:** UWI01B-F006
- **Severity:** Medium
- **Status:** Confirmed
- **Exact file:** `lib/writing/correction/final-consistency.ts`
- **Function:** `analyzeFinalCorrections`, `runFinalConsistency`
- **Line range:** 14-63, 108-220
- **Impact:** Verified feedback can become unsafe in final combined simulation or incomplete group.
- **Related test:** final guard and recovery group tests.
- **Confidence:** High.

#### UWI01B-F007 — Reference reconciliation uses both retrieval hypotheses and final correction

- **Finding ID:** UWI01B-F007
- **Severity:** Medium
- **Status:** Confirmed
- **Exact file:** `lib/writing/verify-feedback.ts`
- **Function:** `applyVerificationResponse`
- **Line range:** 965-982
- **Impact:** Reference attachment may change after revision, but diagnostics can retain both retrieval and disposition signals.
- **Related test:** KGV07 and KGV03.
- **Confidence:** High.

### 14. Remaining Evidence Gaps

1. Exact live provider responses for KGV-10 scenarios.
2. Runtime effective environment flag values.
3. Live MongoDB retrieval and embedding behavior.
4. Multi-candidate shared revision provider response.
5. Which provider performs verification in cross-model mode.
6. Real performance of compact payload reference dictionary.
7. Full browser network response for UI references.
8. Exact observed `REVISION_WITHOUT_GROUNDED_EVIDENCE`, `SEMANTIC_MISMATCH` branch under live provider.

### 15. Architecture Decision Readiness

Sufficient evidence exists to proceed to architecture solution evaluation for:

- Candidate state ownership
- Alternative hypothesis preservation
- Revision evidence lifecycle
- Recovery coordination
- Reference reconciliation
- Guard responsibility and trust boundaries

Evidence is still insufficient to select or evaluate a replacement architecture empirically for:

- Exact live provider behavior
- Real MongoDB/embedding retrieval
- KGV-10 exact runtime branch replay

**Conclusion:** UWI-01B establishes source-level root mechanisms and test gaps. Architecture solution evaluation can proceed only after defining the desired single authoritative candidate state and deciding whether alternatives must survive beyond consolidation.

### Final Audit Status

- Production source modifications: **ZERO**
- Live LLM providers called: **ZERO**
- Embedding services called: **ZERO**
- MongoDB writes/reads: **ZERO**
- Typecheck: **Passed**
- Writing regression suite: **200/200 passed**
- `git diff --check`: **Passed**

---

<a id="source-uwi-01c-unified-writing-intelligence-architecture-design-md"></a>

## UWI-01C — Unified Writing Intelligence Architecture Design

**Tài liệu nguồn:** `UWI-01C-UNIFIED-WRITING-INTELLIGENCE-ARCHITECTURE-DESIGN.md`


### 1. Executive Summary

UWI-01C evaluates responsibility and candidate-state consolidation against the actual source code. The selected direction is a request-scoped candidate registry owned by the existing orchestration layer, with `AssessmentContext` remaining immutable input context.

The design does not replace all modules. It replaces or consolidates the code that currently loses hypotheses, distributes candidate decisions across arrays/maps, and makes revision/recovery independently mutate the same conceptual candidate.

Recommended direction:

- Preserve `assessWriting()` public API.
- Preserve `WritingFeedback` and persisted feedback shape wherever feasible.
- Keep `AssessmentContext` immutable.
- Introduce a request-scoped `WritingCandidateState` inside the orchestration/lifecycle boundary.
- Preserve alternatives as hypotheses until verification.
- Merge only identical effective edits.
- Keep one authoritative final candidate decision per original error identity.
- Keep at most two logical LLM calls.
- Keep existing Hybrid RAG, embeddings and reference dictionary.
- Reuse existing normalization, anchor, scope and atomic-edit guards.
- Remove fixed spelling-first category preference.

The design is **not selected as implementation** and UWI-02 is not implemented.

### 2. Architecture Options Evaluation

#### Option A — New Unified State Plus Minimal Orchestration Changes

Advantages:

- Eliminates most distributed candidate representations.
- Preserves existing public DTO and prompt/provider routing.
- Reuses existing stage implementations.
- Limits migration risk.

Costs:

- `verify-feedback.ts` and `assess.ts` still require responsibility cleanup.
- Revision and recovery must adopt the same candidate state.

Verdict: **Preferred**.

#### Option B — New End-to-end UWI Module

Advantages:

- A single conceptual implementation.
- Strong ownership boundaries.

Costs:

- Violates preferred incremental direction.
- Adds parallel logic and migration risk.
- Would duplicate existing RAG, parsing and guards.

Verdict: **Rejected**.

#### Option C — Keep Current Architecture and Add More Heuristics

Advantages:

- Lowest immediate implementation change.

Costs:

- Fixed consolidation preference remains.
- Alternative hypotheses remain lossy.
- Distributed state remains.
- The same inconsistency patterns remain likely.

Verdict: **Rejected**.

### 3. Selected Architecture and Rationale

Selected architecture:

- Detection Stage: produces raw findings and coverage.
- Candidate Lifecycle: normalizes, validates, merges and retrieves hypotheses.
- Verification Stage: performs the only cross-model linguistic verification call.
- Correction Resolver: applies accepted verified corrections/revisions and secondary findings.
- Structural Safety Guard: validates exact anchors and atomic correction groups.
- Knowledge Reconciler: validates references against the accepted correction.
- Final Feedback Serializer: produces existing `WritingFeedback[]`.
- Existing `assess.ts`: remains orchestration root and public API entry.

`AssessmentContext` remains immutable input:

- `originalText`
- `revisionId`
- `prompt`
- `sentences`
- `chunks`
- `limit`
- `wordLimitFeedback`

Candidate state should not be embedded in `AssessmentContext` because context is reconstructed for every stage and should remain independent of candidate decisions.

### 4. Proposed Candidate State Model

#### 4.1 Interfaces

```ts
export type CandidateOrigin = "detection" | "secondary";

export type CandidateHypothesis = {
  hypothesisId: string;
  origin: CandidateOrigin;
  sourceFindingIndex: number;
  sentenceId: string;
  anchor: WritingTextAnchor;
  replacement: string;
  category: WritingFeedback["kind"] extends "language_error"
    ? never
    : never;
  errorCode?: string;
  severity: "minor" | "major";
  explanationVi: string;
  references: WritingRuleReference[];
};
```

The category field should use the existing language-error category union:

```ts
export type WritingErrorCategory =
  "grammar" | "spelling" | "sentence_structure" | "vocabulary";

export type CandidateHypothesis = {
  hypothesisId: string;
  origin: CandidateOrigin;
  sourceFindingIndex: number;
  sentenceId: string;
  anchor: WritingTextAnchor;
  replacement: string;
  category: WritingErrorCategory;
  errorCode?: string;
  severity: "minor" | "major";
  explanationVi: string;
  references: WritingRuleReference[];
};
```

```ts
export type ErrorExistence =
  | "pending"
  | "confirmed"
  | "rejected_grounded"
  | "rejected_insufficient_evidence"
  | "unknown";

export type CorrectionValidity =
  | "pending"
  | "valid"
  | "incorrect"
  | "incomplete"
  | "not_applicable";

export type ClassificationValidity =
  | "pending"
  | "valid"
  | "incorrect";

export type EvidenceDecision = {
  status: "missing" | "malformed" | "grounded";
  evidenceQuote?: string;
  reasonCode?: VerificationReasonCode;
  reasonVi?: string;
};

export type CorrectionDependency = {
  groupId?: string;
  memberIds: readonly string[];
};

export type CandidateDecision =
  | "pending"
  | "verified"
  | "rejected"
  | "uncertain"
  | "unsafe"
  | "suppressed";

export type WritingCandidate = {
  candidateId: string;
  origin: CandidateOrigin;
  sentenceId: string;
  originalAnchor: WritingTextAnchor;
  hypotheses: CandidateHypothesis[];
  acceptedHypothesisId?: string;
  currentAnchor: WritingTextAnchor;
  currentReplacement?: string;
  currentCategory?: WritingErrorCategory;
  currentErrorCode?: string;
  currentExplanationVi?: string;
  errorExistence: ErrorExistence;
  correctionValidity: CorrectionValidity;
  classificationValidity: ClassificationValidity;
  evidence: EvidenceDecision;
  references: readonly WritingRuleReference[];
  dependency?: CorrectionDependency;
  decision: CandidateDecision;
  recoveryStatus: "none" | "proposed" | "accepted" | "suppressed";
};
```

```ts
export type WritingCandidateRegistry = {
  context: AssessmentContext;
  candidates: Map<string, WritingCandidate>;
  groundedRejections: ReadonlySet<string>;
  acceptedCorrections: ReadonlyMap<string, WritingTextAnchor>;
  recoveryGroups: ReadonlyMap<string, readonly string[]>;
  traces: ReadonlyMap<string, readonly CandidateTransition[]>;
};

export type CandidateTransition = {
  stage: "detection" | "consolidation" | "retrieval" |
    "verification" | "revision" | "recovery" | "final";
  timestamp: "before" | "after";
  candidateId: string;
  from: Partial<WritingCandidate>;
  to: Partial<WritingCandidate>;
};
```

`timestamp: "before" | "after"` is intentionally simplified for a design interface. An implementation should use a monotonic stage index or sequence number.

#### 4.2 State invariants

1. `originalAnchor` never changes.
2. `currentAnchor` and `currentReplacement` must remain a valid exact edit against `originalText`.
3. `candidateId` remains stable for an original error identity.
4. A hypothesis never overwrites another hypothesis.
5. At most one hypothesis is accepted for display.
6. A grounded rejection disables any recovery with the same effective identity.
7. A recovery candidate has a separate candidate ID and dependency metadata.
8. `decision="verified"` requires accepted correction, valid scope and grounded linguistic evidence.
9. `decision="unsafe"` requires no actionable replacement or references.
10. `decision="suppressed"` requires an incomplete/cancelled dependency or final guard conflict.
11. References can exist only for the accepted final correction.
12. `currentErrorCode` must belong to `currentCategory`.

### 5. Unified Decision Contract

The contract replaces ambiguous combinations of `verdict + revision + reasonCode + status` with these normalized semantic fields:

```ts
export type UnifiedVerificationVerdict =
  | "text_correct"
  | "error_confirmed"
  | "correction_incorrect"
  | "correction_incomplete"
  | "classification_incorrect"
  | "dependent_corrections"
  | "evidence_insufficient"
  | "provider_unavailable";

export type UnifiedVerificationDecision = {
  candidateId: string;
  sentenceId: string;
  verdict: UnifiedVerificationVerdict;
  errorExistence: ErrorExistence;
  correctionValidity: CorrectionValidity;
  classificationValidity: ClassificationValidity;
  evidence: EvidenceDecision;
  acceptedCorrection?: {
    anchor: WritingTextAnchor;
    replacement: string;
    category: WritingErrorCategory;
    errorCode?: string;
    explanationVi: string;
  };
  dependentMembers?: readonly {
    anchor: WritingTextAnchor;
    replacement: string;
  }[];
  referenceIds: readonly {
    entryId: string;
    version: number;
  }[];
};
```

State transitions:

| Situation | Verdict | Error existence | Correction validity | State |
|---|---|---|---|---|
| Original text correct | `text_correct` | unknown/rejected | not_applicable | Remove unless evidence insufficient |
| Original error, bad replacement | `correction_incorrect` | confirmed | incorrect | Candidate can survive with alternative valid replacement |
| Original error, incomplete replacement | `correction_incomplete` | confirmed | incomplete | Keep error; resolve dependencies |
| Replacement correct, category wrong | `classification_incorrect` | confirmed | valid | Revise category/ErrorCode/classification |
| Multiple corrections required | `dependent_corrections` | confirmed | incomplete | Require a complete atomic group |
| Evidence missing/malformed | `evidence_insufficient` | unknown | pending | `uncertain` or `unsafe` according scope |
| Provider unavailable | `provider_unavailable` | pending | pending | `unverified`/unsafe; no rejection |

Invalid transitions:

- `text_correct` may not add a replacement.
- `provider_unavailable` may not create grounded rejection.
- `evidence_insufficient` may not create `verified`.
- `correction_incorrect` may not remove confirmed error if replacement can be corrected.
- `dependent_corrections` may not expose partial groups.
- `rejected_grounded` may not transition back to `verified` in the same assessment.
- `recovery accepted` may not inherit `verified` from the first verification call.

### 6. Hypothesis Management

#### Merge rule

Candidates are grouped by normalized effective edit:

```ts
type EffectiveEditKey = {
  start: number;
  end: number;
  replacement: string;
};
```

Identical effective edits merge.

Materially different replacements do not merge.

Materially different classification hypotheses remain hypotheses even for the same effective edit.

This removes the fixed preference:

```ts
item.category === "spelling" ? 4 : 0
```

#### Hypothesis record

Each hypothesis retains:

- Original detection ID
- Raw and normalized quote
- Replacement
- Category
- ErrorCode
- Explanation
- Sentence ID
- Original anchor
- Source finding index
- Retrieved references
- Verification disposition

#### LIVE-05 merge

For `I like eatted apples`:

- `eatted -> eating`, spelling, `SPELL_TYPO`
- `like eatted -> like eating`, grammar, `GRAM_VERB_FORM`

The same `narrow()` logic may reduce both to `eatted -> eating`.

The system creates one candidate with two hypotheses:

```ts
candidate.originalAnchor = eatted
candidate.hypotheses = [spellingHypothesis, grammarHypothesis]
```

The verifier decides category/classification and accepted hypothesis. It does not overwrite/remove the losing hypothesis from decision history.

#### Bounds

- Maximum hypotheses per candidate: 4.
- Maximum competing replacements: 3.
- Maximum candidates: existing 20 feedback limit.
- If bounds are exceeded, preserve the smallest set of materially distinct category/replacement hypotheses and archive rejected excess hypotheses with provenance.

Student output remains one feedback item for the accepted candidate.

### 7. Correction Resolution

The existing revision and recovery logic should be coordinated in one correction resolver conceptually split by two inputs:

1. Verification revisions for existing candidates.
2. Secondary findings for missing corrections.

#### Candidate resolution rules

- A grounded rejection of an error creates `rejected_grounded`.
- A correction is rejected only if error existence remains confirmed and an alternative replacement is needed.
- A new replacement may replace an incorrect original replacement if:
  - evidence is grounded
  - revised anchor is exact
  - revision scope passes
  - classification is valid
- Recovery may not resurrect the same identity after a grounded error rejection.
- Recovery may propose a distinct companion correction.
- Recovery findings remain `unverified`.

#### Dependent corrections

All members of a dependency group must:

- Have exact original anchors.
- Have non-overlap ranges.
- Pass structural atomic simulation.
- Share one dependency group ID.
- Be accepted or suppressed together.

If one member is unsafe, rejected, missing or budget-capped, the whole group is suppressed.

Structural simulation remains structural only. It is never used to label grammatical correctness.

#### Two logical LLM calls

Call 1: Detection.

Call 2: Verification and secondary detection in one existing `generateJSON` call.

Call 2 output should carry:

- `verifications[]`
- `additionalFeedback[]`
- optional `dependentCorrections[]`

No extra logical verification call is added for recovery.

### 8. Knowledge Lifecycle

Knowledge ownership:

1. Pre-detection retrieval:
   - document-level retrieval
   - compact rules
   - candidate-independent
2. Detection:
   - uses compact rules as hypotheses
   - never treats KB match as error evidence
3. Candidate lifecycle:
   - merges hypotheses
   - performs targeted retrieval per effective edit and sentence
   - initial classification does not permanently lock retrieval
4. Verification:
   - evaluates all candidate references and shared knowledge
   - decides reference relevance
5. Reference reconciler:
   - resolves exact entryId/version
   - filters compatibility with accepted category/ErrorCode/replacement
6. Final serializer:
   - attaches only references supporting final output
7. Persistence:
   - persists entryId/version only

Existing hybrid retrieval remains in `rule-search.ts`. The candidate registry caches retrieval decisions by:

- language
- sentence
- effective edit
- category alternatives
- ErrorCode alternatives
- replacement alternatives

Reference versions remain immutable identity. Retrieval relevance is never itself proof of applicability.

### 9. Responsibility Ownership Matrix

| Responsibility | Primary authority | Existing file/function |
|---|---|---|
| Error discovery | Detection Stage | `detection-stage.ts/runDetectionStage` |
| Hypothesis management | Candidate Lifecycle | `candidate-lifecycle.ts/runCandidateLifecycle` |
| Normalization | Candidate Lifecycle | `feedback-processing.ts/normalizeFeedback` |
| Linguistic verification | Verification Stage | `verification-stage.ts/runVerificationStage` |
| Evidence grounding | Correction Resolver | `verify-feedback.ts/applyVerificationResponse` |
| Revision resolution | Correction Resolver | `revalidateRevision` |
| Recovery discovery | Verification Stage output | existing `additionalFeedback` contract |
| Recovery structural validation | Correction Resolver | `recovery-stage.ts/runRecoveryStage` |
| Reference applicability | Reference Reconciler | split `candidate-lifecycle` retrieval and `verify-feedback` reconcile |
| Structural safety | Final/Structural Guard | `atomic-edit.ts`, `final-consistency.ts` |
| Final serialization | Final Feedback Builder | `final-feedback-builder.ts/buildFinalFeedback` |
| Orchestration | Existing assessment root | `assess.ts/assessWriting` |

### 10. Target Architecture Diagrams

#### Target architecture

```mermaid
graph TD
    AC[Immutable AssessmentContext] --> DS[Detection Stage]
    DS --> CL[Candidate Lifecycle]
    CL --> CR[Request-scoped Candidate Registry]
    CL --> KR[Targeted Knowledge Retrieval]
    KR --> CR
    CR --> VS[Verification + Secondary Detection]
    VS --> RES[Unified Correction Resolver]
    RES --> RR[Reference Reconciliation]
    RR --> SG[Structural Safety + Dependent Groups]
    SG --> FF[Final Feedback Serializer]
    FF --> API[Existing Submissions API]
    API --> DTO[Existing WritingFeedback DTO]
```

#### End-to-end sequence

```mermaid
sequenceDiagram
    participant U as Student
    participant API as Submissions API
    participant AC as AssessmentContext
    participant D as Detection Stage
    participant CL as Candidate Lifecycle
    participant R as Registry
    participant V as Verification Stage
    participant C as Correction Resolver
    participant K as Knowledge/Reconciler
    participant S as Structural Guard
    participant F as Final Serializer

    U->>API: submit writing
    API->>AC: create immutable context
    AC->>D: original text/context
    D->>CL: raw findings
    CL->>R: hypotheses and exact anchors
    CL->>K: candidate/target knowledge
    K-->>R: reference candidates
    R->>V: registry snapshot
    V-->>C: unified verification decisions + additional findings
    C->>K: reconcile against accepted correction
    C->>S: candidate/revision/dependency edits
    S-->>F: structurally safe complete candidates
    F-->>API: WritingFeedback[]
```

#### Candidate lifecycle state

```mermaid
stateDiagram-v2
    [*] --> Hypothesized
    Hypothesized --> Consolidated
    Consolidated --> Retrieving
    Retrieving --> PendingVerification
    PendingVerification --> Verified
    PendingVerification --> Uncertain
    PendingVerification --> Unsafe
    PendingVerification --> RejectedGrounded
    PendingVerification --> CorrectionInaccurate
    CorrectionInaccurate --> RevisionPending
    RevisionPending --> Verified
    RevisionPending --> Uncertain
    RevisionPending --> Unsafe
    Uncertain --> RecoveryEligible
    RejectedGrounded --> [*]
    RecoveryEligible --> ProposedRecovery
    ProposedRecovery --> RecoveryUnverified
    RecoveryUnverified --> FinalComplete
    RecoveryUnverified --> Suppressed
    Unsafe --> [*]
    Suppressed --> [*]
    Verified --> FinalComplete
    FinalComplete --> [*]
```

#### Data transformation matrix

| Stage | Input | Output | Identity | Mutation |
|---|---|---|---|---|
| Detection | AssessmentContext | raw findings | None | None |
| Normalization | raw finding | hypothesis | New hypothesis ID | Immutable |
| Consolidation | hypotheses | candidate registry | Candidate ID stable | Merge only |
| Retrieval | candidate + hypotheses | references | Candidate/hypothesis preserved | Add references |
| Verification | registry snapshot | unified decisions | Preserved | Status/evidence |
| Revision | accepted candidate + revision | revised candidate | Candidate ID preserved | Replace current fields |
| Recovery | additional findings | recovery candidate | New candidate ID | No verification |
| Reference reconciliation | candidate + cited refs | final refs | Entry/version | Remove incompatible |
| Final guard | candidate set | output eligibility | Candidate ID | Unsafe/suppress |
| Serializer | eligible candidates | DTO | Candidate ID | Existing output shape |

### 11. Existing File Migration Matrix

| File | Current responsibility | Proposed responsibility | Required change | Logic removed |
|---|---|---|---|---|
| `assessment-context.ts` | Immutable context | Remain immutable input | Add no mutable candidate state | None |
| `assess.ts` | Entire orchestration plus maps | Orchestrator | Own registry and call resolver | Remove ad hoc final arrays/maps |
| `candidate-lifecycle.ts` | Normalize/consolidate/retrieve | Candidate registry and hypothesis merge | Replace spelling score | Remove losing-hypothesis discard |
| `feedback-processing.ts` | Normalization/consolidation | Normalization retained; consolidation simplified | Move fixed merge to registry | Remove `preference()` |
| `detection-stage.ts` | Detection and pre-RAG | Retain | Minimal contract changes | None |
| `verification-stage.ts` | Payload/provider call | Verification + recovery payload | Add unified decision fields | Remove some reconstruction |
| `verify-feedback.ts` | Scope/revision/verdict/references | Correction/evidence/resolution authority | Split internal functions conceptually | Avoid duplicated verdict status logic |
| `recovery-stage.ts` | Independent structural findings | Register secondary candidates | Add dependency and tombstone rules | Keep no independent verification claim |
| `atomic-edit.ts` | Exact edit simulation | Structural authority | Preserve | None |
| `final-consistency.ts` | Combined final consistency | Structural + group final guard | Use registry eligibility | Remove taxonomy-only repeated authority |
| `final-feedback-builder.ts` | Final assembly/logging | Existing DTO serialization | Serialize registry final candidates | Remove parallel state reconstruction |
| `reference-dictionary.ts` | Identity dictionary | Identity validation | Preserve and expose reconciler | No module split |
| `verification-contract.ts` | V2 verdict contract | Unified response parsing | Add fields only if needed | Remove ambiguous redundant fields |

### 12. Logic Removal and Reuse Plan

Reuse without changing:

- `createAssessmentContext`
- Sentence and chunk segmentation
- `normalizeFeedback`
- `validateNormalizedFeedback`
- `validateCorrectionScope`
- `exactAnchor`
- `simulateAtomicEdits`
- `buildReferenceDictionary`
- existing Hybrid RAG retrieval
- existing provider fallback
- existing Mongoose persistence shape

Replace:

- `preference()` fixed category scoring
- Early winner-only consolidation
- Candidate-specific independent local arrays in `assess.ts`
- Final `finalById` reconstruction as primary state authority
- Recovery as a separate parallel feedback list

Merge conceptually:

- Revision and recovery correction resolution
- Candidate references and final reference reconciliation
- Verification statuses and correction eligibility

Remove only after migration coverage:

- `consolidatedAll` if no uncapped trace needed
- Duplicate candidate retrieval maps
- One-off local `final` arrays
- Legacy `referenceDisposition` where unified evidence fields cover it

### 13. Complexity and Performance Budget

#### Logical LLM calls

- Detection: 1.
- Verification + secondary detection: 1.
- Maximum: 2.

No additional verification call for recovery findings.

#### Retrieval

- Pre-detection retrieval: at most existing configured retrieval budget.
- Targeted retrieval: maximum 2 candidates per existing batch pattern.
- Cache by effective edit and classification alternatives.
- Reference dictionary remains deduplicated by entryId/version.

#### Embeddings

- No new embedding call in candidate registry design.
- Existing targeted/pre-detection feature flags remain.
- Vector retrieval budgets remain request-scoped.

#### MongoDB

- No added persistence queries.
- Existing candidate retrieval and reference retrieval queries remain.
- Verification payload must stay compact.

#### Payload

- Candidate registry is not serialized wholesale.
- Verification sends a compact candidate projection:
  - ID
  - sentence ID
  - original anchor
  - hypotheses
  - accepted candidate context
  - reference IDs
- Shared knowledge is deduplicated through the reference dictionary.

#### File/complexity

- Source file count should remain similar or decrease slightly.
- `assess.ts` should become simpler.
- `verify-feedback.ts` is a primary simplification target.
- `candidate-lifecycle.ts` should own hypothesis merging.
- `recovery-stage.ts` should register candidates, not maintain a parallel result system.

### 14. Scenario Walkthroughs

These traces describe proposed behavior, not reproduced runtime results.

#### LIVE-01 — Coordinated verbs

For `wake up` and `go`:

- Both findings become hypotheses/candidates.
- Verification may accept a shared revision or two independent candidates.
- The correction resolver registers both edit anchors.
- Structural guard verifies both exact edits.
- If only `wake up` is accepted, `go` remains recovery candidate or is suppressed by evidence.
- Partial groups are suppressed.

#### LIVE-02 — Cross-sentence temporal

For `cook` and `tell`:

- Each candidate is independent with an original anchor.
- Shared revision is decomposed into two replacements.
- Both accepted members become verified.
- If one member is grounded rejected, it cannot be resurrected.
- Final feedback includes only accepted independent members.

#### LIVE-03 — Parallel structure

For `studying` and `improving`:

- Existing `deciding studying` revision becomes an incomplete correction candidate if it does not cover companion.
- Correction resolver can derive a dependent pair.
- A missing `to improve` or `improve` companion is a recovery member.
- One unsafe/missing member suppresses both.

#### LIVE-04 — Repeated clear

For the second `clear`:

- Candidate identity stores exact original anchor and evidence context.
- Missing ErrorCode does not block correction resolution.
- Evidence must uniquely cover the selected anchor.
- Revision/evidence is grounded or remains uncertain/unsafe.
- Metadata retrieval may be less constrained but candidate remains preserved.

#### LIVE-05 — Contextual classification

For `eatted`:

- Spelling and grammar hypotheses remain in one candidate.
- Effective edit is the same.
- Verification can revise classification to grammar/`GRAM_VERB_FORM`.
- References are reconciled against the accepted grammar correction.
- Only one student-facing feedback item is emitted.

### 15. Implementation Roadmap

#### Phase 1 — Registry extraction

Create candidate registry interfaces and use them inside existing orchestration. Replace winner-only consolidation with hypothesis-preserving merge.

Acceptance:

- One candidate per effective edit.
- Alternative hypotheses retained.
- Existing public DTO unchanged.
- No fixed category score.

#### Phase 2 — Unified decision contract

Normalize verification output before applying candidate changes.

Acceptance:

- No `revision` can conflict with verdict.
- Error rejection and correction rejection are distinct.
- Evidence insufficient never returns verified.

#### Phase 3 — Correction resolver

Coordinate revision and recovery resolution.

Acceptance:

- Revisions preserve candidate identity.
- Recovery cannot resurrect grounded rejected candidates.
- Dependent groups are atomic.

#### Phase 4 — Reference reconciler

Attach references only to accepted final correction.

Acceptance:

- EntryId/version validated.
- Revision references are re-evaluated.
- No reference for unsafe/rejected candidates.

#### Phase 5 — Final simplification

Make `assess.ts` and `final-feedback-builder.ts` consume registry state instead of rebuilding local maps.

Acceptance:

- Fewer parallel candidate representations.
- Diagnostics preserve trace history.
- Existing tests pass.

### 16. Acceptance Criteria

#### Alternative classification preservation

- A candidate with spelling and grammar hypotheses retains both until verification.
- Final output contains no duplicate feedback for one effective edit.
- No fixed category score is used.

#### Identical edit consolidation

- Identical effective edit + replacement merges.
- Hypothesis provenance is retained.
- Competing replacement IDs remain distinct.

#### Incorrect correction versus nonexistent error

- `correction_incorrect` preserves confirmed error eligibility.
- `text_correct` removes groundlessly detected candidate.
- Grounded rejection sets a tombstone.

#### Grounded rejection

- Rejected candidate has no replacement or references.
- Ungrounded rejection remains uncertain, not rejected.

#### Safe correction replacement

- Replacement revision must pass evidence, exact anchor and scope.
- Candidate ID remains stable.
- References are re-evaluated.

#### Coordinated verbs

- Independent candidates or one dependent group must cover both verbs.
- Partial group cannot reach final output.

#### Cross-sentence temporal context

- Shared revision can decompose by exact anchors.
- Independently rejected members are not resurrected.

#### Parallel structure

- Companion correction is a distinct or group member.
- Partial correction cannot remain actionable.

#### Exact repeated anchors

- Evidence and context identify one occurrence.
- Wrong occurrence remains uncertain/unactionable.

#### Reference reconciliation

- Only entryId/version exact matches can be attached.
- Revised category/ErrorCode must match reference metadata.
- No reference for provider unavailable.

#### Provider failure

- Existing scope-safe candidates remain unverified.
- Unsafe candidates remain unsafe.
- No rejection/recovery claim is inferred.

#### Clean English and French

- Clean text remains free of forced language errors in deterministic tests.

#### Long-context writing

- Chunk focus ranges do not become independent candidate evidence.
- Candidate anchors remain inside exact sentence/source offsets.

#### Live benchmark

Deterministic tests validate state transitions and structures.

Live benchmark validates:

- Linguistic correctness
- Provider stability
- Retrieval applicability
- Reference usefulness
- Cross-sentence and dependent corrections

Live benchmark must include an exact response replay format and not be inferred from passing mocks.

### 17. Risks and Remaining Evidence Gaps

#### Risks

- Registry complexity can become oversized if every diagnostic is stored as candidate state.
- Hypothesis preservation can increase payload size.
- Early verification can lose new recovery dependencies.
- Reference reconciliation can reject valid but legacy unclassified rules.
- Recovery remains second-call output not independently verified.

#### Mitigations

- Keep only candidate, hypothesis and transition fields required by resolution.
- Bound hypotheses and recovery findings.
- Use compact verification projections.
- Keep recovery as unverified.
- Preserve final DTO and persistence compatibility.

#### Remaining evidence gaps

- Exact live provider responses.
- Real retrieval applicability.
- Runtime effective feature flags.
- Real embedding/vector ranking.
- Browser reference rendering.
- Exact KGV-10 response replay.

### Final Architecture Decision

The selected design is **consolidated responsibility and data flow**, not a rewrite.

`AssessmentContext` remains immutable input context.

One request-scoped candidate registry becomes the bounded authoritative lifecycle state.

At most two logical LLM calls remain.

Existing public API, feedback DTO and Hybrid RAG are preserved.

Production source modifications: **ZERO**.

---

<a id="source-uwi-07b-implementation-report-md"></a>

## UWI-07B — Tính toàn vẹn của các bản sửa phụ thuộc

**Tài liệu nguồn:** `UWI-07B-Implementation-Report.md`


**Change ID:** `UWI-07B`
**Ngày:** 2026-12-07  
**Trạng thái:** Đã triển khai; kết quả xác minh cuối cùng được ghi bên dưới.

### Phạm vi và nguyên nhân gốc

Pipeline theo từng request đã định tuyến kết quả phát hiện qua vòng đời candidate, unified registry, bước verification, resolver và các bước kiểm tra tính nhất quán cuối cùng. Các lỗi còn lại nằm ở ranh giới giữa những bước này:

1. Một native decision có bằng chứng nguồn hợp lệ có thể bị loại khi thiếu offset, dù quote duy nhất của nó đủ để xác định vị trí trong nguồn. Recovery hiện tại cũng xem một native acceptance đúng cấu trúc nhưng chưa đầy đủ là kết quả có thẩm quyền cao hơn revision legacy hoàn chỉnh đã được xác minh độc lập.
2. Nhiều candidate phụ thuộc có thể nhận cùng một revision hoàn chỉnh. Resolver xem các edit mở rộng giống hệt nhau là xung đột do chồng lấn và loại bỏ chúng, thay vì chỉ áp dụng edit chung một lần.
3. Scope Guard trước đây nới lỏng ngưỡng trùng khớp từ vựng dựa trên hình thức câu và dấu câu. Hình thức đó không chứng minh rằng chủ thể, phủ định, hành động hay ý định được giữ nguyên.
4. Final consistency đã mô phỏng và loại edit sai định dạng hoặc chồng lấn, nhưng chỉ có thể bảo vệ những correction nó nhận được; nó không thể khôi phục một edit hoàn chỉnh đã bị loại ở bước resolver.

### Kiến trúc trước khi sửa

`Detection → Candidate Lifecycle → Unified Candidate Registry → Verification → Unified Resolver → Final Feedback`

Hợp đồng native decision yêu cầu offset tường minh trước khi grounding, ngay cả khi quote là duy nhất. Legacy recovery có thể thay thế decision bị thiếu hoặc sai cấu trúc, nhưng chưa ưu tiên một revision đầy đủ được xác minh chung hơn các native accept từng phần nhưng đúng cấu trúc. Sau đó resolver loại các revision mở rộng giống nhau vì xem chúng là edit chồng lấn. Riêng Scope Guard dùng tỷ lệ giữ lại token làm đại diện cho mức độ hoàn chỉnh của bản sửa toàn câu.

### Kiến trúc sau khi sửa

- Verification stage tiếp tục dùng đúng một lượt gọi verification hiện tại và yêu cầu evidence dựa trên quote khi phù hợp. Server tính offset cho quote duy nhất trong câu đã khai báo; offset tường minh vẫn được kiểm tra nghiêm ngặt.
- Native recovery chỉ dùng decision legacy đã grounding. Khi nhiều candidate có anchor nguồn riêng biệt nhưng cùng một revision hoàn chỉnh đã xác minh, revision đó được ưu tiên áp dụng nguyên khối thay cho các native accept từng phần. Các kết quả `no_error`/`unresolved` tường minh, decision trùng lặp và decision parse được nhưng không grounding được vẫn có thẩm quyền và không bị ghi đè.
- Resolver nhận diện các revision đã grounding, trùng khớp giữa những candidate khác nhau trong cùng câu; giữ lại một edit hoàn chỉnh và đánh dấu các candidate đi kèm là bị chặn do phụ thuộc, thay vì báo xung đột edit. Vì vậy Final Feedback chỉ nhận bản sửa hoàn chỉnh một lần.
- Scope Guard luôn kiểm tra anchor nguồn chính xác, phạm vi câu, hiện tượng lặp ở ranh giới và mô phỏng atomic edit cuối cùng. Hình thức câu/dấu câu không bỏ qua kiểm tra lexical overlap. Chỉ native decision không được legacy recovery thay thế, có semantic review tường minh với grammar, meaning, scope, completeness đạt và các khẳng định participants/polarity/actions/intent đều được đánh dấu preserved mới được dùng nhánh low-overlap; legacy analysis tổng quát không cấp quyền bỏ qua guard.
- Resolver chỉ coalesce các candidate có cùng revision đầy đủ đã grounding. `accept` riêng biệt không được hấp thụ vào revision dùng chung; nếu edit của nó chồng lấn, resolver loại toàn bộ nhóm xung đột. Candidate companion được gắn provenance tới owner và edit key, được kiểm tra lại khi commit.
- Final consistency và phép chiếu feedback vẫn được giữ nguyên. Không thêm trạng thái verification nội bộ vào nội dung hiển thị cho học viên.

### Các file đã sửa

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

### Regression coverage

Kiểm thử tích hợp gửi hai phát hiện candidate phụ thuộc cho mỗi câu, nhận cùng một revision hoàn chỉnh đã grounding cho từng candidate, áp dụng feedback trả về lên câu nguồn rồi xác nhận kết quả chính xác:

1. `She decided studying harder and improving her writing skills.` → `She decided to study harder and improve her writing skills.`
2. `He wants playing football and watching movies.` → `He wants to play football and watch movies.`
3. `She enjoys to swim and to dance.` → `She enjoys swimming and dancing.`
4. `He plans visiting Paris and learning French.` → `He plans to visit Paris and learn French.`

Có thêm một regression tiếng Pháp kiểm tra cùng luồng revision phụ thuộc. Mỗi trường hợp xác nhận assessment chỉ dùng đúng hai lượt gọi `generateJSON`, tương ứng với các stage detection và verification hiện có.

### Final safety review và kết quả xác minh

Safety review phát hiện hai lỗi cần sửa sau lượt triển khai ban đầu:

1. `validateCorrectionScope` bỏ qua lexical guard khi nhận `semanticVerified=true`. Luồng legacy truyền giá trị này chỉ từ các cờ analysis chung, nên một câu fragment `"get"` có thể được xác nhận dù không bảo toàn nội dung câu. Đã bỏ bypass đó ở legacy revised/confirmed path; low-overlap chỉ được phép ở Unified Resolver khi `semanticReview` native parse hợp lệ, gồm checklist tường minh về participants, polarity, actions và intent. Contract test từ chối từng claim thiếu/sai. Complete-sentence shape hoặc dấu câu không được dùng làm bằng chứng semantic.
2. Resolver từng coalesce một native `accept` vào full-sentence `revise` chỉ vì anchor nằm trong phạm vi revision. Điều này có thể nuốt một edit xung đột như thay `"apples"` bằng `"peaches"`. Đã bỏ absorption của accept riêng biệt. Conflict hiện chặn owner revision và toàn bộ candidate thuộc shared-revision group; regression mới kiểm tra cả ba outcome đều là `suppressed: conflict`.

Provenance của companion chỉ được tạo cho các `revise` giống hệt nhau, grounded, trên anchor nguồn khác nhau và edit hiệu lực bao phủ từng anchor. Commit xác minh owner, sentence, phạm vi anchor, edit key và effective touched range. Nhóm không được áp dụng từng phần nếu candidate được chạm tới còn unresolved/no-error. `assess.ts` kiểm tra `recoveredIds` trước khi cấp semantic-review flag, nên semantic review được tổng hợp từ legacy output không mở lại low-overlap bypass. Kiểm thử native complete quyết định ngăn shared legacy revision ghi đè decision hợp lệ.

Kết quả thực tế của lần chạy cuối:

- `npm run typecheck` — **PASS** (exit code 0).
- `npm run test:writing` — **PASS**, 247 test thành công, 0 test thất bại (exit code 0).
- `git diff --check` — **PASS** (exit code 0).

### Các điểm cần lưu ý

- Tính đúng đắn về ngữ nghĩa phụ thuộc vào semantic review của mô hình verification; grounding nguồn, scope, grouping, provenance và áp dụng atomic edit được kiểm tra cục bộ. Regression test dùng provider mock xác định, không chứng minh chất lượng review của provider thật.
- Các revision phụ thuộc chỉ được gộp khi verifier trả về cùng một edit đầy đủ đã grounding cho các candidate liên quan. `accept` khác biệt hoặc chưa đủ bằng chứng không được coalesce; các edit chồng lấn bị loại thay vì chọn một correction theo thứ tự.
- Không chạy toàn bộ test suite của repository hoặc production build vì không nằm trong yêu cầu; việc xác minh chỉ gồm Writing suite, typecheck và diff check được yêu cầu.

### UWI07B-FIX — Verb Form Correction Integrity

**Change ID:** `UWI07B-FIX`

#### Nguyên nhân và điểm mất feedback

- `GRAM_VERB_FORM` đã được taxonomy cho phép dưới category `grammar`; các bước normalize, candidate, evidence, scope, resolver và final consistency không có bộ lọc riêng loại mã này. Mock end-to-end xác nhận correction được giữ nguyên trong cả legacy lẫn native resolver khi verifier trả quyết định hợp lệ.
- Detection và verification trước đây nhắc chung đến infinitive/gerund nhưng không yêu cầu tách rõ `to` làm dấu hiệu to-infinitive, `to` làm giới từ cần gerund và bare infinitive sau modal; cũng không mô tả việc thêm/bỏ `to` cùng thay đổi dạng động từ như một correction thống nhất. Đã bổ sung hướng dẫn tổng quát cho tiếng Anh, không liệt kê động từ/câu mẫu.
- Tầng trực tiếp ẩn correction trên giao diện là `WritingWorkspace`: feedback `language_error` chỉ được hiển thị khi `verificationStatus === "verified"`. Đây là hàng rào an toàn, không phải nguyên nhân để bỏ qua verification; không nới lỏng hoặc thay đổi nó. Khi detector/verifier không đồng ý hoặc chưa grounding được correction, feedback không hiện là đúng theo policy hiện tại.
- Không có bằng chứng code cho thấy `GRAM_VERB_FORM` bị loại do taxonomy hoặc KB. Regression mock xác nhận cả hai chế độ không gọi Knowledge Base. Không thay đổi KB.

#### File thay đổi

| File | Nội dung |
|---|---|
| `lib/writing/detection-contract.ts` | Hướng dẫn tiếng Anh phân biệt infinitive marker, prepositional `to`, modal bare infinitive, và xử lý đồng bộ việc thêm/bỏ marker với dạng động từ. |
| `lib/writing/verify-feedback.ts` | Thêm cùng phép phân biệt vào kiểm chứng; bắt buộc mô phỏng correction trong câu đầy đủ. Không nới Scope Guard. |
| `tests/writing-feedback-assessment.test.ts` | Thêm mock end-to-end cho bảy lỗi, chạy qua cả legacy và native paths; xác nhận correction áp dụng cho ra câu đích, trạng thái verified để UI hiển thị, 2 LLM calls và 0 KB calls. Thêm negative test câu hợp lệ không bị gắn lỗi. |
| `docs/UWI-07B-Implementation-Report.md` | Bổ sung kết quả UWI07B-FIX vào báo cáo hiện có. |

#### Regression và xác minh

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

#### Mock và live AI

Các regression trên là mock tests: chúng kiểm tra pipeline từ detection envelope qua legacy/native verification, grounding, Scope Guard, resolver, final feedback và điều kiện hiển thị khi provider trả correction/evidence hợp lệ. Chúng không chứng minh live model luôn phát hiện hoặc xác minh các lỗi này.

Đã mở `http://127.0.0.1:3002/skills/writing`; trang vẫn ở trạng thái “Đang tải đề Writing…” và tài khoản còn “Đang kiểm tra tài khoản”, kèm lỗi WebSocket HMR. Không thể thực hiện submission bằng live AI trong browser hiện tại; không tuyên bố live AI PASS. Cần xác minh lại bằng tài khoản và cấu hình provider đang hoạt động.

---

<a id="source-uwi-07c-architecture-simplification-md"></a>

## UWI-07C — Global Integrity & Architecture Simplification

**Tài liệu nguồn:** `UWI-07C-Architecture-Simplification.md`


**Loại công việc:** Architecture audit và triển khai `UWI-07C-01`
**Ngày audit:** 2026-12-07
**Phạm vi:** Writing AI từ detection đến feedback projection và hiển thị học viên
**Kết quả:** Audit kiến trúc hoàn tất; `UWI-07C-01` đã triển khai và kiểm thử bằng mock. Các Change ID tiếp theo chưa thực hiện.

### 1. Tóm tắt

Pipeline đã có các mảnh kiến trúc đích — `UnifiedDecision`, `CandidateRegistry`, `correction-resolver` và `final-consistency` — nhưng chúng chưa phải các chủ sở hữu duy nhất:

1. `verification-contract.ts` hỗ trợ đồng thời legacy `VerificationRecordV2`, native `UnifiedDecision`, grounding, chuyển đổi legacy sang native và recovery/precedence.
2. `CandidateRegistry` lưu candidate native nhưng cũng mang state/projection riêng cho legacy. Luồng legacy vẫn tạo kết quả qua `applyVerificationResponse`; luồng native đi qua `correction-resolver`.
3. Normalize/validate/scope-check/atomic simulation được gọi lại ở nhiều boundary. Một số lần là defense-in-depth hợp lý; một số đang lặp vì cùng logic được chia giữa lifecycle, legacy verifier, recovery và final pass.
4. `final-feedback-builder` là orchestrator/projection, còn `final-consistency` là output guard; hai vai trò có thể được giữ riêng nhưng cần chốt rõ final guard là nơi duy nhất được phép xác nhận integrity của batch sau projection.
5. Secondary Detection Recovery (`recovery-stage.ts`) không phải cùng cơ chế với native/legacy decision recovery (`recoverNativeDecisions`). Hai cơ chế hiện cùng được gọi là recovery nhưng thực hiện việc khác nhau.

**Đề xuất:** giữ Hybrid RAG, detection/verification calls, grounding, semantic/scope safety, dependency/conflict resolution, atomic edit primitive và student visibility gates. Chuẩn hóa nội bộ theo thứ tự: Unified Decision Contract → một Candidate Registry → một Resolver → một Final Integrity Guard. Không gộp các guard chỉ vì chúng cùng kiểm tra anchor hoặc edit; trước hết phải phân biệt boundary và invariant.

### 2. Phạm vi và phương pháp

- Đọc 34 file TypeScript trong `lib/writing/`, các boundary liên quan trong `WritingWorkspace.tsx`, `editor-highlight.ts` và schema `WritingAttempt`.
- Đếm LOC bằng `wc -l`; LOC là số dòng vật lý, bao gồm dòng trống và comment.
- Đếm dependency tĩnh nội bộ bằng các import/re-export tương đối trong `lib/writing/`: **92 cạnh**, không tính package ngoài, alias `@/…`, dynamic import hay dependency chỉ có lúc chạy.
- Kiểm tra pipeline điều phối, các contract, nơi gọi Scope Guard/atomic edit, resolver, final consistency, và hai bề mặt hiển thị cho học viên.
- Đây là audit theo source hiện tại, không phải kiểm chứng live AI/provider. Không chạy typecheck/test trong phạm vi audit-only.

Worktree đã có thay đổi từ UWI-07B/UWI07B-FIX trước khi audit bắt đầu. Audit không sửa hay hoàn nguyên các thay đổi đó. File UWI-07B và `pipeline-audit.ts` là thành phần của công việc trước, không phải thay đổi của UWI-07C.

### 3. Số liệu module và dependency

#### 3.1 Quy mô

| Phạm vi | Số module | LOC |
|---|---:|---:|
| Toàn bộ `lib/writing/**/*.ts` | 34 | 8,554 |
| Tập pipeline/decision/final-integrity cốt lõi bên dưới | 15 | 4,727 |
| Riêng `rule-search.ts` (Hybrid RAG retrieval) | 1 | 2,545 |

`rule-search.ts` chiếm khoảng 29.8% LOC của `lib/writing/`. Đây là thành phần RAG lớn nhưng không phải mục tiêu gộp vào pipeline decision; giữ nguyên ngoài phạm vi simplification này.

| Module cốt lõi | LOC | Import nội bộ trực tiếp | Trách nhiệm hiện tại |
|---|---:|---:|---|
| `assess.ts` | 484 | 14 | Điều phối detection, candidate lifecycle, verification, native/legacy commit, recovery và final builder |
| `detection-contract.ts` | 156 | 5 nơi dùng | Parse/chuẩn hóa detection response, instructions và limit |
| `feedback-processing.ts` | 537 | 4 | Normalize, anchor resolve, domain validation, narrow/consolidate, tạo hypotheses |
| `verify-feedback.ts` | 1,212 | 5 nơi dùng; 6 import nội bộ | Legacy verification, evidence/reference decisions, Scope Guard, revision revalidation, prompt và projection |
| `contracts/verification-contract.ts` | 380 | 5 nơi dùng; 3 import nội bộ | Legacy/native contracts, parse, grounding, projection và native recovery |
| `pipeline/detection-stage.ts` | 129 | 4 | Một detection provider call và knowledge retrieval |
| `pipeline/candidate-lifecycle.ts` | 397 | 2 nơi dùng; 8 import nội bộ | Normalize/validate/consolidate, retrieval và tạo candidate |
| `pipeline/verification-stage.ts` | 264 | 2 nơi dùng; 6 import nội bộ | Một verification provider call, payload/reference dictionary, native/legacy response |
| `pipeline/candidate-registry.ts` | 254 | 6 nơi dùng; 2 import nội bộ | Candidate/hypothesis state, legacy outcome bridge, competing replacement và projection |
| `pipeline/correction-resolver.ts` | 186 | 2 nơi dùng; 4 import nội bộ | Native choice/coalesce, dependency/conflict, atomic planning, commit và feedback projection |
| `pipeline/recovery-stage.ts` | 168 | 1 nơi dùng; 5 import nội bộ | Secondary detection findings, validate/scope/simulate và recovery groups |
| `correction/atomic-edit.ts` | 43 | 4 nơi dùng | Exact anchor, batch atomic simulation, revision decomposition |
| `correction/final-consistency.ts` | 259 | 1 nơi dùng; 3 import nội bộ | Final exact-anchor/replacement/overlap/simulation, taxonomy, recovery-group integrity và status normalization |
| `pipeline/final-feedback-builder.ts` | 238 | 1 nơi dùng; 7 import nội bộ | Kết hợp projection, final guard, feedback cap và diagnostic/log preparation |
| `pipeline/pipeline-audit.ts` | 20 | 1 nơi dùng | Chỉ tổng hợp counters; không ghi student text |

Các file còn lại trong inventory:

| Module | LOC | Module | LOC |
|---|---:|---|---:|
| `content.ts` | 10 | `error-taxonomy.ts` | 16 |
| `client-api.ts` | 17 | `ingestion.ts` | 36 |
| `request-body.ts` | 37 | `embedding.ts` | 41 |
| `import-jobs.ts` | 57 | `draft-store.ts` | 60 |
| `pipeline/assessment-context.ts` | 61 | `explain-issue.ts` | 64 |
| `preprocess.ts` | 70 | `read-docx.ts` | 76 |
| `parse-training.ts` | 85 | `rule-store.ts` | 107 |
| `pipeline/knowledge-context.ts` | 112 | `editor-highlight.ts` | 122 |
| `contracts/reference-dictionary.ts` | 156 | `types.ts` | 155 |
| `rule-search.ts` | 2,545 | — | — |

*Bảng module còn lại được nhóm để rút gọn. Tổng 34 module/8,554 LOC tính mỗi file đúng một lần.*

#### 3.2 Độ tập trung và coupling

- `assess.ts` là hub điều phối có số dependency nội bộ trực tiếp cao nhất (**14**). Đây là orchestration phức tạp, không nhất thiết là logic cần đưa sang một module khác.
- `types.ts` được **20/34 module** import trực tiếp; thay đổi các kiểu feedback/anchor có blast radius lớn.
- `error-taxonomy.ts` được 6 module sử dụng; `assessment-context.ts` 6; `candidate-registry.ts` 6; `verification-contract.ts` 5; `verify-feedback.ts` 5; `atomic-edit.ts` 4.
- Đồ thị import có **một SCC hai module**: `candidate-registry.ts` ↔ `verification-contract.ts`. Hai chiều hiện là dependency type-only; đây là coupling khái niệm, không phải bằng chứng về vòng lặp runtime. `feedback-processing.ts` còn import runtime `effectiveEditKey` từ registry, khiến domain normalization phụ thuộc implementation/state của registry.
- `candidate-lifecycle.ts` gọi `validateCorrectionScope` từ `verify-feedback.ts`; do đó lifecycle phụ thuộc module legacy verifier 1,212 LOC chỉ để dùng một policy/check. `recovery-stage.ts` cũng dùng cùng entry point.

### 4. Kiến trúc hiện tại: Detection → Student Feedback

1. **Context:** `createAssessmentContext` phân đoạn bài viết, sentence/chunk ranges và tạo context dùng chung. Word-limit feedback được tạo trước detection.
2. **Detection:** `runDetectionStage` thực hiện một provider call; có thể lấy Hybrid RAG knowledge. `readDetectionResponse` kiểm tra cấu trúc response. Coverage được đối chiếu với sentence IDs trong `assessWriting`.
3. **Candidate lifecycle:** `runCandidateLifecycle` normalize, resolve anchor, validate theo context/prompt, consolidate/narrow và thực hiện retrieval bổ sung/hypothesis retrieval. Candidate sau đó được đăng ký bằng `registerLegacyCandidates`.
4. **Verification:** nếu có candidate (hoặc secondary recovery cần chạy), `runVerificationStage` thực hiện một verification provider call. Khi `WRITING_UNIFIED_RESOLVER_ENABLED=true`, payload thêm `unifiedCandidates`; response có thể chứa native decisions lẫn legacy `verifications`. Dictionary/RAG references được chuẩn hóa và nén trong payload.
5. **Hai nhánh quyết định:**
   - Legacy: `applyVerificationResponse` tạo kết quả verification/feedback; `commitLegacyOutcomes` ghi chúng vào registry bridge và `readLegacyOutcomes` dựng projection.
   - Native: `prepareNativeDecisions`/`recoverNativeDecisions` parse, ground và quyết định precedence; `planUnifiedResolutions` + `commitUnifiedResolutions` chọn/coalesce/conflict-check; `projectUnifiedFeedback` dựng feedback.
   - Trong nhánh native, legacy result vẫn được tính trong cùng response và có thể là nguồn recovery. Đây không phải thêm LLM call nhưng là hai representation, hai luồng kết quả và hai cơ chế commit.
6. **Secondary recovery:** `runRecoveryStage` xử lý kết quả bổ sung sau verification. Đây là recovery từ secondary detection, sinh candidate mới, group, normalize/validate/scope-check/atomic simulate. Nó khác hẳn `recoverNativeDecisions`, vốn khôi phục/đối chiếu native và legacy decisions.
7. **Final projection:** `buildFinalFeedback` ghép candidate đã consolidate, kết quả đã resolve và recovered items; `runFinalConsistency` kiểm tra batch sau khi ghép; sau đó áp dụng cap giữ nguyên recovery groups.
8. **Student boundary:** `WritingWorkspace` chỉ hiển thị language-error có `verificationStatus === "verified"`; `editor-highlight.ts` cũng chỉ tạo highlight cho verified item và exact anchor. Internal status không được đưa thành thông báo cho học viên. Schema lưu các status nội bộ trong feedback; không cần đổi schema để thực hiện simplification.

Luồng chính có tối đa một detection call và một verification call theo code hiện tại; secondary detection là dữ liệu trả về qua verification stage trong config đó, không được đề xuất thành provider call mới.

### 5. Đánh giá theo nhóm kiến trúc

#### 5.1 Native/Legacy Verification và Unified Decision Contract

**Nên giữ**

- `UnifiedDecision` làm representation nội bộ duy nhất cho verdict/revision/evidence/semantic review.
- Parse nghiêm ngặt, exact quote/offset grounding, provenance của evidence/reference và kiểm tra semantic/scope tại boundary quyết định.
- Một provider verification request hiện tại; legacy output chỉ là compatibility input trong giai đoạn chuyển tiếp.

**Nên hợp nhất**

- Legacy record parsing → adapter tạo decision nội bộ → grounding/registry → resolver. Adapter chỉ tồn tại tại biên response, không chạy một resolver riêng.
- Tách rõ “parse”, “ground”, “precedence/recovery” trong contract; tránh để file contract vừa chứa hai external schemas vừa là nơi thực hiện policy recovery.
- Làm dependency một chiều cho provenance types để bỏ type-cycle Registry ↔ Contract. Giữ định nghĩa unified decision ở contract; registry chỉ giữ provenance trung tính, không cần phụ thuộc ngược vào kiểu response contract.

**Không nên loại bỏ**

- Legacy adapter trước khi bảo đảm tất cả provider/fixtures/cấu hình cũ đã được migrate.
- Evidence grounding hoặc semantic review. Complete sentence, dấu câu, lexical overlap hay một verdict `accept` đơn lẻ không đủ làm bằng chứng an toàn.

#### 5.2 Candidate Lifecycle và Unified Candidate Registry

**Trùng/không rõ boundary**

- `feedback-processing.ts` đã normalize, validate, narrow, consolidate và tạo hypotheses; `candidate-lifecycle.ts` lại điều phối các bước đó, retrieval và scope validation.
- `CandidateRegistry` đồng thời là registry state, legacy outcome store/projection, competing replacement planner và hypothesis context projector.
- Feedback ban đầu đi qua lifecycle nhưng chưa phải mọi nguồn correction đều có cùng registry lifecycle; secondary recovery tạo thêm findings qua đường riêng.

**Đề xuất**

- Giữ một registry sở hữu identity, original anchor, hypotheses, provenance và resolution state cho cả detection candidates lẫn secondary recovery candidates.
- Registry không sở hữu parsing provider response, RAG search hay giao diện feedback. Candidate từ mỗi nguồn được thêm vào registry qua cùng invariant về identity/anchor, trước khi resolver quyết định.
- Phân biệt rõ ingress normalization với validation: parser xác nhận shape; normalizer chuẩn hóa anchor/enums; validator áp domain/context constraints. Chỉ bỏ lượt gọi lặp sau khi chứng minh hai boundary đang xác nhận cùng invariant.
- Chuyển `effectiveEditKey`/các kiểu provenance thành dependency một chiều, tránh normalization phải import runtime registry implementation.

#### 5.3 Unified Resolver và Recovery

**Nên giữ resolver làm nơi ra quyết định duy nhất**

- Resolution cho native và legacy-adapted decisions cùng đi qua một resolver.
- Resolver sở hữu dependency/coalesce, replacement conflict, selection precedence, provenance commit và projection source-of-truth.
- Legacy outcomes chỉ còn là adapter input trong migration; không còn `commitLegacyOutcomes`/`readLegacyOutcomes` như một state machine song song sau khi parity đã được chứng minh.

**Cần phân loại trước khi đổi**

- `recoverNativeDecisions`: tương thích native/legacy decision và precedence.
- `recovery-stage.ts`: secondary detection, tạo candidate mới và group phụ thuộc.
- Shared revision coalescing trong resolver: nhiều candidate có thể cần cùng edit tổng hợp; provenance từng member phải được giữ để không mất correction phụ thuộc.

Không gộp hai loại recovery thành một thuật toán chỉ vì tên giống nhau. Secondary candidates cần được register trước khi resolver chốt output; nếu đổi thứ tự orchestrator, phải bảo toàn điều kiện chạy, giới hạn feedback và group integrity.

#### 5.4 Normalization, Validation, Consolidation

- Detection parser, `normalizeFeedback`, `validateNormalizedFeedback` và consolidation giải quyết các cấp khác nhau: response shape → canonical representation/anchor → prompt/context constraints → duplicate/competing edits. Chúng không thể xóa đồng loạt.
- `narrow()` sửa phạm vi edit trước decision; đó là transformation có thể ảnh hưởng meaning/provenance, không chỉ là dedup. Không được bỏ hoặc chuyển qua final pass nếu chưa chứng minh anchor/replacement mapping.
- Recovered feedback tự chạy normalization/validation/scope checks. Có thể dùng chung helper ở ingress, nhưng vẫn cần chạy đối với nguồn input khác nhau (detection vs recovery).

#### 5.5 Scope Guard, Atomic Validation và Final Consistency

**Các invariant thiết yếu**

- Exact anchor phải khớp nguyên văn với source trước khi sửa.
- Scope/semantic validation không được cho phép thay đổi subject, polarity, action hoặc ý nghĩa gốc chỉ vì replacement là câu hoàn chỉnh.
- Resolver phải giữ các dependent edits theo nhóm và từ chối các conflict thật; không commit một phần group.
- Batch edit sau projection phải có thể áp dụng đồng thời lên source; final guard giữ vai trò fail-closed cuối cùng.

**Vùng lặp đáng kiểm tra**

- `validateCorrectionScope` được gọi từ legacy verification/revision revalidation, candidate lifecycle, fallback, recovery và native resolver callback.
- Exact-anchor validation xảy ra tại normalization/grounding, Scope Guard, atomic edit và final consistency. Một số là kiểm tra ingress, một số là precondition khi resolve, và một số là final defense; không phải mọi lần đều thừa.
- `simulateAtomicEdits` được gọi trong resolver/recovery và final consistency. Resolver cần bảo đảm tính atomic của resolution/group; final consistency cần bảo vệ batch thực tế sau merge/projection. Đây là hai boundary khác nhau, nhưng final consistency không nên tái triển khai policy selection/conflict của resolver.
- Final consistency cũng kiểm tra recovery group completeness, taxonomy và status projection; các trách nhiệm này không thuộc exact-edit primitive.

**Đích simplification:** giữ `atomic-edit.ts` làm primitive thuần; resolver làm decision/group/conflict policy; gom các kiểm tra sau merge vào đúng một `runFinalConsistency`. Không xóa pre-resolver semantic guard. Chỉ giảm lượt anchor/simulation lặp khi có test chứng minh invariant tương đương tại boundary cuối.

#### 5.6 Final Feedback Projection và Student UX

- `projectLegacyDecisions`, `applyVerificationResponse`, `projectLegacyOutcomes`, `projectUnifiedFeedback` và `buildFinalFeedback` tạo nhiều hình dạng feedback ở các giai đoạn khác nhau. Mục tiêu là một projection nội bộ duy nhất sau resolver; final builder chỉ orchestration/cap/diagnostics.
- Giữ verified-only display và verified-only editor highlighting. Chúng chặn các output ở hai bề mặt khác nhau; việc status không hiển thị không phải lỗi cần “khôi phục” bằng cách cho hiện unverified feedback.
- Giữ final cap và logic không cắt đôi recovery group.
- Schema `WritingAttempt` giữ validation feedback IDs, revision IDs và anchors; UWI-07C không cần thay schema.

### 6. Phân loại thành phần

| Hành động | Thành phần | Lý do/điều kiện |
|---|---|---|
| **Giữ** | Hybrid RAG: `rule-search`, `knowledge-context`, `reference-dictionary` | Retrieval, reference identity và language-aware evidence; không phải duplicate resolver |
| **Giữ** | `atomic-edit.ts` | Shared primitive nhỏ, thuần và dùng ở nhiều boundary |
| **Giữ** | Evidence grounding, Scope Guard, resolver dependency/conflict checks, final fail-closed guard | Các invariant khác nhau; cần giữ dù có thể chuẩn hóa cách gọi |
| **Giữ** | EN/FR prompts/taxonomy, free-tier/LLM-call policy, verified-only UI filters | Chính sách hiện hành và yêu cầu sản phẩm |
| **Hợp nhất** | Legacy/native result handling trong `verification-contract.ts`, `verify-feedback.ts`, `assess.ts` | Duy trì adapter ở provider edge, đưa cả hai về một Unified Decision nội bộ |
| **Hợp nhất** | Legacy state/projection và native registry/resolver | Một registry/resolver source-of-truth sau khi parity và migration gate đạt |
| **Hợp nhất** | Correction candidate từ detection và secondary recovery | Đăng ký cùng identity/provenance/dependency model trước khi resolve |
| **Đơn giản hóa** | `final-feedback-builder.ts` | Chỉ ghép projection, final guard, cap và diagnostics; không quyết định ngữ nghĩa candidate |
| **Đơn giản hóa** | Ingress normalize/validate call graph | Phân vai shape vs canonicalization vs domain validation, loại bỏ duplicate invocation có test chứng minh |
| **Chưa loại bỏ** | Legacy DTO/adapter, recovery compatibility, Scope Guard calls | Xóa quá sớm có thể làm mất provider compatibility, semantic safety hoặc dependent provenance |
| **Ngoài phạm vi** | `rule-search.ts` internals, database/schema/embedding/free-tier | Không phải mục tiêu audit simplification; phải giữ nguyên theo yêu cầu |

### 7. Rủi ro khi gộp/loại bỏ

| Rủi ro | Tác động có thể xảy ra | Điều kiện an toàn trước khi migrate |
|---|---|---|
| Legacy-to-native projection bị đổi | Native decision hợp lệ bị ghi đè, hoặc legacy fallback quá rộng | Test precedence: native complete/grounded thắng; fallback chỉ cho native thiếu/invalid |
| Registry trở thành state source duy nhất | Mất provenance/member identity khi shared revisions coalesce | Lưu member IDs, original anchors, revision/evidence source và resolution reason xuyên suốt |
| Recovery candidate đổi thứ tự đăng ký | Dependent correction bị bỏ một phần hoặc resolver không thấy candidate cạnh tranh | Batch/group tests qua recovery → registry → resolver → final guard |
| Scope Guard bị thu gọn sai | Replacement đổi subject, phủ định, hành động hoặc nghĩa | Giữ semantic evidence và negative tests; không dùng overlap/fluency/punctuation làm proxy |
| Final guard bị bỏ vì resolver đã validate | Projection/merge/cap có thể tạo batch khác với plan đã kiểm tra | Final guard tiếp tục kiểm tra output thật sau mọi merge |
| Parser/validator bị gộp thành một hàm | Input sai shape đi sâu hơn hoặc canonicalization bị bỏ | Contract tests cho invalid shape, malformed anchor, wrong language/prompt scope |
| Verification prompt/DTO đổi | Provider trả output tương thích một phần, feedback biến mất | Contract fixtures EN/FR, legacy/native/provider response tests trước rollout |
| Unified projection thay nhiều projection | Prompt/style feedback hoặc references bị rơi | Snapshot parity theo kind, IDs, explanations, references, statuses và ordering |
| Recovery groups gặp feedback cap | Candidate nhóm bị cắt rời hoặc cả group bị suppressed | Giữ group completeness invariant và test boundary quanh maximum |

### 8. Lộ trình migration theo Change ID

#### `UWI-07C-01` — Chốt Unified Decision Contract

- Ghi rõ một internal decision shape và semantics của `accept`, `revise`, `reject`, `uncertain`, evidence, semantic review, references và provenance.
- Đưa legacy response qua adapter tại verification boundary; không tăng số provider/LLM call.
- Làm import dependency một chiều, loại type-cycle Registry ↔ Contract.
- **Gate:** typecheck; unit contract/grounding tests; native-vs-legacy precedence tests; EN/FR fixture parity; giữ nguyên số call logical.

#### `UWI-07C-02` — Một Candidate Registry

- Registry sở hữu mọi candidate từ detection và recovery với identity, source/provenance, original anchor, hypotheses và dependency membership.
- Chuyển recovery candidates qua cùng registration invariants; không đưa retrieval/prompt/provider logic vào registry.
- Loại legacy outcome state/projection chỉ sau khi adapter/registry parity chứng minh đầy đủ output.
- **Gate:** uniqueness/anchor/provenance tests; coalesced dependent candidate tests; recovery group completeness; không mất candidate khi cap.

#### `UWI-07C-03` — Một Unified Resolver

- Cho cả native decision và legacy-adapted decision đi qua cùng selection/coalesce/conflict/dependency resolver.
- Giữ nguyên atomic group decision và reject thật conflicts; resolver là nơi duy nhất chọn correction được commit.
- Gỡ `commitLegacyOutcomes`/legacy resolver path khi không còn consumer, không trước đó.
- **Gate:** end-to-end mocked pipeline tests cho dependency/conflict, complete native precedence, legacy fallback và correction output đồng thời có thể áp dụng.

#### `UWI-07C-04` — Một Final Integrity Guard

- Chuẩn hóa final check trên output sau resolver, recovery merge và feedback projection.
- Chỉ `runFinalConsistency` xác nhận final batch, exact anchors, replacements, overlaps, combined simulation, recovery groups, taxonomy/status consistency.
- Giữ Scope Guard trước commit để semantic/scope safety; tránh để final guard tự suy luận ngữ nghĩa.
- **Gate:** negative semantic/scope tests, invalid anchors, overlap thật, combined edit failure, incomplete recovery group, status leakage và verified-only UI tests.

#### `UWI-07C-05` — Gỡ compatibility residue

- Xóa adapter/legacy projection chỉ sau khi log counters và test fixtures chứng minh không còn caller/consumer.
- Rà soát diagnostics chỉ đếm/ghi metadata cần thiết; không log student text/provider payload.
- **Gate:** full writing suite, typecheck, `git diff --check`, API/UI projection parity và rollout rollback point.

`UWI-07C-01` được triển khai sau audit như mô tả ở mục 10. Các Change ID `UWI-07C-02` đến `UWI-07C-05` vẫn là kế hoạch, chưa thực thi.

### 9. Kết quả kiểm thử và giới hạn audit

- **Thay đổi source trong audit ban đầu:** không; triển khai sau đó chỉ thuộc `UWI-07C-01`.
- **Giới hạn dependency report:** 92 cạnh chỉ tính static relative imports/re-exports nội bộ; không phải call graph runtime và không bao gồm alias imports.
- **Giới hạn LOC của audit:** snapshot source trước `UWI-07C-01`, kể cả thay đổi chưa commit từ UWI-07B trước đó; 34 file `lib/writing/**/*.ts`. Không tính test, UI, API route hay schema vào tổng 8,554 LOC.
- **Live AI/provider validation:** audit ban đầu không thực hiện; kết quả thử live sau triển khai được ghi ở mục 10.6.

**Kết luận audit:** Có thể đơn giản hóa kiến trúc mà không bỏ các guard thiết yếu, nhưng phải migrate theo contract → registry → resolver → final guard. Không nên gộp mọi kiểm tra thành một “validator”: grounding, semantic scope, dependency resolution và final atomic integrity bảo vệ các boundary khác nhau.

### 10. UWI-07C-01 — Unified Decision Contract

#### 10.1 Thay đổi contract

**Trước:** provider phải trả về phần lớn identity/canonical metadata (`sentenceId`, hypothesis/provenance và anchor/evidence offsets) cùng với decisions. Backend xử lý native và legacy response với các bước chuẩn hóa/grounding đan xen; một response có ý nghĩa hợp lệ vẫn có thể bị từ chối do thiếu metadata backend có thể suy ra.

**Sau:** provider có thể trả về `decisions` với semantics `accept`, `revise`, `no_error` hoặc `unresolved`, exact evidence quote và phần nội dung revision cần thiết. `sentenceId`, offsets và provenance không còn bắt buộc khi backend xác định duy nhất được từ Candidate Registry, sentence map và exact quote. Candidate/hypothesis identity chỉ được suy ra khi không mơ hồ; trường hợp có nhiều hypothesis khả dĩ bị từ chối với diagnostic field/reason cụ thể. `revise` có thể gắn vào nhiều candidate chỉ khi decomposition chứng minh đầy đủ các anchor thay đổi, không overlap và không ghi đè một decision explicit khác.

Contract canonical nội bộ vẫn giữ offsets, anchor, candidate/hypothesis identity, evidence và provenance để grounding/resolver dùng. `unifiedDecisions` cùng legacy `verifications` tiếp tục được chấp nhận ở compatibility boundary; Legacy Pipeline chưa bị xóa.

#### 10.2 Field đã rút gọn và logic dư thừa

- Rút khỏi yêu cầu provider bắt buộc: `sentenceId`, source offsets/anchor offsets và provenance được backend suy ra an toàn. `candidateId`/`hypothesisId` vẫn cần khi context không đủ để xác định duy nhất.
- Hỗ trợ envelope mới `decisions` và alias `unifiedDecisions`; backend chuẩn hóa cả envelope lẫn record trước khi resolver đọc.
- Chuẩn hóa semantic review compact `{passed, reasonVi}` về nội bộ; không coi review thất bại là accept/revise. Dạng verbose cũ vẫn parse để giữ compatibility.
- Thay việc dựa vào provider-authored offsets/identity bằng exact quote grounding và ownership kiểm tra với registry; rejection trả diagnostics `field` và `reason`, không đưa source text/provider payload vào diagnostic.
- Revision fan-out dùng `decomposeRevision`/atomic edit hiện có. Candidate suy ra không thừa hưởng `knowledgeReferences` thuộc candidate nguồn; provenance được tạo lại theo candidate đích.
- Chuyển `WritingDecisionEvidence` và `WritingDecisionRevision` sang `types.ts`, loại dependency ngược Registry → Contract; Contract chỉ còn type dependency theo chiều Registry.
- Giữ một verification call hiện có; test end-to-end xác nhận tổng hai logical AI calls không tăng.

**Đánh giá độ phức tạp:** provider-facing response đơn giản hơn và duplicate identity/offset/provenance decision được chuyển về một normalization boundary hiện hữu. Tuy nhiên contract giữ parser legacy, grounding, diagnostics và inference cùng nhau trong giai đoạn tương thích; file contract tăng đáng kể về LOC. Đây là phần migration/parity code còn cần đánh giá ở `UWI-07C-05`, không được xem là đã loại bỏ toàn bộ complexity của legacy path.

#### 10.3 File thay đổi trong UWI-07C-01

| File | Nội dung |
|---|---|
| `lib/writing/types.ts` | Thêm shared evidence/revision types để gỡ import cycle. |
| `lib/writing/pipeline/candidate-registry.ts` | Dùng shared types, không import ngược contract. |
| `lib/writing/contracts/verification-contract.ts` | Parse contract compact/legacy, suy ra metadata an toàn, exact-ground decisions, fan-out revision đã chứng minh và field-level rejection diagnostics. |
| `lib/writing/pipeline/verification-stage.ts` | Prompt provider dùng `decisions` compact; vẫn giữ một verification call và gửi candidate context cần thiết, không đòi sentence identity. |
| `lib/writing/assess.ts` | Đưa envelope qua normalization, ghi contract rejection diagnostics trong audit log development, giữ native/legacy reconciliation. |
| `tests/writing-candidate-registry.test.ts` | Regression cho quote-only identity, hypothesis ambiguity, semantic rejection, multi-candidate revision và provenance. |
| `tests/writing-feedback-assessment.test.ts` | End-to-end mock với compact response, legacy envelope compatibility, feedback projection và số logical calls không đổi. |

#### 10.4 LOC trước/sau

LOC trước lấy từ snapshot audit mục 3, sau là số dòng hiện tại; chỉ so sánh các file production đã sửa, không gồm tests và không tính phần UWI-07B vào biến động sau audit.

| File | Trước | Sau | Thay đổi |
|---|---:|---:|---:|
| `lib/writing/types.ts` | 155 | 164 | +9 |
| `lib/writing/pipeline/candidate-registry.ts` | 254 | 258 | +4 |
| `lib/writing/contracts/verification-contract.ts` | 380 | 853 | +473 |
| `lib/writing/pipeline/verification-stage.ts` | 264 | 266 | +2 |
| `lib/writing/assess.ts` | 484 | 491 | +7 |
| **Tổng** | **1,537** | **2,032** | **+495** |

LOC tăng chủ yếu ở contract do parser compact/legacy, exact grounding, inference và diagnostics được đặt tại cùng boundary; vậy nên mục tiêu đơn giản hóa provider contract đã đạt nhưng giảm tổng LOC chưa đạt. Không báo cáo số LOC trước/sau của test vì audit baseline không đếm test file.

#### 10.5 Kiểm thử thực tế

- `npm run typecheck` — **PASS**, `tsc --noEmit` exit code 0.
- `npm run test:writing` — **PASS**, 254 tests passed, 0 failed.
- `git diff --check` — **PASS**, không phát hiện whitespace errors trước cập nhật báo cáo; chạy lại sau chỉnh sửa báo cáo để xác nhận cuối.
- Regression tests là **mock/unit/integration tests**, không gọi live AI provider. Chúng tái hiện compact/legacy response shape và logic normalization; không thể khẳng định là byte-for-byte response từ provider thật vì runtime hiện không lưu raw provider output.

#### 10.6 Live test và vấn đề còn tồn tại

- Dev app tại `http://localhost:3002` đã truy cập được, nhưng `/skills/writing` trả trạng thái yêu cầu đăng nhập và các `/api/me`, `/api/skills/writing` trả `401 Unauthorized`. Vì không có authenticated student session/API credentials, không gửi bài hoặc gọi live AI; **live AI test chưa thực hiện/không PASS**.
- Lệnh khởi động dev server riêng kết thúc với `EADDRINUSE` trên port `3002`; trang đã thử là server đang lắng nghe sẵn. Public homepage render được nhưng có một số `404` resource; đây không phải bằng chứng pipeline Writing hoạt động.
- Chưa có raw provider-response fixture/log nên regression chỉ tái hiện response contract tương ứng, chưa chứng minh đúng một response production cụ thể.
- Chưa xóa legacy compatibility path và chưa chứng minh full native/legacy migration parity. Contract LOC tăng 473 theo snapshot audit; cần xem xét tách/loại bỏ legacy parsing chỉ sau khi usage evidence và parity tests cho phép.
- Không thay đổi database schema, embeddings/Hybrid RAG, free-tier policy hoặc student-facing verification status; không thêm LLM call.

**Trạng thái:** `UWI-07C-01` triển khai xong với mock verification đạt; live provider, legacy removal và các Change ID `UWI-07C-02`–`07C-05` vẫn ngoài phạm vi/chưa hoàn tất.

---

<a id="source-wia-02-separation-of-concerns-md"></a>

## WIA-02 — Separation of Concerns

**Tài liệu nguồn:** `WIA-02-SEPARATION-OF-CONCERNS.md`


### 1. Executive Summary

WIA-02 đã tách orchestration lớn khỏi `lib/writing/assess.ts` thành các pipeline stage có input/output rõ ràng. Refactor là structural-only: không thay đổi prompt, RAG behavior, provider routing, verification policy, recovery policy, database schema hoặc public `assessWriting()` API.

Kết quả:

- `assess.ts`: 624 → 393 dòng.
- `verify-feedback.ts`: giữ 1171 dòng; WIA-02 chỉ kiểm tra phân tách theo trách nhiệm; không tạo thêm module verification con vì chưa cần behavior-preserving boundary mới.
- Tạo 6 module pipeline:
  - `pipeline/assessment-context.ts`
  - `pipeline/detection-stage.ts`
  - `pipeline/candidate-lifecycle.ts`
  - `pipeline/verification-stage.ts`
  - `pipeline/recovery-stage.ts`
  - `pipeline/final-feedback-builder.ts`
- Baseline: TypeScript PASS; Writing tests 140/140 PASS; `git diff --check` PASS.
- Sau refactor: TypeScript PASS; Writing tests 143/143 PASS; `git diff --check` PASS.
- Không chạy live AI request, không ghi MongoDB, không chạy benchmark.

Acceptance status: **PASS — WIA-02 Technical Acceptance**.

### 2. Baseline Test Results

Trước thay đổi:

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 140/140 PASS.
- `git diff --check`: PASS.
- Worktree đã có thay đổi WIA-01 trên `assess.ts`, `detection-contract.ts`, `verify-feedback.ts`, `provider.ts` và assessment test. WIA-02 giữ nguyên thay đổi hiện có và không hoàn tác chúng.

Sau thay đổi:

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 143/143 PASS.
- `git diff --check`: PASS.

### 3. AS-IS Architecture

AS-IS trước WIA-02 có `assess.ts` điều phối preprocessing, pre-detection RAG, detection, normalize/validate/consolidate, targeted RAG, verification, recovery, final construction và completion logging trong một function.

Luồng thực tế:

```mermaid
sequenceDiagram
  participant API as Submission API
  participant A as assess.ts
  participant P as Preprocess
  participant R as Knowledge RAG
  participant D as Detection
  participant C as Candidate Lifecycle
  participant TR as Targeted RAG
  participant V as Verification
  participant REC as Recovery
  participant F as Final Feedback

  API->>A: assessWriting(text,prompt,revisionId)
  A->>P: segment/chunk
  A->>R: pre-detection context
  R-->>A: knowledgeRules
  A->>D: generateJSON detection
  D-->>A: raw findings/coverage
  A->>C: normalize/validate/consolidate
  C->>TR: retrieve per consolidated candidate
  TR-->>C: references
  C-->>A: candidates
  A->>V: batched verification
  V-->>A: verdict/revision/rejection/recovery findings
  A->>REC: normalize/validate/overlap/scope
  REC-->>A: recovered candidates
  A->>F: final ordering/status/limits
  F-->>API: public feedback array
```

### 4. TO-BE Architecture

WIA-02 thêm stage boundaries nhưng không thay đổi thứ tự thực thi.

```mermaid
flowchart TD
  API[Submission API]
  ORCH[Assessment Orchestrator]
  CTX[Assessment Context]
  DET[Detection Stage]
  LIFE[Candidate Lifecycle]
  VER[Verification Stage]
  PROC[Verification Processing]
  REC[Recovery Stage]
  FINAL[Final Feedback Builder]
  KB[(Knowledge Base)]
  AI[AI Gateway]
  DB[(MongoDB)]

  API --> ORCH
  ORCH --> CTX
  CTX --> DET
  DET --> KB
  DET --> AI
  DET --> LIFE
  LIFE --> KB
  LIFE --> VER
  VER --> AI
  VER --> PROC
  PROC --> REC
  REC --> FINAL
  FINAL --> DB
```

### 5. Assessment Sequence

```mermaid
sequenceDiagram
  participant ORCH as assess.ts
  participant CTX as AssessmentContext
  participant DET as DetectionStage
  participant LIFE as CandidateLifecycle
  participant VER as VerificationStage
  participant REC as RecoveryStage
  participant FINAL as FinalBuilder

  ORCH->>CTX: create immutable document context
  ORCH->>DET: run detection
  DET-->>ORCH: detection + knowledge rules
  ORCH->>LIFE: normalize/validate/consolidate/retrieve
  LIFE-->>ORCH: candidates + traces
  ORCH->>VER: batched verification/recovery payload
  VER-->>ORCH: result/provider/usage/additional findings
  ORCH->>REC: process additional findings
  REC-->>ORCH: accepted/rejected recovered candidates
  ORCH->>FINAL: build public feedback
  FINAL-->>ORCH: feedback array
```

### 6. Module Responsibilities

| Module | Responsibility |
|---|---|
| [assessment-context.ts](../lib/writing/pipeline/assessment-context.ts) | Tạo document context, sentence/chunk data, prompt-with-criteria và feedback limit. Original document không bị chỉnh sửa. |
| [detection-stage.ts](../lib/writing/pipeline/detection-stage.ts) | Pre-detection retrieval, prepare detection payload/instructions, call AI Gateway, parse Detection response. |
| [candidate-lifecycle.ts](../lib/writing/pipeline/candidate-lifecycle.ts) | Normalize, validate, consolidate, targeted retrieve và duy trì WIA-01 trace; không quyết định verification. |
| [verification-stage.ts](../lib/writing/pipeline/verification-stage.ts) | Build verification payload, cross-model env, call AI Gateway, parse result và gọi existing `applyVerificationResponse`. |
| [recovery-stage.ts](../lib/writing/pipeline/recovery-stage.ts) | Normalize/validate secondary findings, exact anchor/scope/overlap checks và recovery diagnostics. |
| [final-feedback-builder.ts](../lib/writing/pipeline/final-feedback-builder.ts) | Preserve final ordering, feedback limits, verification status, terminal logs và completed summary. |

`assess.ts` chỉ điều phối các stage và xử lý provider unavailable logging/candidate pre-verification scope.

`verify-feedback.ts` không được di chuyển hoặc tách thêm trong WIA-02. Evidence/revision/reference/verdict hiện vẫn là nhóm trách nhiệm độc lập nội bộ rõ ràng qua các function exported/internally separated; việc tiếp tục tách file sẽ tạo rủi ro behavior-preservation không cần thiết cho scope này.

### 7. Stage Input/Output Contracts

#### Assessment Context

Input:

- original text
- prompt snapshot
- revisionId
- optional word-limit feedback

Output:

- originalText
- prompt/promptWithCriteria
- sentences/chunks
- request/revision IDs
- feedback limit

#### Detection Stage

Input: `AssessmentContext`.

Output:

- detection envelope
- provider/model/usage
- knowledge rules
- payload/instruction/duration sizes

#### Candidate Lifecycle

Input: context và Detection result.

Output:

- valid candidates
- consolidated candidates
- targeted candidates
- retrieval diagnostics
- trace map
- normalization/validation counts and rejection reasons

#### Verification Stage

Input: context, candidates, detection provider, knowledge rules, recovery gate.

Output:

- existing `VerificationResult`
- provider/model/usage
- cross-model flag
- compact/payload/duration metadata
- secondary findings

#### Recovery Stage

Input: context, secondary findings, primary candidates, final verification feedback.

Output:

- recovered feedback
- accepted/rejected counts

#### Final Feedback Builder

Input: context, consolidated/final/recovered candidates, traces, retrieval and verification summaries.

Output:

- public `WritingFeedback[]`
- completed/terminal/final logs

### 8. Candidate Lifecycle

Lifecycle hiện thực hiện:

```text
Detected
  -> Normalized
  -> Validated
  -> Consolidated
  -> Targeted Retrieved
  -> Verified / Revised / Rejected / Uncertain
  -> Recovered / Reconciled
  -> Finalized
```

Candidate identity:

- WIA-02 giữ feedback ID do Normalization/Validation tạo.
- Candidate revision không tạo ID mới.
- Recovered feedback giữ normalized/validated anchor và `unverified` status.
- Recovery không tự trở thành `verified`.
- Terminal disposition ghi qua WIA-01 `Feedback Terminal` logs.
- Public `WritingFeedback` schema không đổi.

### 9. File Change Inventory

#### Change IDs

| Change ID | File | Responsibility before | Responsibility after | Behavior impact |
|---|---|---|---|---|
| WIA02-01 | `pipeline/assessment-context.ts` | State/derived context inside `assess.ts` | Typed immutable assessment context | None |
| WIA02-02 | `pipeline/detection-stage.ts` | Pre-RAG and detection inside `assess.ts` | Detection-only stage | None |
| WIA02-03 | `pipeline/candidate-lifecycle.ts` | Normalize/validate/consolidate/retrieve inside `assess.ts` | Candidate lifecycle stage | None |
| WIA02-04 | `pipeline/verification-stage.ts` | Verification payload/call/reprocessing inside `assess.ts` | Verification stage | None |
| WIA02-05 | `pipeline/recovery-stage.ts` | Secondary processing inside `assess.ts` | Recovery-only stage | None |
| WIA02-06 | `pipeline/final-feedback-builder.ts` | Final feedback assembly inside `assess.ts` | Final builder | None |
| WIA02-07 | `assess.ts` | God orchestration function | Thin stage orchestrator | None |
| WIA02-08 | `tests/writing-feedback-assessment.test.ts` | Existing behavior tests | Added 3 WIA-02 stage tests | Test coverage only |

### 10. Behavior Preservation

Không thay đổi:

- public `assessWriting()` signature
- Detection instructions hoặc response schema
- Verification instructions hoặc response schema
- logical LLM call count
- provider routing/fallback/retry
- pre-detection RAG behavior
- targeted RAG behavior
- candidate normalization/validation/consolidation
- correction scope or anchor expansion policy
- recovery overlap policy
- feedback ordering/limit
- public MongoDB feedback schema
- feature gates
- embedding model/vector index

Behavior-preservation evidence:

- toàn bộ existing assessment tests pass
- existing provider routing tests pass
- existing RAG tests pass
- existing LC-01/LC-02/LC-03 tests pass
- existing KF05/KF06 tests pass

### 11. Diagnostics Preservation

WIA-01 diagnostics được giữ trên các stage tương ứng:

- `Detection Started/Payload/Response`
- `Pre-detection Knowledge`
- `Feedback Detection/Normalization/Validation/Consolidation`
- `Retrieval/Feedback Retrieval`
- `Verification Payload/Actual Payload`
- `Feedback Verification/Verification/Verification Unavailable`
- `Recovery Candidate/Coverage Recovery`
- `Feedback Final/Feedback Terminal`
- `Completed`

Không lưu raw student content trong diagnostics mới. Existing `WRITING_AI_DEBUG_CONTENT=false` behavior remains unchanged.

### 12. Regression Test Results

Added tests:

1. Assessment context preserves original text and original offsets.
2. Recovery preserves normalized anchor metadata and rejects overlapping findings.
3. Final builder preserves deterministic ordering and feedback identity.

Tất cả suite:

- 143/143 PASS.
- Baseline 140/140; tăng 3 tests.
- TypeScript PASS.
- `git diff --check` PASS.

No live provider test was run.

### 13. Known Issues

- `assess.ts` còn khoảng 393 dòng vì vẫn xử lý pre-verification scope, provider unavailable logging, verification result mapping và completed orchestration. Đây không còn là God Module logic nhưng còn có thể được rút gọn thêm ở WIA-03.
- `verify-feedback.ts` vẫn 1171 dòng. WIA-02 intentionally chưa tách verification responsibilities sang nhiều module để tránh behavioral drift.
- Candidate lifecycle trace remains in memory only; no persisted trace.
- Recovered candidates remain `unverified`.
- False positive `I have eaten breakfast` policy không thay đổi.
- Contextual tense and coordinated corrections policy không thay đổi.

### 14. Deferred Changes

Không triển khai:

- WIA-03
- WIA-04
- WIA-05
- WIA-06
- Atomic Edit Engine
- Final Consistency Engine
- new LLM call
- provider schema change
- database schema change
- frontend change
- knowledge base change
- feature gate change

### 15. Rollback Instructions

Rollback structural refactor:

1. Giữ nguyên worktree WIA-01 thay đổi bằng diff riêng.
2. Revert chỉ các file WIA-02 mới:
   - `lib/writing/pipeline/assessment-context.ts`
   - `lib/writing/pipeline/detection-stage.ts`
   - `lib/writing/pipeline/candidate-lifecycle.ts`
   - `lib/writing/pipeline/verification-stage.ts`
   - `lib/writing/pipeline/recovery-stage.ts`
   - `lib/writing/pipeline/final-feedback-builder.ts`
3. Restore `lib/writing/assess.ts` và 3 test additions từ diff WIA-02 nếu cần.
4. Không rollback WIA-01 provider/diagnostic changes.
5. Re-run TypeScript, Writing tests và diff check.

### 16. Circular Dependency and Public API Check

No circular dependency introduced:

- pipeline modules depend on existing Writing contracts/modules.
- `verify-feedback.ts` does not depend on pipeline modules.
- pipeline modules do not import `assess.ts`.
- public `assessWriting()` remains exported from `assess.ts`.
- public exports in `verify-feedback.ts` remain unchanged.

### 17. Final Acceptance Decision

**PASS — WIA-02 Technical Acceptance**

Structural refactor has completed with existing behavior preserved in mocked/unit regression tests and no AI contract/provider/RAG/schema changes.

Not claimed: linguistic live-AI acceptance. Live testing remains for the user.

---

<a id="source-wia-04-ai-contract-v2-md"></a>

## WIA-04 Implementation Report

**Tài liệu nguồn:** `WIA-04-AI-CONTRACT-V2.md`


### Acceptance Status

**PASS — WIA-04 Technical Acceptance**

WIA-04 đã hoàn thành ở mức mocked/contracts technical acceptance. Không triển khai live AI, không ghi MongoDB, không claim linguistic live acceptance.

### 1. Executive Summary

WIA-04 bổ sung contract và payload helpers mà không thay đổi pipeline call count, provider routing, RAG algorithm, MongoDB schema, public API hoặc WIA-03 Atomic Correction Engine.

Các thay đổi chính:

- Detection Contract V2 có parser cho record tiếng Anh/tiếng Pháp và giữ valid records độc lập.
- Verification Contract V2 có discriminated verdict types cho confirmed/revised/rejected/uncertain.
- Verification instruction nhận source language rõ ràng từ Assessment Context.
- Shared Reference Dictionary được thêm vào verification payload, deterministic `r1`, `r2`, ... theo `entryId + version`.
- Compact payload có `referenceIds`; candidate identity/reference association được giữ.
- Existing `AI_INVALID_JSON` và `AI_OUTPUT_TRUNCATED` được phân biệt qua provider diagnostics và final terminal error code.
- WIA-01 diagnostics được giữ và verification payload metrics được bổ sung.
- Existing retry/fallback/free-tier policy được giữ.

### 2. Baseline Test Results

Baseline trước WIA-04:

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 148/148 PASS.
- `git diff --check`: PASS.
- WIA-03 technical acceptance đã PASS.
- Worktree có WIA-01–WIA-03 changes; WIA-04 không revert các thay đổi đó.

Sau WIA-04:

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 158/158 PASS.
- `git diff --check`: PASS.
- New tests: 10.
- Existing tests: 148; total: 158.

### 3. Existing AI Contract Analysis

AS-IS trước WIA-04:

- Detection đã có exact quote and occurrence normalization.
- Verification response dùng một envelope với `verifications`, mỗi record dùng `correction.verdict`.
- `correction` có `analysis`, `evidenceQuote`, `reasonVi`, `reasonCode`, `revision`, và per-candidate `references`.
- Verification processing đã có grounded evidence, repeated quote guards và WIA-03 atomic revision/decomposition.
- Payload lặp rule details trong từng candidate/reference.
- Provider đã có WIA-01 finishReason/responseChars/parseOffset, nhưng invalid/truncated terminal behavior chỉ được normalize ở một số tầng.

### 4. AS-IS và TO-BE

```mermaid
sequenceDiagram
  participant O as Assessment Orchestrator
  participant D as Detection Stage
  participant C as Candidate Lifecycle
  participant V as Verification Stage
  participant R as Reference Dictionary
  participant P as AI Provider
  participant A as Atomic Engine
  participant F as Final Builder

  O->>D: context + language
  D->>P: one detection call
  P-->>D: detection envelope
  D-->>C: raw findings
  C-->>V: candidates + references
  V->>R: build entryId/version dictionary
  R-->>V: deterministic IDs
  V->>P: one batched verification call
  P-->>V: V2 verdict records
  V->>A: apply existing revision/decomposition
  A-->>F: atomic final candidates
  F-->>O: feedback
```

TO-BE WIA-04 vẫn có tối đa hai logical LLM calls:

1. Detection.
2. Batched Verification/Secondary Detection.

### 5. Detection Contract V2

Contract được biểu diễn qua `parseDetectionLanguageErrorV2`:

- `kind`
- `sentenceId`
- `quote`
- `replacement`
- `category`
- `severity`
- `explanationVi`
- optional `occurrence`, `contextBefore`, `contextAfter`, `errorCode`

Đảm bảo:

- Quote/replacement không bị tự động trim.
- Invalid sentenceId không làm mất valid record khác.
- Detection instructions phân biệt language_error/style_suggestion/prompt_requirement.
- Clean English/French không bị ép tạo language_error.

### 6. Verification Contract V2

Discriminated contract:

- `confirmed`: không có revision; yêu cầu evidence/analysis hợp lệ.
- `revised`: yêu cầu revision object hợp lệ.
- `rejected`: yêu cầu reasonCode và grounded evidence.
- `uncertain`: không tự verified.

Existing internal parser được giữ backward-compatible. WIA-04 thêm application-side `parseVerificationRecordV2` để validate record identity và verdict shape; existing `applyVerificationResponse` tiếp tục là consumer behavior authority.

Contradictory confirmed/revision hoặc failed analysis không được verify.

### 7. Atomic Correction Integration

WIA-04 không thay đổi WIA-03 engine.

Reuse:

- `simulateAtomicEdits`
- `decomposeRevision`
- `guardFinalCorrections`
- Existing `revalidateRevision`

WIA-04 chỉ chuẩn hóa AI instructions để AI ưu tiên revision trên candidate quote thay vì full-sentence replacement.

### 8. English/French Language Propagation

Source of truth vẫn là `AssessmentContext.prompt.language`.

Đã thêm `buildVerificationContractInstructions(language)` để truyền:

- `en`: English rule set.
- `fr`: French conjugation/agreement/accent/apostrophe rules.

Tiếng Pháp không phụ thuộc Knowledge Base rule. Payload vẫn chứa `language` ở detection và verification.

### 9. Shared Reference Dictionary

Module mới:

[reference-dictionary.ts](../lib/writing/contracts/reference-dictionary.ts)

Identity:

- `entryId + version`.
- Request-local deterministic IDs `r1`, `r2`, ...
- Candidate-specific `referenceIds`.
- Hallucinated IDs rejected.
- Different versions remain distinct.
- Empty dictionary supported.

Public feedback reference schema giữ nguyên `{ entryId, version }`.

Trong verification compact payload:

- Rule content exists once in `referenceDictionary`.
- Candidate only carries `referenceIds`.
- Existing reference applicability validation and public attachment remain unchanged.

### 10. Payload Optimization

Đo bằng deterministic fixture thực tế:

Fixture:

- Text: `My sister usually wake up early and go to school by bus.`
- 2 candidates: `wake`, `go`.
- 1 shared reference used twice.
- Không live AI request.

| Metric | Before | After | Difference |
|---|---:|---:|---:|
| Detection payload chars | 517 | 517 | 0 |
| Detection instruction chars | 6,219 | 6,219 | 0 |
| Verification payload chars | 1,558 | 1,428 | -130 (-8.3%) |
| Duplicate references | 2 associations | 1 duplicate association | -1 |
| Unique references | 1 | 1 | 0 |
| Candidate count | 2 | 2 | 0 |
| Logical LLM calls | 2 | 2 | 0 |

Phương pháp:

- Before: serialized `verificationCandidateData(...)`.
- After: serialized compact payload with `referenceDictionary` and `referenceIds`.
- No live provider latency/token data included.

Instruction length không được thay đổi; chỉ payload payload candidates/reference association được compact.

### 11. Evidence and Verdict Consistency

Existing behavior-preserving rules:

- confirmed + pass analysis + grounded evidence: verified.
- confirmed + conflicting revision: uncertain.
- confirmed + failed analysis: not verified.
- revised + valid evidence/revision: existing revision validation.
- revised + invalid/overlap: rejected by existing guard policy.
- rejected + grounded evidence: remove candidate.
- rejected + missing evidence: retain safe/unverified.
- unknown verdict: safe fallback.
- mismatch feedbackId/sentenceId: ignore.
- hallucinated reference: don't attach.

No Final Consistency Engine or cross-candidate linguistic resolution was implemented.

### 12. JSON Reliability

Provider behavior đã phân biệt:

- `AI_INVALID_JSON`: malformed JSON parse.
- `AI_OUTPUT_TRUNCATED`: provider finish reason `length`/`MAX_TOKENS`.
- `AI_CONTENT_BLOCKED`: safety/content filter.
- `AI_INVALID_RESPONSE`: empty/invalid response shape.
- `AI_HTTP_429`, `AI_HTTP_503`, `AI_DEADLINE_EXCEEDED`, `AI_ALL_PROVIDERS_FAILED`: existing gateway taxonomy.

WIA-04 giữ JSON mode/provider-native settings hiện tại. Không thêm JSON repair, regex closing, eval hoặc repair LLM call.

Mocked test xác nhận Groq malformed JSON vs finishReason length produce distinct terminal outcomes.

### 13. Provider Compatibility

- Groq JSON mode unchanged.
- Gemini JSON responseMimeType unchanged.
- Cross-model routing unchanged.
- Retry/fallback policy unchanged.
- Free-tier policy unchanged.
- Terminal provider error code được preserve khi no successful provider remains, giúp `AI_INVALID_JSON` và `AI_OUTPUT_TRUNCATED` không bị lost thành generic all-providers-only.

No provider maxOutputTokens, timeout or retry count changed.

### 14. File Change Inventory

| Change ID | File | Previous behavior | New behavior | Reason | Test coverage |
|---|---|---|---|---|---|
| WIA04-01 | `contracts/verification-contract.ts` | No typed Verification V2 parser | Discriminated verdict parser and language instructions | Consistent contract | 4 WIA04 tests |
| WIA04-02 | `detection-contract.ts` | General unknown record normalization | Exported V2 language_error parser | Isolate valid records | Detection contract test |
| WIA04-03 | `contracts/reference-dictionary.ts` | Repeated full reference objects | Request-local entryId/version dictionary | Payload and dedup | 3 dictionary tests |
| WIA04-04 | `pipeline/verification-stage.ts` | Full repeated references in payload | Reference dictionary and reference IDs, before/after metrics | Payload optimization | Suite and deterministic measurement |
| WIA04-05 | `verify-feedback.ts` | Generic verification instructions | Source-language instruction added | English/French propagation | Instruction test |
| WIA04-06 | `ai/provider.ts` | Terminal provider errors collapsed in one fallback layer | Preserve terminal invalid JSON/truncated code | JSON reliability | Provider test |
| WIA04-07 | `pipeline/final-feedback-builder.ts` | WIA-03 architecture label | WIA-04 architecture label | Diagnostics continuity | Existing logs tests |
| WIA04-08 | `tests/writing-feedback-assessment.test.ts` | 148 baseline tests | Added contract/language/dictionary/recovery tests | Regression | Full suite |
| WIA04-09 | `tests/writing-provider-routing.test.ts` | Routing tests only | Added malformed/truncated distinction | Provider diagnostics | Full suite |

New files:

- [detection? no]
- [reference-dictionary.ts](../lib/writing/contracts/reference-dictionary.ts)
- [verification-contract.ts](../lib/writing/contracts/verification-contract.ts)

No file was deleted.

### 15. Payload Diagnostics

Development-only existing verification payload logs now include:

- `verificationPayloadCharsBefore`
- `verificationPayloadCharsAfter`
- `referenceDictionaryCount`
- `candidateReferenceCount`
- `duplicateReferenceCount`
- `payloadReductionPercent`

No raw student text or raw provider response is logged by default.

### 16. Backward Compatibility

Preserved:

- Public `assessWriting()`.
- Public `WritingFeedback`.
- MongoDB schema.
- Detection/verification response shape.
- Existing `references` attachment.
- Existing `readVerificationResponse`.
- Existing atomic correction engine.
- Existing recovery behavior.
- Existing provider routing and WIA-01 diagnostics.

### 17. Regression Results

| Check | Result |
|---|---|
| TypeScript | PASS |
| Writing suite baseline | 148/148 PASS |
| Writing suite after WIA-04 | 158/158 PASS |
| New WIA-04 tests | 10 PASS |
| Provider malformed/truncated test | PASS |
| Git diff check | PASS |
| Live AI | NOT RUN |
| MongoDB write | NOT RUN |

### 18. Known Issues

- Shared Reference Dictionary is fully built and compact payload uses `referenceIds`; non-compact payload remains backward-compatible and may retain existing repeated candidate reference fields.
- Provider terminal code preservation is limited to final provider outcome; retry/fallback behavior remains unchanged.
- Mocked tests do not prove provider real-life JSON reliability.
- Language propagation is implemented in instructions/payload; actual provider correctness remains live-testing scope.

### 19. Deferred Changes

Deferred:

- WIA-05 Candidate Recovery Engine.
- WIA-06 Final Consistency Engine.
- WIA-07 Live Benchmark.
- Additional provider JSON schema.
- Output budget increase.
- MongoDB or public schema changes.
- Frontend changes.

### 20. Rollback Instructions

Rollback WIA-04 only:

1. Remove `lib/writing/contracts/`.
2. Restore `verification-stage.ts` to WIA-03 payload behavior.
3. Restore `buildVerificationInstructions(language)` call/signature to WIA-03.
4. Restore provider terminal error handling to WIA-03 behavior.
5. Remove WIA-04 test additions.
6. Re-run TypeScript, Writing suite and `git diff --check`.

Do not rollback WIA-01, WIA-02 or WIA-03 changes.

### 21. Final Acceptance Decision

**PASS — WIA-04 Technical Acceptance**

All local technical acceptance criteria met. This is not a live linguistic acceptance or live provider compatibility claim.

---

## WIA-04 Post-Implementation Integration Audit

### Audit scope

Audit thực tế không dừng ở exported parser. Kết quả dựa trên call path [assess.ts](../lib/writing/assess.ts), [detection-stage.ts](../lib/writing/pipeline/detection-stage.ts), [verification-stage.ts](../lib/writing/pipeline/verification-stage.ts), và response processing [applyVerificationResponse](../lib/writing/verify-feedback.ts).

Không chạy live AI, không ghi MongoDB, không sửa WIA-05.

### WIA04-AUDIT-01 — Detection Parser Integration

**Status: PASS**

Call path production:

`assessWriting`
→ `runDetectionStage`
→ `generateJSON(..., readDetectionResponse(..., limit, validSentenceIds))`
→ `readDetectionResponse`
→ `parseDetectionLanguageErrorV2`
→ existing `normalizeFeedback`
→ existing `validateNormalizedFeedback`

Xác nhận:

- Parser được invoke cho mỗi `language_error` record trong real Detection stage.
- Malformed/missing sentenceId language_error được lọc khỏi envelope trước normalize.
- `style_suggestion` và `prompt_requirement` không đi qua language-error parser.
- Optional occurrence/context and exact anchor vẫn thuộc existing normalizer/validator.
- Deletion vẫn hợp lệ vì V2 chỉ yêu cầu replacement là string, cho phép chuỗi rỗng.
- Enum aliases và exact taxonomy continue through existing normalization.

Thay đổi defect:

- Tích hợp parser vào `readDetectionResponse`.
- Truyền valid sentence ID set từ Detection stage.

Regression: test production assessment lọc một record sentenceId sai và giữ một valid candidate.

### WIA04-AUDIT-02 — Verification Parser Integration

**Status: PASS**

Call path production:

`runVerificationStage`
→ `generateJSON`
→ `readVerificationResponse`
→ `parseVerificationRecordV2` cho từng record với valid feedback IDs
→ `normalizeVerificationReferenceIds`
→ existing `applyVerificationResponse`
→ existing grounded evidence/repeated anchor/revision/scope processing
→ WIA-03 atomic engine và final guard

V2 không thay thế authority của existing verification processor. Nó chỉ lọc record identity/verdict shape trước khi existing evidence và scope logic chạy.

Xác nhận:

- Unknown feedbackId bị loại.
- Unknown/missing verdict bị loại.
- Existing sameSentence, evidenceQuote, repeated anchor, revision, rejection evidence và reference validation vẫn chạy trong `applyVerificationResponse`.
- Mismatched sentenceId remains existing safe fallback.
- Contradictory confirmed/revision remains existing conflict handling.

Added production test verifies unknown feedbackId and `referenceId` resolution without bypassing existing verification.

### WIA04-AUDIT-03 — Reference Dictionary

**Status: PASS**

Request-local dictionary được tạo trong `runVerificationStage` qua `buildReferenceDictionary`.

Identity:

- Key = `entryId + version`.
- Deterministic IDs `r1`, `r2`, ... theo insertion order.
- Candidate only receives `referenceIds` and identity-only `references` entries.
- Response `referenceId` được resolved back to entryId/version before existing applicability validation.
- EntryId/version entry in legacy response vẫn được accepted only if present in dictionary.
- Unknown ID/unknown entry is removed.
- No cross-candidate assignment is inferred; only IDs in candidate's own list are resolved.

Compact and non-compact payload both include:

- `referenceDictionary`
- candidate `referenceIds`
- candidate identity-only `references`

Existing public reference remains `{ entryId, version }`.

Actual deterministic gateway payload measurements:

| Candidate count | Before chars | After chars | Difference | Unique refs | Duplicate refs | Compact |
|---:|---:|---:|---:|---:|---:|---|
| 2 | 1,660 | 1,729 | +69 (+4.2%) | 2 | 1 | false |
| 10 | 7,763 | 6,080 | -1,683 (-21.7%) | 2 | 13 | false |
| 20 | 15,396 | 11,522 | -3,874 (-25.2%) | 2 | 28 | true |

Measured at actual `verificationCandidateData` shape plus reference dictionary and candidate reference identities. The 2-candidate case can grow due to duplicate entry identity fields and dictionary metadata. This is measured, not benchmarked live.

Secondary context: when recovery is enabled, payload adds `sentenceRanges` and `knowledgeRules` on top of the same request-local providerData. This is included in implementation logging via `payloadChars`.

### WIA04-AUDIT-04 — Contract Complexity

**Status: PARTIAL PASS**

Measured deterministic values:

| Metric | Size |
|---|---:|
| Detection instruction chars | 6,219 |
| Detection payload chars | representative 517 in prior WIA-04 fixture |
| Verification instruction chars | 6,950 |
| Representative verification response chars | 556 |

Remaining redundant fields:

- `verificationCandidateData` still returns `sentence`, `originalSentence`, `correctedSentence`, quote, anchor, replacement and full candidate metadata.
- Compact mode removes sentence/original/corrected duplication but not all candidate metadata.
- Verification response remains rich: verdict, evidence, analysis, reason, revision and references.
- `additionalFeedback` remains in the same verification logical call with existing recovery contract.

No field required for evidence or correction scope was removed. No live token or JSON reliability claim is made from these measurements.

### WIA04-AUDIT-05 — Provider Error Compatibility

**Status: PASS**

Production consumers:

- [provider.ts](../lib/ai/provider.ts) owns JSON parsing and finishReason normalization.
- Existing provider fallback loop still owns provider attempts/retries.
- `assess.ts` catches verification provider errors and keeps safe unverified/unsafe candidates.
- Writing module logs terminal outcome but does not branch `AI_INVALID_JSON` into linguistic rejection.

Terminal code preservation:

- `AI_INVALID_JSON` remains parse failure.
- `AI_OUTPUT_TRUNCATED` remains finishReason `length`/`MAX_TOKENS`.
- `AI_ALL_PROVIDERS_FAILED` remains fallback only when no specific terminal code is available.
- Retryable HTTP/rate-limit behavior unchanged.
- No provider module outside Writing was found consuming these specific codes.

Mocked test added for malformed JSON versus truncated output.

### Files modified during post-audit

| File | Change |
|---|---|
| [detection-contract.ts](../lib/writing/detection-contract.ts) | Integrated V2 detection parser in `readDetectionResponse`. |
| [detection-stage.ts](../lib/writing/pipeline/detection-stage.ts) | Pass valid sentence IDs to parser. |
| [reference-dictionary.ts](../lib/writing/contracts/reference-dictionary.ts) | Added response normalization for `referenceId` and legacy entryId/version. |
| [verification-stage.ts](../lib/writing/pipeline/verification-stage.ts) | Integrated V2 record filtering, normalized reference IDs, reduced candidate rule content. |
| [writing-feedback-assessment.test.ts](../tests/writing-feedback-assessment.test.ts) | Added production parser and reference mapping tests. |

No source in RAG, database, frontend, Knowledge Base, WIA-05 or correction engine changed.

### Audit findings

| Audit ID | Status | Severity | Finding |
|---|---|---|---|
| WIA04-AUDIT-01 | PASS | High | Previous parser isolation defect fixed in real Detection call path. |
| WIA04-AUDIT-02 | PASS | High | Previous parser isolation defect fixed; existing evidence/atomic processor remains authority. |
| WIA04-AUDIT-03 | PASS | High | Dictionary now enters payload and response IDs map to public references. 2-candidate may grow, 10/20 shrink. |
| WIA04-AUDIT-04 | PARTIAL PASS | Medium | Payload contract remains measurable and evidence-rich; compact mode still carries redundant candidate fields. |
| WIA04-AUDIT-05 | PASS | Medium | Provider error distinctions remain separate and terminal state does not alter fallback policy. |

### Regression results

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 161/161 PASS.
- `git diff --check`: PASS.
- `git status --short`: inspected.
- New untracked files: contract/pipeline/correction/docs and existing untracked scripts; no database or live provider execution.

### Remaining limitations

- 2-candidate dictionary payload can be larger by 69 chars.
- Non-compact 10-candidate payload still can carry candidate sentence/simulation fields.
- No live provider schema compatibility test.
- No live token or latency measurement.
- WIA-05 recovery engine remains deferred.

### Final acceptance decision

**PASS — WIA-04 Post-Implementation Integration Audit**

The isolated-parser defect was confirmed and fixed. WIA-04 contract V2 now participates in both production Detection and Verification paths, while existing normalization, grounded evidence, atomic correction and final guard remain the behavior authority.

---

<a id="source-wia-06-final-consistency-engine-md"></a>

## WIA-06 Final Consistency Engine

**Tài liệu nguồn:** `WIA-06-FINAL-CONSISTENCY-ENGINE.md`


### 1. Executive summary

WIA-06 thêm một final consistency stage sau WIA-05 Recovery và trước Final Feedback Builder.

Stage mới:

- Reuse [analyzeFinalCorrections](../lib/writing/correction/consistency-guard.ts) để kiểm tra exact anchor, unchanged replacement, deletion, overlap và combined simulation.
- Revalidate category/errorCode bằng existing taxonomy.
- Bảo vệ recovered feedback khỏi promotion thành verified.
- Loại/neutralize unsafe correction.
- Giữ recovery group atomic trong request-local metadata; không phần nào của group bị expose riêng ở final filter.
- Ghi allowlisted final consistency counts trong `Completed` development log.

Không thêm LLM call, provider, MongoDB schema, frontend, RAG hay database change.

### 2. Architecture findings

Before WIA-06:

1. `consistency-guard.ts` đã kiểm tra anchor, unchanged replacement, overlap và combined simulation, nhưng không có typed diagnostics.
2. Final builder áp dụng guard sau một `.slice(20)`. Group metadata của WIA-05 không còn hiện diện ở final stage.
3. Category/errorCode mismatch chưa được tái validate ở final stage.
4. Unsafe status/replacement consistency chưa được centralized.
5. Recovered candidate status đã `unverified`, nhưng không có final engine chặn accidental verified promotion.
6. Recovery group acceptance was handled before final feedback, but request-local group metadata was dropped.

### 3. Existing consistency mechanisms

- WIA-03: `simulateAtomicEdits`, `decomposeRevision`, `guardFinalCorrections`.
- WIA-05: proposal conflict, group completeness, budget, tombstone overlap và atomic group simulation.
- WIA-03 verification: grounded evidence, correction scope, repeated quote and revision validation.
- WIA-04: source language, V2 contract and reference dictionary.

WIA-06 is a final reconciliation layer, not a replacement for those mechanisms.

### 4. Implementation decisions

- `analyzeFinalCorrections` is the detailed WIA-03 guard authority.
- `guardFinalCorrections` remains backward-compatible; delegates to the detailed analyzer.
- `final-consistency.ts` adds taxonomy/status/recovery group reconciliation.
- Recovery stage now returns request-local maps:
  - `groupByFeedbackId`
  - `membersByGroup`
- Final builder performs final list slicing then final consistency. Recovery group metadata suppresses partial groups.
- No replacement/explanation text is generated by a second provider or an additional LLM call.
- No Vietnamese keyword matching is used as grammatical proof.

### 5. Pipeline update

```mermaid
sequenceDiagram
  participant A as assess.ts
  participant D as Detection
  participant C as Candidate Lifecycle
  participant V as Verification
  participant R as WIA-05 Recovery
  participant FC as WIA-06 Final Consistency
  participant F as Final Feedback Builder

  A->>D: Detection stage
  D-->>C: Candidates
  C-->>V: Targeted retrieval + candidates
  V-->>R: Verifications + additional findings
  R-->>A: Recovered feedback + request-local group metadata
  A->>F: Consolidated, final and recovered feedback
  F->>FC: Reconcile after truncation
  FC-->>F: Safe final feedback + diagnostics
  F-->>A: Public feedback array
```

### 6. Change IDs

| Change ID | File | Purpose |
|---|---|---|
| WIA06-01 | `correction/consistency-guard.ts` | Detailed anchor/edit/overlap diagnostics and backward-compatible guard |
| WIA06-02 | `correction/final-consistency.ts` | Correction consistency stage |
| WIA06-03 | `correction/final-consistency.ts` | Taxonomy/errorCode consistency |
| WIA06-04 | `correction/final-consistency.ts` | Unsafe/explanation/status reconciliation |
| WIA06-05 | `correction/final-consistency.ts` | Clean input and false-positive preservation |
| WIA06-06 | `pipeline/final-feedback-builder.ts` | Global final reconciliation boundary |
| WIA06-07 | `correction/consistency-guard.ts` | Reuse combined atomic simulation |
| WIA06-08 | `pipeline/recovery-stage.ts` | Preserve request-local recovery group metadata |
| WIA06-09 | `pipeline/final-feedback-builder.ts` | Completed diagnostics |
| WIA06-10 | `assess.ts`, `pipeline/final-feedback-builder.ts` | Integrate WIA-06 after recovery |

### 7. File Change Inventory

| File | Change | Behavior impact | Compatibility |
|---|---|---|---|
| [consistency-guard.ts](../lib/writing/correction/consistency-guard.ts) | Added detailed diagnostics and delegated compatibility guard | Stronger request-local diagnostics | Existing guard export unchanged |
| [final-consistency.ts](../lib/writing/correction/final-consistency.ts) | Added final reconciliation | Unsafe/status/taxonomy/group consistency | No public feedback schema change |
| [recovery-stage.ts](../lib/writing/pipeline/recovery-stage.ts) | Added group metadata maps | Atomic group survives until final builder | No public API/db field |
| [final-feedback-builder.ts](../lib/writing/pipeline/final-feedback-builder.ts) | Runs final consistency and adds diagnostics | Partial recovery group suppression | Public feedback unchanged |
| [assess.ts](../lib/writing/assess.ts) | Passes request-local recovery metadata | Orchestration only | Public assess function unchanged |
| [writing-feedback-assessment.test.ts](../tests/writing-feedback-assessment.test.ts) | Added 15 WIA06-T01–T15 tests | Regression coverage | No existing assertions weakened |

### 8. Consistency policies

#### Correction integrity

- Exact UTF-16 source anchor.
- Replacement must differ from quote unless deletion is valid.
- Empty replacement is retained as deletion.
- Replacement length <= 600.
- Overlap becomes unsafe.
- Combined simulation proves edit integrity; it does not prove grammar.

#### Category and errorCode

- Existing `normalizeErrorCode(category, code)` is authoritative.
- Incompatible optional code is removed.
- Valid existing code preserved.
- No edit-distance, character-pattern or category inference added.

#### Explanation and status

- Unsafe feedback receives the existing neutral explanation.
- Recovered feedback is never promoted to verified.
- Unsafe replacement/references are removed.
- Provider failure remains separate from grounded linguistic rejection.

#### Recovery group

- Group metadata stays request-local.
- If not all group members remain in the final list, the whole group is suppressed.
- Group member identities remain unchanged.

### 9. Diagnostics

The existing development `Completed` log now includes bounded allowlisted metrics:

- `verifiedCandidateCount`
- `unverifiedCandidateCount`
- `unsafeCandidateCount`
- `recoveredCandidateCount`
- `suppressedCandidateCount`
- `invalidAnchorCount`
- `invalidReplacementCount`
- `overlapConflictCount`
- `taxonomyMismatchCount`
- `explanationInconsistencyCount`
- `verificationStatusMismatchCount`
- `recoveryGroupIncompleteCount`
- `combinedSimulationFailed`

No raw student text, replacement or explanation is logged by default.

### 10. Regression inventory

Baseline: 165 tests.

New WIA-06 tests: 15.

Total: 180.

Added coverage:

- WIA06-T01 invalid anchor
- WIA06-T02 unchanged/deletion
- WIA06-T03 category/code mismatch
- WIA06-T04 revision/unsafe status consistency
- WIA06-T05 clean English
- WIA06-T06 clean French
- WIA06-T07 temporal context
- WIA06-T08 coordinated atomic edits
- WIA06-T09 partial recovery group
- WIA06-T10 recovered status
- WIA06-T11 unsafe replacement/reference
- WIA06-T12 provider failure
- WIA06-T13 rejected candidate
- WIA06-T14 ordering/identity
- WIA06-T15 production max two calls

### 11. Actual validation

Baseline before WIA-06:

- TypeScript: PASS
- Writing tests: 165/165 PASS
- Git diff check: PASS

After WIA-06:

- TypeScript: PASS
- Writing tests: 180/180 PASS
- Git diff check: PASS
- Git status/diff inspected

No live AI request or MongoDB operation was run.

### 12. Backward compatibility

Preserved:

- Public `assessWriting()`.
- Public `WritingFeedback`.
- MongoDB schema.
- Submission/API response.
- Existing frontend rendering.
- Existing WIA-03 atomic engine.
- Existing WIA-05 recovery policy.
- Existing WIA-04 contract/payload.
- Knowledge-first Hybrid RAG.
- Groq/Gemini routing and free-tier policy.
- Maximum two logical LLM calls.

### 13. Known limitations

- Explanation consistency uses deterministic structural contradictions only.
- WIA-06 does not perform semantic language analysis; the provider/verification evidence remains necessary.
- No separate semantic parser or third LLM call was added.
- Recovered group metadata is request-local and not persisted.
- Combined simulation proves source/edit integrity, not grammatical correctness.

### 14. Rollback instructions

Rollback WIA-06 only:

1. Restore the original `guardFinalCorrections` implementation in `consistency-guard.ts`.
2. Remove `final-consistency.ts`.
3. Restore `final-feedback-builder.ts` to call `guardFinalCorrections` directly.
4. Remove recovery maps from `recovery-stage.ts` and final builder parameters.
5. Remove WIA06-T01–T15 tests.
6. Re-run typecheck and Writing suite.

Do not revert WIA-01 to WIA-05 files.

### 15. Final Consistency Hardening

#### WIA06-FIX-01 — Post-validation recovery group integrity

Confirmed source finding:

- WIA-05 checked complete group membership before final atomic normalization.
- [final-consistency.ts](../lib/writing/correction/final-consistency.ts) now rechecks request-local recovery group metadata after final actionability validation.
- [final-feedback-builder.ts](../lib/writing/pipeline/final-feedback-builder.ts) applies final feedback limit only through `limitFinalFeedbackByGroups`, preventing an accepted group from being split across the 20-item budget.
- Independent corrections are not suppressed by an unrelated incomplete group.

Actionability requires a valid source anchor and a string replacement. Unchanged and unsafe corrections do not count as actionable.

#### WIA06-FIX-02 — Unsafe feedback invariant

Every final language_error with `verificationStatus === "unsafe"` is normalized in [final-consistency.ts](../lib/writing/correction/final-consistency.ts) to:

- `replacement: undefined`
- `references: undefined`
- existing neutral unsafe explanation

This invariant applies when an unsafe item already has no replacement or has references. Valid deletion corrections are not altered when verification status is not unsafe.

#### WIA06-FIX-03 — Accurate diagnostics

Diagnostics are request-local and bounded:

| Metric | Definition |
|---|---|
| `removedCandidateCount` | Input candidates minus candidates remaining after group filtering and budget limiting. |
| `suppressedCandidateCount` | Candidates removed by consistency/group/budget suppression, excluding ordinary neutralization. |
| `neutralizedCandidateCount` | Actionable candidates converted to an unsafe or neutral form. |
| `unsafeCandidateCount` | Unsafe language_error candidates in the final feedback array. |
| `recoveredCandidateCount` | Recovered IDs still present in the final feedback array. |
| `recoveryGroupIncompleteCount` | Distinct recovery groups removed for incomplete post-validation state or budget split. |
| `invalidAnchorCount` | Candidates failing exact final source-anchor validation. |
| `invalidReplacementCount` | Candidates with unchanged or overlong replacements. |
| `overlapConflictCount` | Pairs of final actionable edits with overlapping anchors. |
| `taxonomyMismatchCount` | Optional or final errorCodes incompatible with category. |
| `explanationInconsistencyCount` | Unsafe items normalized to the existing neutral explanation. |
| `verificationStatusMismatchCount` | Unsafe items or recovered items conflicting with status invariants. |

The counters distinguish removal, neutralization, unsafe status and group suppression. Metrics are computed from the final candidate set where practical.

#### WIA06-FIX-04 — Revision explanation consistency

Production revision path remains in [verify-feedback.ts](../lib/writing/verify-feedback.ts):

- `revalidateRevision` validates the revised replacement/category/explanation/identity.
- `revisedFeedback` replaces the previous explanation with `revision.explanationVi`.
- WIA-03 narrows shared revisions to each candidate and does not retain the original correction replacement.
- WIA-06 only prevents a revised/unsafe candidate from exposing an incompatible unsafe explanation or actionable replacement.

No Vietnamese keyword matching or generated explanation was added.

#### Hardening regression coverage

Added:

- Unsafe member in complete recovery group.
- Invalid anchor member in complete recovery group.
- Complete valid recovery group.
- Independent correction surviving unrelated group rejection.
- Unsafe feedback with references but no replacement.
- Revision explanation path.
- Budget split and exact-budget group tests.

Final suite: 188/188 PASS.

Baseline for the hardening patch: 180/180.
Added focused tests: 8 (6 production/helper recovery-status tests and 2 budget-group tests).

#### Remaining hardening limitations

- `neutralizedCandidateCount` is structural/implementation-level, not a linguistic consistency proof.
- Recovery group metadata is request-local only.
- Final truncation selection is deterministic but no coverage priority rule was added.
- Semantic explanation correctness still depends on verification evidence and live linguistic behavior.

### 16. WIA-07 readiness

WIA-06 is technically ready for WIA-07 live/fixture benchmark preparation.

Linguistic acceptance remains deferred: mocked tests prove structural behavior only, not real provider accuracy.

---

<a id="source-wia-07-runtime-integration-audit-md"></a>

## WIA-07 - Runtime Integration Audit

**Tài liệu nguồn:** `WIA-07-RUNTIME-INTEGRATION-AUDIT.md`


### Scope

This audit traced the live student submission path and added the confirmed missing editor integration.

### Production call graph

`WritingWorkspace` -> `POST /api/skills/writing/[id]/submissions` -> `assessWriting()` -> WIA pipeline -> `WritingAttempt` persistence -> serialized revision -> `WritingWorkspace` -> `FeedbackList` and `ActivityEditor`.

Relevant files:

- `app/(main)/skills/writing/[id]/page.tsx`
- `components/skills/WritingWorkspace.tsx`
- `app/api/skills/writing/[id]/submissions/route.ts`
- `lib/writing/assess.ts`
- `lib/writing/pipeline/detection-stage.ts`
- `lib/writing/pipeline/candidate-lifecycle.ts`
- `lib/writing/pipeline/verification-stage.ts`
- `lib/writing/pipeline/recovery-stage.ts`
- `lib/writing/pipeline/final-feedback-builder.ts`
- `lib/writing/correction/final-consistency.ts`
- `src/models/WritingAttempt.ts`
- `src/models/writing/schemas.ts`

No duplicate production `assessWriting` implementation was found. The submission route imports and executes `lib/writing/assess.ts`.

### WIA-V2 stage matrix

| Stage | Status | Production caller | Condition |
|---|---|---|---|
| WIA-01 diagnostics | ACTIVE | `assessWriting` and stage modules | Development logging is enabled by `NODE_ENV=development`; stage behavior is always active |
| WIA-02 detection/pipeline | ACTIVE | `runDetectionStage(context)` | Every assessment |
| Knowledge-first retrieval | CONDITIONAL | `runDetectionStage` | `WRITING_KNOWLEDGE_FIRST_ENABLED=true` |
| WIA-03 atomic corrections | ACTIVE | candidate lifecycle and final consistency | When language-error candidates or consistency operations apply |
| WIA-04 verification contract | ACTIVE | `runVerificationStage` | Runs when candidates exist or secondary recovery is enabled |
| Cross-model verification | CONDITIONAL | `runVerificationStage` | `AI_WRITING_CROSS_MODEL_ENABLED=true` |
| WIA-05 candidate recovery | CONDITIONAL | `runRecoveryStage` | `WRITING_SECONDARY_DETECTION_ENABLED=true` |
| WIA-06 final consistency | ACTIVE | `buildFinalFeedback` | Every assessment with final feedback assembly |

The logical LLM-call implementation remains bounded to detection plus verification (maximum two calls). Verification may be unavailable and retained candidates become unverified or unsafe according to correction scope.

### Runtime configuration

The effective values were not printed. A local `.env.local` file is present and contains entries for all reviewed keys: `AI_ENABLED`, `AI_WRITING_ASSESSMENT_ENABLED`, `AI_WRITING_CROSS_MODEL_ENABLED`, `WRITING_KNOWLEDGE_FIRST_ENABLED`, `WRITING_PRE_KEYWORD_ENABLED`, `WRITING_PRE_VECTOR_ENABLED`, and `WRITING_SECONDARY_DETECTION_ENABLED`. These keys must be evaluated against the running Next.js process; changes require a development-server restart.

Provider routing uses the existing AI provider configuration. Detection and verification cross-model routing are implemented in `lib/writing/pipeline/detection-stage.ts` and `lib/writing/pipeline/verification-stage.ts`. No paid-provider or new-provider path was introduced.

### Feedback data lifecycle

The feedback contract and Mongoose schema preserve `id`, `revisionId`, `kind`, `category`, `errorCode`, `anchor`, `replacement`, `explanationVi`, `verificationStatus`, and `references`. The persistence schema has no projection that removes anchors. Its pre-validation also verifies that an anchor exactly matches `revision.text`.

The submission route receives `assessWriting` feedback, assigns it to `revision.feedback`, saves it, and serializes the saved revision. The frontend receives `result.revision.feedback` and passes it to `FeedbackList` and `ActivityEditor`.

No confirmed anchor loss was found in the model or API serialization. Invalid anchors are rejected by WIA validation or Mongoose revision validation.

### Confirmed root causes

1. Writing highlights were missing because `ActivityEditor` had no feedback or source-text props and no ProseMirror decoration plugin. The existing Highlight mark extension only supports toolbar marks and was not used for assessment feedback.
2. The client cleared `revision` when submitted text changed, but it did not provide feedback to the editor.
3. Category classification is primarily generated by the detection/verification contract and normalized through WIA stages. No evidence of category loss was found in the MongoDB or API serializers.

### Highlight architecture

A small existing-infrastructure ProseMirror plugin was added to `lib/writing/editor-highlight.ts` and registered by `components/admin/activities/activity-editor.tsx`.

- Verified language errors use a red, solid underline.
- Unverified or status-missing language errors use an amber, dashed underline.
- Unsafe language errors are not exposed as actionable highlights.
- Prompt requirements and style suggestions do not receive language-error highlights.
- Invalid or stale anchors are discarded.

### Anchor mapping

Backend anchors remain exact UTF-16 offsets in submitted plain text. Mapping is performed against the ProseMirror document:

- Text nodes are walked in document order.
- Inline marks do not alter source text.
- Paragraph boundaries and hard breaks are represented in the source-text sequence.
- The complete anchor is validated against `anchor.quote` and the submitted text.
- The quote is mapped to the corresponding PM text range only when the complete normalized document text matches the submitted plain text.
- Ambiguous or stale mappings are rejected rather than using a global or first-match replacement.

### Implemented fixes

#### WIA-07-HL-01

Added a ProseMirror decoration plugin and registered it in the existing Tiptap editor.

#### WIA-07-HL-02

Passed the submitted source text and current revision feedback from `WritingWorkspace` into `ActivityEditor`.

#### WIA-07-HL-03

Added deterministic anchor validation and PM range mapping for repeated text, paragraphs, hard breaks, inline formatting, Unicode, and stale anchors.

#### WIA-07-HL-04

Applied verified/unverified/unsafe visual policy and preserved editor lifecycle behavior.

### File change inventory

- `components/admin/activities/activity-editor.tsx`
- `components/skills/WritingWorkspace.tsx`
- `lib/writing/editor-highlight.ts`
- `app/globals.css`
- `tests/writing-highlight.test.ts`
- `package.json`
- `docs/WIA-07-RUNTIME-INTEGRATION-AUDIT.md`

### Regression results

Validation completed:

- `npx tsc --noEmit`: passed
- `npm run test:writing`: 191 tests passed, 0 failed
- `git diff --check`: passed

The existing suite was extended with deterministic highlight mapping tests for repeated quotes, paragraphs, hard breaks, inline text, Unicode, and stale/unsafe anchors.

### Remaining limitations

The browser visual behavior still requires manual retesting. Runtime effective flag values and provider availability are deployment/environment dependent and cannot be established by static audit alone.

### Manual retest instructions

1. Start the existing development server and reload the browser.
2. Open a French writing prompt.
3. Enter text containing a repeated word or phrase.
4. Submit the text with “Kiểm tra bài”.
5. Confirm feedback appears and valid verified anchors receive red underlines.
6. Confirm unverified feedback receives amber dashed underlines.
7. Confirm unsafe feedback is not exposed with a correction highlight.
8. Apply formatting-only changes and confirm existing feedback is retained.
9. Change actual text and confirm stale feedback is cleared.
10. Reload and confirm only the saved revision feedback is restored.
11. Switch prompts and confirm feedback is not reused.

---

<a id="source-writing-ai-full-architecture-audit-md"></a>

## FULL ARCHITECTURE AUDIT — WRITING AI / KF06 PHASE 5

**Tài liệu nguồn:** `WRITING-AI-FULL-ARCHITECTURE-AUDIT.md`


Ngày audit: 2026-12-05

Phạm vi: source code thực tế, import graph, test suite local và cấu hình provider.
Ràng buộc: audit read-only. Không sửa implementation, không live AI request, không ghi database, không commit.

### 1. Executive Summary

Kiến trúc hiện tại có **Knowledge-first retrieval**, Detection, normalization/validation, targeted RAG, batched cross-model verification, coverage recovery và persistence, nhưng pipeline nằm quá tập trung ở `assess.ts`/`verify-feedback.ts`. Đây không phải là kiến trúc nhỏ; 14+ module Writing tham gia, với một module orchestration giữ quá nhiều trạng thái candidate.

Kết luận sơ bộ:

- **God Module:** `lib/writing/assess.ts` điều phối preprocessing, knowledge retrieval, detection, normalization, validation, consolidation, targeted retrieval, verification, recovery và persistence orchestration. Đây là vấn đề maintainability và traceability lớn.
- **Logic correction integrity mạnh nhưng có thể quá bảo thủ:** [validateCorrectionScope](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L263) có guard chặn replacement sao chép context ngoài quote, toàn câu, và boundary duplication. Guard này có thể phát hiện unsafe được, nhưng cũng có thể giảm valid corrections.
- **Verifier và Secondary Detection đang dùng cùng logical call:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L409) ghép `verifications` và `additionalFeedback` trong một response. Điều này làm contract phức tạp, nhưng không có bằng chứng từ source/log rằng nó là nguyên nhân trực tiếp của output truncation.
- **Verification payload cồng kềnh:** compact mode vẫn có candidate fields, full text, sentenceRanges và per-candidate references [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L390-L407). Long-context case có thể vượt max output hoặc deadline.
- **Candidate lifecycle có trace tốt:** Phase logs tại từng stage và trace map trong `assess.ts` hỗ trợ truy vết, nhưng không có báo cáo/vòng đời log thực tế của các case trong workspace; một số root causes Phase 5 chỉ là SUSPECTED.
- **RAG không làm bắt buộc Detection/Verification:** retrieval catches ở pre-detection [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L160-L180) và targeted retrieval catches trong [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L102-L147).
- **Test suite tốt ở unit contract nhưng thiếu proof end-to-end với provider thật:** 140 Writing tests pass local. Provider test chỉ có 2 tests mô phỏng routing; không có live provider test trong audit.

**Quyết định đề xuất:** **CONDITIONAL PASS — Refactor selected modules before FIX-02.**

Lý do: không cần kiến trúc refactor toàn diện. Cần tách orchestration, verification và recovery; giảm payload và chốt stage contract trước khi tiếp tục FIX-02.

---

### 2. Current Architecture

#### 2.1 Source Code Inventory

| File | Trách nhiệm | Dependency chính | Mức coupling |
|---|---|---|---|
| [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L149) | Orchestrator đầu-cuối, retrieval, detection, normalization, validation, consolidation, verification, recovery, observability | AI provider, preprocess, rule-search, tất cả feedback modules | Critical / God Module |
| [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L23) | Schema envelope Detection, instructions, coverage | preprocess, taxonomy-bearing input | High |
| [feedback-normalizer.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-normalizer.ts#L136) | Canonical enum, anchor resolution, type/length validation | preprocess, taxonomy | Medium |
| [feedback-validator.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-validator.ts#L22) | Structural feedback validation, exact source anchor | prompt snapshot, taxonomy | Medium |
| [feedback-consolidator.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-consolidator.ts#L59) | Narrow edits, dedup, category preference | sentence offsets | Medium |
| [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L263) | Scope guard, simulation, revision revalidation, verifier response, reference verification | normalizer, validator, preprocess | Critical |
| [preprocess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/preprocess.ts#L10) | Sentence/UTF-16 offsets và adaptive chunk focus ranges | Intl.Segmenter | Medium |
| [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L1934) | Pre-detection metadata/keyword/vector, hybrid merge, retrieval budgets, issue retrieval | MongoDB, embedding, taxonomy | High |
| [embedding.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/embedding.ts#L1) | Gemini embedding 3072 cho Knowledge Base/query | Gemini API | Medium |
| [rule-store.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-store.ts#L35) | Approve/index rule, optimistic versioning | MongoDB, embedding | Medium |
| [error-taxonomy.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/error-taxonomy.ts#L1) | Taxonomy và chuẩn hóa errorCode | none | Low |
| [types.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/types.ts#L1) | Shared writing types/constants | none | Low |
| [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L179) | Groq/Gemini transport, retry, timeout, JSON parse, fallback | environment config | Critical |
| [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L104) | Task routing, free-tier policy, output limits | environment | Critical |
| [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts#L42) | Auth, idempotency, persistence, assessment failure | MongoDB, assess | High |
| [WritingAttempt.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/WritingAttempt.ts#L1) | Revision/feedback schema, optimistic concurrency | Mongoose | High |
| [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx#L40) | Editor state, submit, render feedback | submission API | Medium |

Các module khác: `explain-issue.ts`, `import-jobs.ts`, `ingestion.ts`, `parse-training.ts`, `read-docx.ts`, `rule-types.ts`, `draft-store.ts`, admin routes. Chúng nằm ở ingestion/admin/draft và không tham gia trực tiếp vòng assessment final ngoài rule-search/rule-store.

#### 2.2 Dependency Graph

```mermaid
flowchart TD
  UI[WritingWorkspace]
  SUB[Submission Route]
  ATT[WritingAttempt MongoDB]
  A[assess.ts]
  P[preprocess]
  KC[Knowledge Context]
  RS[rule-search]
  KB[(Knowledge Base)]
  EMB[Gemini Embedding]
  DET[Detection Contract]
  N[Normalizer]
  V[Validator]
  C[Consolidator]
  TR[Targeted RAG]
  VF[Verifier & Recovery]
  AI[AI Gateway]
  GROQ[Groq]
  GEM[Gemini]

  UI --> SUB --> ATT
  SUB --> A
  A --> P
  P --> A
  A --> KC --> RS --> KB
  RS --> EMB
  KC --> DET --> AI
  AI --> GROQ
  AI --> GEM
  DET --> N --> V --> C
  C --> TR --> RS
  TR --> VF --> AI
  VF --> A
  A --> ATT
  ATT --> UI
```

---

### 3. AS-IS Pipeline

```mermaid
sequenceDiagram
  participant U as Học viên
  participant E as WritingWorkspace
  participant API as Submission API
  participant DB as MongoDB
  participant O as assess.ts
  participant R as RAG
  participant D as Primary Detection
  participant N as Normalize/Validate
  participant X as Consolidate
  participant T as Targeted RAG
  participant V as Batched Verification + Recovery

  U->>E: Soạn và submit
  E->>API: text/contentHtml/requestId/version
  API->>DB: create/replay/check revision
  API->>O: assessWriting(text, prompt, revisionId)
  O->>O: segment sentences/chunks
  O->>R: optional pre-detection retrieval
  R->>DB: metadata/keyword/vector
  R-->>O: knowledgeRules
  O->>D: logical detection call
  D-->>O: feedback + coverage
  O->>N: normalize each raw candidate
  N-->>O: candidate or rejection
  O->>X: validate, dedupe, cap
  X-->>O: consolidated candidates
  O->>T: issue-based retrieval/cache/batches
  T->>DB: metadata/vector
  T-->>O: references
  O->>V: one verification call + optional additionalFeedback
  V-->>O: verifications/revisions/rejections/recovery
  O->>DB: persist completed/failed + feedback
  DB-->>API: revision
  API-->>E: serialized revision
  E-->>U: render feedback
```

Thứ tự thực tế:

1. Submission route xác thực, giới hạn 6000 ký tự, tạo attempt/revision `processing`.
2. `assessWriting` segment text và xây adaptive chunks.
3. Pre-detection Knowledge Context chạy nếu gate bật. Retrieval failure không làm assessment fail.
4. Primary Detection là một logical call.
5. Candidate processing: normalize từng record → validate exact anchor → consolidate/dedup/cap.
6. Targeted RAG chạy cho consolidated candidates theo batch hai candidate, có cache theo issue key.
7. Scope guard được áp dụng trước verification; unsafe candidates không giữ replacement/references.
8. Batched Verification và, nếu gate bật, Secondary Detection chạy trong cùng một response.
9. Verification applies revisions/rejections/uncertain/confirmed; grounded rejected removal.
10. Recovered candidates được validate và kiểm tra overlap.
11. Final list được map từ consolidated candidates, append recovered, cap 20.
12. Revision được persist; frontend render status và feedback.

Điểm có thể làm mất feedback:

- Primary Detection output cap 20 hoặc trùng candidate.
- Normalizer reject: invalid sentenceId, quote, occurrence, context, replacement, type.
- Validator reject: exact anchor mismatch, category, severity, replacement.
- Consolidator dedup, narrow, overlap preference.
- Candidate cap.
- Targeted RAG failure không loại candidate; verification vẫn có thể giữ candidate.
- Scope guard: unsafe bỏ replacement/references.
- Verifier: revised invalid, rejected grounded, incomplete confirmation, unsafe scope.
- Recovery overlap với existing candidate hoặc candidate không qua scope.
- Verification unavailable: candidates được giữ unverified nếu scope safe.
- Persistence/schema failure: toàn assessment chuyển thành failed.

---

### 4. Separation of Concerns

#### Detection

- **CONFIRMED:** Detection nhận full text, sentences, chunks, taxonomy và knowledgeRules; build instructions yêu cầu đọc toàn văn và từng sentence. [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
- **CONFIRMED:** Detection không sửa source text. Candidate edit xảy ra sau bằng normalize/validate/simulation.
- **CONFIRMED:** `knowledgeRules` chỉ là optional context; code Detection vẫn chạy independent.
- **SUSPECTED:** Prompt quá dài và bao gồm quá nhiều yêu cầu; risk instruction dilution, long-context omission và malformed JSON.

#### RAG

- **CONFIRMED:** Pre-detection retrieval không phụ thuộc detected category/errorCode. [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L1934).
- **CONFIRMED:** Targeted issue retrieval vẫn yêu cầu quote/category/errorCode/replacement [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L658-L760); đây là secondary retrieval, không phải pre-detection.
- **CONFIRMED:** Metadata search skips without valid errorCode. Trong targeted retrieval, invalid taxonomy không block vector [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L658-L663).
- **CONFIRMED:** `retrieveCandidates` cache theo issue key category+quote+sentence+errorCode+replacement+explanation [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L88-L112).
- **SUSPECTED:** Caching có thể giảm duplicate retrieval, nhưng cache key quá chi tiết; candidate với cùng rule nhưng text khác vẫn gọi riêng.
- **CONFIRMED:** Mỗi candidate gửi references cùng rule đầy đủ trong verification data; compact mode giảm examples xuống một.

#### Normalization

- **CONFIRMED:** Normalizer giữ quote/replacement exact, canonicalizes enum and errorCode [feedback-normalizer.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-normalizer.ts#L136-L252).
- **CONFIRMED:** Normalizer có recovery invalid occurrence theo unique quote [feedback-normalizer.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-normalizer.ts#L72-L124).
- **SUSPECTED:** Chấp nhận recovered candidate nhưng cảnh báo chỉ nằm trong logs; không có `candidateTrace` serialized cho operator UI.

#### Validation

- **CONFIRMED:** Structural validation exact source slice [feedback-validator.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-validator.ts#L22-L108).
- **CONFIRMED:** Validation không tự xác minh ngôn ngữ; đó là verification.

#### Verification

- **CONFIRMED:** Independent provider có thể được yêu cầu bằng `AI_WRITING_CROSS_MODEL_ENABLED`. Mỗi logical call vẫn qua cùng AI gateway and task routing.
- **CONFIRMED:** Cross-model guard rejects if returned provider equals detection provider [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L410-L412).
- **CONFIRMED:** Verification response có nhiều task: candidate verdict, analysis, revision, evidence, references, plus additionalFeedback.

#### Coverage Recovery

- **CONFIRMED:** Secondary findings trong cùng response không được promoted verified [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L415-L430).
- **CONFIRMED:** Overlap guard rejects recovery candidate if anchor overlaps existing/final/recovered candidate.
- **SUSPECTED:** Candidate rejected in verification may not be preserved for recovery because `occupied` uses original candidates and final, không thêm rejected replacement as recoverable context.

#### Final Guard

- **CONFIRMED:** Unsafe candidates remove replacement and references, explanation is replaced with manual review text [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L544-L548).
- **CONFIRMED:** Final feedback không expose replacement unsafe.
- **SUSPECTED:** Explanation từ primary/revision có thể mâu thuẫn category/replacement nếu verifier response không pass all four analysis fields; incomplete confirmation is unverified/unsafe theo guard.

---

### 5. Root Cause Analysis

#### ARCH-001 — `assess.ts` là orchestration God Module

- **Severity:** High
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L149-L570)
- **Evidence:** Một function điều phối 10 giai đoạn, kiểm tra environment gates, log, state, recovery, final.
- **Root cause:** Thiếu service boundary Candidate Lifecycle/VerificationOrchestrator.
- **Impact:** Khó test, khó trace, rủi ro state/ordering.
- **Recommended solution:** Tách `assessWriting` thành pipeline service; module CandidateLifecycle, VerificationBatch, Recovery, Persistence.
- **Confidence:** CONFIRMED.
- **Verification:** Review function complexity/import; existing test suite; no runtime data needed.

#### ARCH-002 — Correction scope guard có thể quá bảo thủ

- **Severity:** High
- **File:** [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L263-L350)
- **Evidence:** Guard rejects boundary duplication and whole-sentence context loss. Nó đặc biệt nhạy với replacement dài hoặc copy suffix.
- **Root cause:** Lexical heuristics dùng LCS/token repetition thay vì dependency/combined edit simulation.
- **Impact:** Valid coordinated corrections có thể bị unsafe.
- **Recommended solution:** Dùng atomic edit simulation; cho phép controlled expansion only; test overlap with real LLM revisions.
- **Confidence:** CONFIRMED.
- **Verification:** `KF06 blocks...` and `allows safe multiword...` tests pass [writing-feedback-assessment.test.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/tests/writing-feedback-assessment.test.ts#L1125-L1181).

#### ARCH-003 — Verifier không convert sentence-level correction thành atomic correction

- **Severity:** Critical
- **File:** [buildVerificationInstructions](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L1015) and [revalidateRevision](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420)
- **Evidence:** Contract cho phép revision.quote/replacement, nhưng không có default decomposition algorithm; verifier có thể trả full-sentence replacement.
- **Root cause:** Verifier được yêu cầu vừa analyze vừa output correction revision, không có atomic edit plan.
- **Impact:** Case 1/3: `cook`/`tell` correction có thể become unsafe or dropped.
- **Confidence:** SUSPECTED without live response.
- **Verification:** Add tests for full-sentence revision and two coordinated atomic replacements.

#### ARCH-004 — One JSON response combines verification and coverage recovery

- **Severity:** High
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L409)
- **Evidence:** Same call asks for `verifications` và `additionalFeedback`; compact payload remains up to 17,831 chars in observed log.
- **Root cause:** Two logical tasks share one JSON contract/output.
- **Impact:** Larger output schema, malformed/truncated JSON risk, and recovery can be lost with verification.
- **Confidence:** SUSPECTED.
- **Verification:** Schema/response tests and provider truncation instrumentation.

#### ARCH-005 — `AI_INVALID_JSON` not differentiated from truncation/parser/schema failures

- **Severity:** High
- **File:** [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L527-L540)
- **Evidence:** `JSON.parse(content)` catches all parse failures and maps to `AI_INVALID_JSON`; explicit finish reason handling maps Groq `length` and Gemini `MAX_TOKENS` to `AI_OUTPUT_TRUNCATED`.
- **Root cause:** Parser error is normalized away; no raw prefix/expected JSON length/finish reason retained.
- **Impact:** Log from Phase 5 cannot prove malformed vs truncated vs provider behavior.
- **Confidence:** CONFIRMED for classification; root of observed case NOT VERIFIED.
- **Verification:** Preserve bounded diagnostic such `finishReason`, content length and JSON parse offset; do not log content.

#### ARCH-006 — Verification has no overall retry budget/response size budget

- **Severity:** Medium
- **File:** [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L180-L202), [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L568-L615)
- **Evidence:** Total 25 s default, per-provider timeout 20 s, max retries 1. Candidate payload can be compact or original.
- **Root cause:** No size-aware output token allocation or batched split for long context.
- **Impact:** 14.86 s verification and 32.573 k original payload are consistent with overload/truncation risk.
- **Confidence:** CONFIRMED for budget; NOT VERIFIED that long context caused observed invalid JSON.
- **Verification:** Log provider finish reason and timing before and after response.

#### ARCH-007 — Coordinated-verbatim candidates can be dropped at overlap stage

- **Severity:** High
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L415-L430), [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420-L488)
- **Evidence:** Revision expansion rejects overlap with occupied/accepted candidates.
- **Root cause:** Overlap is treated as a duplicate; coordinated replacement spans may legitimately cover neighboring atomic errors.
- **Impact:** Case 2/3 may keep one verb and lose the second.
- **Confidence:** SUSPECTED.
- **Verification:** Test a single span `wake up early and go` vs two atomic `wake/go` edits.

#### ARCH-008 — RAG targeted retrieval can repeat knowledge across candidates

- **Severity:** Medium
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L88-L112), [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L2381)
- **Evidence:** Cache is issue-keyed, not rule-keyed. Verification candidate data embeds each reference's full rule/example.
- **Root cause:** No shared reference dictionary for batched verification.
- **Impact:** Token/retrieval duplication and payload growth.
- **Confidence:** CONFIRMED.
- **Verification:** Count unique entryIds vs attached references in live logs.

#### ARCH-009 — metadata targeted retrieval depends on valid errorCode

- **Severity:** Medium
- **File:** [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L658-L665)
- **Evidence:** Metadata branch returns empty when no errorCode; vector remains independent.
- **Root cause:** Metadata retrieval is issue taxonomy-specific.
- **Impact:** Case 4 `eatted` may miss a relevant rule if category/errorCode classification differs.
- **Confidence:** CONFIRMED in code; actual miss NOT VERIFIED.
- **Verification:** Unit test eatted and contextual classification.

#### ARCH-010 — Candidate loss stages not serialized in a compact lifecycle report

- **Severity:** Medium
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L220-L324), [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L544-L570)
- **Evidence:** Rich logs exist but only in development. No persisted candidate lifecycle ID beyond feedbackId.
- **Root cause:** Internal traces are request-local maps and not persisted.
- **Impact:** Production incidents are hard to diagnose.
- **Confidence:** CONFIRMED.
- **Verification:** Existing lifecycle tests and logs; audit no historical log file found.

#### ARCH-011 — Frontend can hide feedback in failed/processing states

- **Severity:** Medium
- **File:** [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx#L219-L222)
- **Evidence:** Feedback only rendered completed; processing/failed states replace list.
- **Root cause:** UI state has no partial feedback rendering.
- **Impact:** Candidate persistence should reveal feedback; UI cannot show partial recovery on failed status.
- **Confidence:** CONFIRMED for UX behavior; NOT VERIFIED as loss of feedback.
- **Verification:** Route test success/failure; inspect revision API.

#### ARCH-012 — Persistence turns any assessment exception into failed with empty feedback

- **Severity:** High
- **File:** [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts#L145-L164)
- **Evidence:** Catch sets feedback=[] and assessmentStatus=failed on any thrown exception.
- **Root cause:** No partial-result persistence; assess returns no best-effort result on catastrophic provider failure.
- **Impact:** Losing prior candidate output can produce 503 and no feedback even if pre-detection/detection succeeded.
- **Confidence:** CONFIRMED.
- **Verification:** Route test `recovers assessment failures as a failed revision`.

---

### 6. Candidate Lifecycle Analysis

| Stage | Mechanism | Expected loss/transition |
|---|---|---|
| Detection candidate | `readDetectionResponse` caps 20 raw feedback | Truncated candidates can disappear if not in first limit |
| Normalization | enum/length/quote/occurrence/context | Malformed or ambiguous candidate rejected |
| Validation | exact anchor, replacement, severity, category | Invalid/unsafe candidate rejected |
| Consolidation | exact edit dedup/narrow; preference spelling vs grammar | Duplicates removed; cap 20 |
| Targeted RAG | cache, metadata/vector, 5 refs | Retrieval failure does not remove candidate |
| Pre-verifier scope | lexical/context guard | unsafe sets replacement undefined |
| Verification | confirmed/revised/rejected/uncertain | rejected grounded removed; revised may retain old or unsafe |
| Coverage recovery | normalized+validated+scope+overlap | missing candidate can be added unverified |
| Persistence | Mongoose schema/optimistic concurrency | failed assessment clears feedback |
| Frontend | status gating | completed renders, failed/processing does not |

Case 1 — Contextual tense:

- **CONFIRMED:** `cooks/tells` may survive normalization if quotes/replacements exact.
- **CONFIRMED:** Verifier can revise quote; revision expansion is implemented and tests cover coordinated case.
- **SUSPECTED:** Verifier may return whole-sentence replacement for `cook`, rejected by scope guard because quote/replacement scope mismatch.
- **CONFIRMED:** `validateCorrectionScope` `coversSentence` checks context loss when whole sentence/terminal punctuation [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L296-L350).
- **NOT VERIFIED:** No live response/log stored in source; cannot confirm whether `tell` was verifier rejected or lost earlier.
- **Recommended:** Add atomic revision candidate `cook→cooked` and `tell→told`; preserve rejected candidate for separate recovery if evidenceQuote grounded.

Case 2 — Coordinated verbs:

- **SUSPECTED:** Primary may miss second coordinated verb due to prompt but instructions explicitly require it [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
- **CONFIRMED:** Consolidator dedups exact edit anchors.
- **CONFIRMED:** Scope guard and overlap can block an expanded coordinated span.
- **NOT VERIFIED:** Actual primary response absent.

Case 3 — Parallel structure:

- **CONFIRMED:** Revision expansion supports exact, unique expanded quote containing original anchor and within evidenceQuote [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420-L488).
- **CONFIRMED:** overlap guard prevents expanded revision from overlapping another occupied/accepted candidate [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420-L488).
- **SUSPECTED:** Verifier may emit whole-sentence replacement or coordinated context copy; scope guard may mark unsafe.
- **NOT VERIFIED:** live response unavailable.

Case 4 — `I like eatted apples`:

- **CONFIRMED:** category/spelling-vs-grammar distinction exists in taxonomy and instructions [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
- **CONFIRMED:** taxonomy only maps spelling/grammar codes; `GRAM_VERB_FORM` exists [error-taxonomy.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/error-taxonomy.ts#L1-L16).
- **SUSPECTED:** misclassified `eatted` as spelling or verb form due to lexeme context.
- **NOT VERIFIED:** actual Detection/Verification response absent.

Case 5 — Long context:

- **NOT VERIFIED:** no raw log file or candidate trace in workspace for 14 raw/10 valid/4 rejected.
- **CONFIRMED possible code path:** candidate cap/consolidation/norm/validation can reject; verification can reject or hold unverified; recovery is same call.
- **CONFIRMED:** compact payload 17,831 chars would leave provider JSON and coverage/references under 2,048/other max output default if 2,048 default.
- **SUSPECTED:** `AI_INVALID_JSON` or truncation likely but cannot be selected by code/log alone.
- **NOT VERIFIED:** provider finishReason/HTTP response/parse offset absent.

---

### 7. AI Gateway Audit

#### Routing

- `AI_FREE_TIER_ONLY=true`, paid disabled, monthly budget zero, provider allow-list and confirmed providers enforced [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L104-L180).
- Task route uses `AI_WRITING_ASSESSMENT_PRIMARY/FALLBACK`, otherwise generic providers [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L104-L180).
- Cross-model verification swaps primary and removes fallback per call [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L387-L412).

#### JSON

- Groq: `response_format.json_object`, `max_completion_tokens`.
- Gemini: `responseMimeType.application/json`, `maxOutputTokens`.
- Groq/Gemini finish reasons explicitly detect truncation.
- Generic response length 32k check before JSON parse [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L527-L540).

#### Errors

- `AI_OUTPUT_TRUNCATED`: confirmed provider finish reason.
- `AI_INVALID_JSON`: thrown only by `JSON.parse` failure after non-empty content; not HTTP failure or output truncation if finishReason exposed normally.
- `AI_INVALID_RESPONSE`: empty, non-string or >32k content.
- `AI_ALL_PROVIDERS_FAILED`: no provider success after retries.
- Schema validation failure: module validator throw `AI_SCHEMA_INVALID` [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L680-L721).
- HTTP failure: `AI_HTTP_*`.

#### Observed Phase 5 `AI_INVALID_JSON`

Không thể xác nhận loại nguyên nhân. Căn cứ source:

- Không có raw response/finishReason trong report.
- 32.573k original, 17.831k compact might indicate large input, not necessarily output truncation.
- Gemini `MAX_TOKENS` and Groq `length` would already classify truncation if those fields arrive.
- `JSON.parse` failure can include malformed JSON, incomplete JSON from provider, incompatible parser, or schema envelope with trailing text.
- 14.860 ms and 10 final feedback are consistent with provider call completing but invalid JSON, but are insufficient evidence.

---

### 8. Prompt and Contract Audit

**CONFIRMED issues**

1. Detection instructions combine global context, chunk, temporal, coordinated verbs, taxonomy, coverage, exact anchor and output schema [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
2. Verification instructions combine independent linguistic analysis, revised/corrected scope, 4-dimension analysis, evidence grounding, references, and long JSON schema [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L1015).
3. One verification call includes normal verifier and optional recovery; this increases task coupling [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L409).
4. Verification compact mode repeats full text and candidate/reference data in one payload [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L390-L407).
5. Multiple instructions overlap: minimal quote/replacement, atomic feedback, coverage, revised expansion.

**SUSPECTED issues**

1. Prompt length may dilute temporal/coordinated-verb rules in long context.
2. Contract demands too much output analysis for 20 findings.
3. Detection and Verification both independently decide `errorCode/category`, so ambiguity can be reclassified.

**TO-BE contract đề xuất**

- Logical call 1 — Detection:
  - output one `finding` array with `sentenceId`, exact `quote`, correction, category, errorCode optional, severity, explanation.
  - optional sentence coverage.
- Logical call 2 — Verification batch:
  - input: original document + candidate compact list + relevant rule dictionary.
  - output: one verdict per candidate, optional atomic edit plan, reference relevance.
- Recovery should be logical call 2 or 3? Constraint tối đa 2 LLM calls; use a deterministic recovery pass from verifier response? Better: assign same logical verification call a separate output key for missing candidates, but this was problematic. Alternative preallocate a `missingFinding` array and two-step in code from verifier response still same call, but splitting contract is the architecture refactor. Under hard two-call budget, keep recovery in the verification call but with a small, separate schema and deterministic anchor validation.
- Use reference dictionary: rule ID→compact rule once; candidate only references IDs.
- Replace full `ruleVi/examples` repeated payload with dictionary.
- Return atomic edit arrays not full sentence replacements.

---

### 9. RAG Audit

**CONFIRMED**

- Pre-detection retrieval is optional and failure-safe.
- Metadata/keyword/vector channels merge and deduplicate by entryId/version.
- Targeted retrieval has cache and can combine metadata/vector.
- Knowledge context and targeted retrieval budgets exist.
- Vector is not a grammatical applicability decision.

**SUSPECTED/ris**

- Targeted retrieval per candidate can send repeated sentence context.
- Metadata issue retrieval is silent for missing errorCode.
- Pre-detection and targeted RAG can retrieve overlapping rules.
- RAG does not need to be repeated for each candidate if rule applicability can be resolved once.
- Compact prompt still duplicates candidate + references.

**Recommended:** use `ReferenceDictionary` shared across verification, pre-detection and targeted retrieval; attach only entryId/version in candidate, and resolve rule once.

---

### 10. Correction Integrity Audit

#### Coordinated corrections

- [feedback-consolidator](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-consolidator.ts#L59) compares actual edit spans.
- [validateCorrectionScope](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L263) prevents boundary duplication.
- [revalidateRevision](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420) permits exact expanded quote only if unique and inside evidenceQuote.
- This is strong against unsafe copy, but no explicit atomic multi-edit model exists.

#### Overlap

- Consolidator dedups exact edit but no general parse of dependent edits.
- Verifier revision rejects overlap with any occupied/accepted anchor.
- Recovery rejects overlap with existing/final/recovered anchors.
- Two coordinated verbs can be represented by separate candidates or one expanded anchor; current architecture supports both only partially.

#### Temporal consistency

- Detection instruction covers context temporal [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
- Verification instructions cover preceding/following tense [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L1015).
- No deterministic temporal check.

#### Category mismatch

- Confirmed verdict requires `analysis.classification=pass`, but revised category is revalidated [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L659-L1014).
- If verifier uses whole-sentence correction, scope/analysis may be incomplete and candidate becomes unverified/unsafe.

---

### 11. Test Results

#### Executed

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: PASS, 140/140.
- `git diff --check`: PASS.
- Suite includes provider routing 2 tests, rule-search 63 tests, assessment 58 tests, rich-text 2 tests, and additional embedding/serialization/route suites.

#### Coverage strengths

- exact anchors and repeated quote
- malformed normalization
- verification uncertain/rejected/confirmed/revised
- cross-model routing
- whole-sentence scope
- coordinated replacement
- controlled revision expansion
- secondary recovery
- pre-detection RAG gates/fallback
- persistence replay/failure
- LC-01/LC-02/LC-03

#### Coverage gaps

- No live provider response test.
- No malformed JSON provider test for Writing; provider routing test only valid JSON/HTTP 503.
- No explicit test for output truncation finishReason.
- No explicit test for Gemini/ Groq `AI_INVALID_JSON` vs `AI_OUTPUT_TRUNCATED`.
- No test for full-sentence revision from verifier and safe atomic decomposition.
- No test for 12+ errors in a long context with a candidate count 14.
- No French long-context multi-error test in assessment suite.
- No test for combined corrections in a final single sentence simulation.
- No test for false positive on valid French/English complex sentences.
- No persisted candidate lifecycle model test.
- No test for unsafe explanation/category mismatch independent of scope.

Không có live AI request hoặc DB write được chạy trong audit.

---

### 12. Architectural Technical Debt

1. `assess.ts` is a God Module.
2. `verify-feedback.ts` combines scope guard, simulation, revision, response parsing and reference decisions.
3. Candidate lifecycle state is in local maps and logs; not in typed state machine.
4. Verification and recovery share one response contract.
5. RAG reference payload is repeated.
6. Prompt contracts are large and overlapping.
7. Error classification loses malformed/truncated/schema distinction beyond provider code.
8. `consolidateFeedback` and `validateCorrectionScope` contain overlapping authority over candidate edit safety.
9. Targeted RAG and pre-detection RAG have separate result contracts despite similar rule identity.
10. Frontend only receives final revision, no stage metrics/partial lifecycle.
11. Persistence fails closed and erases feedback on any thrown assessment exception.
12. Test provider mocks use ideal JSON responses, not real provider truncation/schema edge cases.

---

### 13. Proposed TO-BE Architecture

```mermaid
flowchart TD
  UI[WritingWorkspace]
  API[Submission API]
  PIPE[Assessment Orchestrator]
  PRE[Preprocess + Chunk Plan]
  RAG[Pre-detection RAG]
  D[Detection Logical Call]
  CL[Candidate Lifecycle]
  V[Verify + Atomic Edit Logical Call]
  RR[Reference Dictionary]
  REC[Deterministic Recovery/Consolidation]
  OUT[Final Guard]
  DB[(MongoDB)]

  UI --> API --> PIPE
  PIPE --> PRE --> RAG --> D
  D --> CL
  CL --> RR
  RR --> V
  V --> REC --> OUT --> DB --> UI
```

#### TO-BE stage contracts

1. **Preprocess:** return sentences, chunks, original offsets only.
2. **RAG:** candidate rules and reference dictionary.
3. **Detection:** independent, returns `Finding[]` with exact quote and atomic replacement.
4. **Candidate lifecycle:** normalization/validation/consolidation as pure pipeline stages.
5. **Verification:** batched logical call; returns verdict, atomic edit plan, evidence, reference verdict.
6. **Recovery:** derived from missing coverage and unverified candidates; deterministic overlap and scope guard.
7. **Final guard:** verify explanation/replacement/category consistency.
8. **Persistence:** save partial status/result if provider recovers after first stage; only set failed on fatal assessment failure.

#### Data contracts

- `FindingInput`: feedbackId, sentenceId, quote, optional occurrence, atomic replacement, category, errorCode.
- `ReferenceDictionary`: entryId→title/ruleVi/examples, once per request.
- `VerificationOutput`: per-feedback verdict and optional atomic edits.
- `CandidateTrace`: detection/normalization/validation/consolidation/retrieval/scope/verification/recovery statuses.

---

### 14. AS-IS vs TO-BE

| Dimension | AS-IS | TO-BE |
|---|---|---|
| Accuracy | Strong candidate guards but misses/unsafe can be lost | Atomic edits and independent recovery improve coordinated corrections |
| Reliability | 2 logical calls but verification payload may be huge | Size-bounded batches and split contracts improve malformed output handling |
| Maintainability | God Module + mixed concerns | Typed candidate lifecycle and stage modules |
| Latency | Pre-RAG + detect + targeted RAG + verification | Pre-RAG once + detect + verify; targeted RAG inside shared retrieval cache |
| Token consumption | Full text/candidates/references repeated | Shared reference dictionary, compact candidate payload |
| Complexity | High due to mixed contracts | Higher initial refactor cost but lower per-stage complexity |
| Testability | Strong unit test mocks | Pure stage state machine + contract conformance |
| Scalability | Candidate count and payload grow with text | Batching and bounded rule dictionary scale better |

---

### 15. Prioritized Implementation Roadmap

**Không triển khai trong audit này.**

1. **P0 — Candidate lifecycle trace**
   - Add in-memory/persisted trace events for detection→normalization→validation→consolidation→RAG→scope→verification→recovery.
   - Required for Case 1/5 root cause.

2. **P0 — Separate recovery contract**
   - Keep only one verification LLM call, but use a strict two-key schema and low/low recovery limit.
   - If schema complexity remains too high, add a deterministic coverage plan and candidate-specific missing prompts.

3. **P0 — Atomic edit contract**
   - Verifier returns `edits:[{quote,replacement}]`; guard applies each edit against original sentence and overlap.
   - Do not return full-sentence replacement unless quote is full sentence and required.

4. **P1 — Split `assess.ts` orchestration**
   - Extract `CandidateLifecycle`, `VerificationBatch`, `RecoveryPass`, `RetrievalService`.
   - Keep public `assessWriting` thin.

5. **P1 — Reference dictionary**
   - Candidate data carries entryId/version only.
   - Payload includes rule details once.

6. **P1 — AI diagnostic classification**
   - Preserve finishReason, JSON parse offset and bounded content length.
   - Distinguish schema invalid vs malformed JSON vs truncated output in logs.

7. **P1 — Long-context tests**
   - Fixture 12 error types, candidate count and coordinated corrections.
   - Add no primary candidate, French, valid text false positive.

8. **P2 — Partial persistence**
   - Persist detection/candidate results before verification? This may expose sensitive content and increase DB writes. Better persist only final feedback and lifecycle counters.
   - Do not mark failed if valid detection results survived verification outage; mark unverified instead.

---

### 16. Findings Summary

| ID | Severity | Status | Summary |
|---|---|---|---|
| ARCH-001 | High | CONFIRMED | `assess.ts` is a God Module |
| ARCH-002 | High | CONFIRMED | Scope guard may reject valid coordinated edits |
| ARCH-003 | Critical | SUSPECTED | Verifier lacks robust atomic edit decomposition |
| ARCH-004 | High | SUSPECTED | Verification + recovery share one JSON contract |
| ARCH-005 | High | CONFIRMED classification / NOT VERIFIED root | `AI_INVALID_JSON` conflates parse failures |
| ARCH-006 | Medium | CONFIRMED | Output/total deadline budget has no size-aware batch |
| ARCH-007 | High | SUSPECTED | Overlap guard can drop coordinated correction |
| ARCH-008 | Medium | CONFIRMED | RAG reference payload repeats rules |
| ARCH-009 | Medium | CONFIRMED | Targeted metadata retrieval requires errorCode |
| ARCH-010 | Medium | CONFIRMED | Candidate trace is not persistent |
| ARCH-011 | Medium | CONFIRMED | Frontend hides feedback for processing/failed |
| ARCH-012 | High | CONFIRMED | Assessment exceptions erase feedback and mark failed |

---

### 17. Final Recommendation

**CONDITIONAL PASS — Refactor selected modules before FIX-02.**

Lý do:

- Không phát hiện bằng chứng kiến trúc RAG kiến thức-first cần loại bỏ.
- Không phát hiện lỗi PERSISTENCE/anchor cơ bản làm candidate mất sau khi feedback đã verified.
- Có ba rủi ro cần xử lý trước FIX-02:
  1. separate candidate lifecycle/orchestration,
  2. simplify and size verification/recovery contracts,
  3. add atomic coordinated edit and provider truncation diagnostics.

Không tiếp tục FIX-02 trong phạm vi hiện tại cho đến khi:

- Candidate trace identifies exactly where 14→10→recovery count occurs.
- Provider logs distinguish `AI_INVALID_JSON`, `AI_OUTPUT_TRUNCATED`, schema invalid and HTTP failure.
- Coordinated edits are tested with exact original offsets.
- Long-context contract is bounded and does not exceed provider/output limits.

---

<a id="source-writing-ai-v4-audit-and-fix-md"></a>

## Writing AI V4 — Audit và sửa lỗi

**Tài liệu nguồn:** `WRITING-AI-V4-AUDIT-AND-FIX.md`


### Kết luận

**Nguyên nhân chính xác của incident trước: UNVERIFIED.** Runtime trace được cung cấp chỉ có thống kê theo request, chưa có `feedbackId` và các trường tương ứng ở Detection, Normalization, Validation, Consolidation, Retrieval, Verification và Final. Vì vậy chưa thể kết luận riêng lỗi `She go` bị bỏ ở Detection, bị loại ở Validation hay bị Verification từ chối. Các kiểm thử mock không thay thế được bằng chứng từ live provider.

Audit source xác nhận `assessWriting` nối đủ pipeline: sentence-aware Detection → Normalization → Strict Validation → Consolidation → Hybrid Retrieval → Batched Verification → Final Feedback. Detection chỉ gọi một lần và nhận cả bài viết lẫn danh sách câu. Coverage do LLM báo cáo được ghi nhận để chẩn đoán, không dùng để suy ra rằng câu không có lỗi.

### Phát hiện và sửa

| Mức | Phát hiện | Kết quả |
|---|---|---|
| P1 | Correction dựa vào verdict `scope: pass` do verifier trả về; backend trước đây chỉ kiểm tra anchor/simulation. Một anchor bao trùm cả câu cùng replacement chỉ là một từ có thể làm mất chủ ngữ, bổ ngữ hoặc ngữ cảnh. | Thêm kiểm tra scope độc lập trên anchor gốc và câu sau thay thế. Correction bao trùm cả câu hoặc anchor dài nhưng làm mất phần lớn token theo thứ tự được đánh dấu `unsafe`; replacement và references không được hiển thị như đáp án đáng tin cậy. |
| P1 | `uncertain` và verifier unavailable giữ correction nhưng không có trạng thái riêng, khiến UI hiển thị giống correction đã được xác nhận. | Thêm trạng thái tùy chọn `verified`, `unverified`, `unsafe`; UI hiển thị nhãn và ẩn replacement khi `unsafe`. Field Mongoose là tùy chọn, tương thích dữ liệu cũ; không cần migration collection/index. |
| P2 | References chỉ được gắn ở nhánh `confirmed`; verdict correction và relevance của reference bị trộn vào một quyết định. | Xác minh references độc lập theo đúng `entryId`, `version`, `verdict: relevant`. References hợp lệ có thể được giữ cùng correction `unverified`; không gắn references cho correction `revised`, `rejected` hoặc `unsafe`. Reference sai identity/version hoặc không relevant không được lưu. |
| P2 | Log trước đây không đủ chi tiết để theo dõi `errorCode`, correction hoặc reference qua từng feedback. | Thêm log theo `requestId` và `feedbackId` xuyên suốt các stage, kèm rejection/reference reason codes, provider/model, usage, latency và các bộ đếm. Nội dung câu chỉ log khi `NODE_ENV=development` **và** `WRITING_AI_DEBUG_CONTENT=true`. Không log toàn bài, raw payload hoặc API key. |
| P2 | Chưa có automated test chứng minh provider thật trong gateway chọn route độc lập khi hai assessment chạy đồng thời. | Thêm test gọi `createAIProvider` với `fetch` mock: xác nhận hai request đồng thời chọn model riêng và preferred-provider failure fallback sang provider free-tier đã cấu hình. Không gọi mạng/provider thật. |
| P3 | Không thể xác định nguồn `errorCode: null` trong trace cũ. | Log giá trị qua Detection → Normalization → Validation → Consolidation → Retrieval → Verification → Final. Khi revision cùng category nhưng verifier không trả code, giữ code taxonomy hợp lệ ban đầu; nếu category đổi và không có code hợp lệ mới thì để trống, không đoán. |

#### Phạm vi audit provider

Writing gọi `lib/ai/provider.ts`; `lib/ai/core/gateway.ts` chỉ có khai báo `aiGateway` và không được Writing sử dụng. Cross-model verification hiện tạo environment object riêng cho request, không sửa `process.env`. Test provider mock xác nhận routing song song và fallback, nhưng **không** xác nhận quota/tính hợp lệ của credential trên tài khoản thật.

### Kiến trúc trước / sau

**Trước:** một lần Detection và tối đa một lần batched Verification; các bước normalize/validate nghiêm ngặt; metadata/vector retrieval bổ sung knowledge; aggregate logs theo request. Verdict `uncertain` giữ correction nhưng không thể hiện trạng thái; scope của correction phụ thuộc nhiều vào phản hồi LLM; retrieval/reference counts không cho biết chính xác lý do từng feedback mất citation.

**Sau:** giữ nguyên số lần gọi LLM và thứ tự pipeline. Mỗi raw feedback nhận trace ID ổn định từ lúc Detection; khi hợp lệ, ID đó trở thành `feedbackId` dùng ở các stage tiếp theo. Retrieval ghi số metadata/vector reference và status theo từng feedback. Verification ghi verdict, reason code, revision và kết quả kiểm tra scope. Feedback `uncertain` hoặc verifier unavailable vẫn được giữ dưới trạng thái `unverified` nếu scope an toàn; scope không an toàn giữ cảnh báo nhưng ẩn replacement. Không có KB/reference không phải lý do để loại feedback.

### Contract, normalization và rejection

- Detection contract sentence-aware hiện có tiếp tục yêu cầu `sentenceId`, quote, occurrence, category, replacement hoặc fields riêng cho `style_suggestion`/`prompt_requirement`; input vẫn gồm toàn văn, câu đã tách, taxonomy và coverage.
- Normalization tiếp tục chuẩn hóa kind/category aliases, enum casing, explanation, errorCode theo taxonomy, và resolve quote/occurrence/anchor trên nguyên văn. Không sửa source text hoặc tự tạo quote/replacement. Sentence ID sai, quote không khớp hoặc occurrence mơ hồ tiếp tục bị loại theo Strict Validation.
- Rejection codes hiện có gồm `MALFORMED_FEEDBACK`, `UNKNOWN_KIND`, `INVALID_FIELD_TYPE`, `FIELD_TOO_LONG`, `MISSING_EXPLANATION`, `INVALID_SENTENCE_ID`, `QUOTE_NOT_FOUND`, `AMBIGUOUS_OCCURRENCE`, `INVALID_OCCURRENCE`, `MISSING_QUOTE`, `INVALID_CATEGORY`, `MISSING_REPLACEMENT`, `INVALID_REPLACEMENT`, `INVALID_SEVERITY`, `INVALID_CRITERION`, `MISSING_SUGGESTION`, `UNEXPECTED_FIELD`.
- Scope diagnostics gồm `MISSING_CORRECTION_ANCHOR`, `CORRECTION_ANCHOR_MISMATCH`, `CORRECTION_CONTEXT_CHANGED`, `WHOLE_SENTENCE_CONTEXT_LOSS`, `CORRECTION_ANCHOR_CONTEXT_LOSS`. Kiểm tra token LCS chỉ là guard bảo toàn scope, không phải grammar parser hay bằng chứng ngữ nghĩa.
- Reference diagnostics phân biệt `REFERENCE_NOT_CITED`, `REFERENCE_VERDICT_MISSING`, `ENTRY_ID_MISMATCH`, `VERSION_MISMATCH`, `HALLUCINATED_ENTRY_ID`, `HALLUCINATED_VERSION`, `REFERENCE_IRRELEVANT`, `VERIFICATION_MISSING` và `VERIFICATION_SENTENCE_MISMATCH`.
- `rejected` chỉ được xử lý khi có reason code được cho phép, reason cụ thể và evidence quote thực sự tồn tại trong câu, chứa anchor. `NO_KB_REFERENCE` không thuộc tập reason hợp lệ và không thể tự làm feedback bị loại. Reason code do LLM trả về không được xem là bằng chứng độc lập.

### Files thay đổi trong lần triển khai này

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

### Regression test results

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

### Token, latency và kiểm thử live

- LLM calls mặc định không tăng: tối đa **1 Detection + 1 batched Verification** như trước. Không đổi prompt contract trong lần sửa này, không thêm provider hoặc paid path; chi phí token dự kiến tăng **0**.
- Scope check là local; chỉ dùng token-LCS cho anchor rộng/toàn câu. Với giới hạn bài 6.000 ký tự, bộ nhớ LCS dùng hai hàng; độ trễ thực tế chưa benchmark trên production. Stage logs mới ghi latency/usage thực tế nếu provider cung cấp.
- **Live provider A–F: NOT RUN.** Không xác thực được quota free-tier của tài khoản; không gọi live LLM và không dùng mocked test để kết luận detector thực tế tìm đủ ba lỗi.
- **NLP local POC: NOT RUN.** Máy có Python 3.9.6 nhưng thiếu `spacy`, `stanza`, `language-tool-python`; Java executable tồn tại nhưng không có Java Runtime; `languagetool` CLI cũng không có. Không cài package/model, không giả lập kết quả NLP. Chưa tích hợp LanguageTool.

### Giới hạn còn lại

1. Detection vẫn là xác suất của pre-trained LLM. Chỉ live provider test trên cùng input/request mới xác nhận liệu `I has`, `She go`, `eatting` được phát hiện đủ.
2. `verified` nghĩa là verifier LLM xác nhận và backend scope guard vượt qua; không phải chứng minh hình thức về ngữ pháp. Scope guard bảo vệ nội dung bị cắt/anchor quá rộng, nhưng không phát hiện mọi lỗi ngữ nghĩa của replacement ngắn, ví dụ lựa chọn giữa participle/adverb tùy ngữ cảnh.
3. Heuristic LCS có thể gắn `unsafe` cho một số rewrite câu rộng hợp lệ; cần live review và NLP POC trước khi cân nhắc nới guard.
4. Khi revision đổi category nhưng không có errorCode hợp lệ mới, `errorCode` vẫn `null`; metadata lookup có thể bị skip. Vector retrieval và feedback vẫn chạy độc lập. Log mới xác định được chính xác stage làm mất code trong request kế tiếp.
5. Root cause của request incident cũ vẫn **UNVERIFIED** vì log lịch sử không có trace per-feedback đủ chi tiết.

### Rollback

- Khi cần ngừng ghi nội dung debug, bỏ `WRITING_AI_DEBUG_CONTENT` hoặc đặt giá trị khác `true`; nội dung chỉ được log khi đồng thời ở development.
- Rollback code bằng revert commit triển khai này, không dùng `git checkout`/`reset` trên toàn bộ worktree vì repository đang chứa các thay đổi Writing khác từ trước.
- Trường `verificationStatus` là optional và dữ liệu cũ không cần migrate. Nếu rollback UI/schema, không xóa dữ liệu feedback đã persisted; field không còn được đọc sẽ được xem như metadata dư, không ảnh hưởng anchor/revision.
- Không cần rollback MongoDB index, embedding model, vector threshold hay provider configuration; các phần đó không thay đổi.

---

<a id="source-writing-flow-audit-md"></a>

## Kiểm tra luồng Writing

**Tài liệu nguồn:** `WRITING-FLOW-AUDIT.md`


Ngày kiểm tra: 02-12-2026

Tài liệu này mô tả luồng theo mã nguồn trong workspace, không khẳng định môi trường production đã cấu hình MongoDB, AI hoặc vector index.

### Luồng hiện tại

#### Học viên

1. `/skills/writing` hiển thị đề đã xuất bản qua `WritingCatalog`.
2. API `GET /api/skills/writing` yêu cầu đăng nhập, trả danh sách phân trang chỉ gồm đề `published`.
3. Mở một đề tại `/skills/writing/[id]`. Trang chi tiết tải prompt, bài nộp mới nhất theo phiên bản và bản nháp đang lưu; lượt mở được ghi duy nhất cho mỗi tài khoản và đề.
4. Học viên soạn bài trong Tiptap editor dùng chung với màn hình đăng bài admin. Bản nháp gồm nội dung HTML và text được tự lưu qua API với debounce 650 ms, kiểm tra revision và cảnh báo khi rời trang lúc chưa lưu.
5. Khi nộp, server làm sạch HTML theo allowlist, lưu định dạng cùng bài viết, nhưng chỉ dùng text thuần để chấm và tạo anchor phản hồi.
6. Bộ đánh giá tạo tối đa sáu nhận xét, xác minh trích dẫn khớp nguyên văn với bài, kiểm tra tiêu chí/số từ, rồi tìm các quy tắc Writing có embedding để bổ sung dẫn chiếu đã xác thực. Kết quả được lưu cùng trạng thái `processing`, `completed` hoặc `failed`; cùng request ID có thể dùng để thử lại khi đánh giá thất bại.

#### Quản trị

1. Admin mở `/admin/skills?tab=writing`. Tab dùng `WritingAdmin` để tải DOCX, xem trước và lưu đề nháp.
2. DOCX được giới hạn 4 MB, giải nén và đọc `word/document.xml`, sau đó phân tích tiêu đề, đề bài, bài mẫu và nhận xét theo định dạng Writing. Lưu lại cùng nội dung sẽ không tạo trùng bản nháp.
3. Admin chỉnh đề, bài mẫu, xuất bản/gỡ xuất bản theo version. Chỉ đề đã xuất bản xuất hiện trong catalog học viên.
4. Nhận xét trong tệp có thể được duyệt thành quy tắc. Quy tắc lưu vào collection dùng chung `knowledge_entries`, có vector embedding; công cụ tìm thử và luồng chấm bài lấy tối đa ba quy tắc phù hợp từ Atlas Vector Search.
5. Tab Học liệu đã duyệt có `WritingRulesPanel` để xem/chỉnh quy tắc và thử truy xuất. API riêng hỗ trợ lập lại embedding cho quy tắc đã duyệt.

### File thuộc luồng Writing và mục đích

#### Trang và giao diện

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

#### API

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

#### Xử lý Writing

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

#### Schema, kiểm thử và cấu hình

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

### Sửa lỗi trong lượt này

- Dùng `data` theo `AxiosRequestConfig` thay vì `body`; gửi DOCX dưới dạng binary với MIME type DOCX.
- Sửa import component sang đúng casing của `writingTrainingreview.tsx` và sửa import HTTP helper sang `lib/http.ts`.
- Nối trang catalog học viên, thêm route trang chi tiết đề, và thay placeholder tab admin Writing bằng giao diện quản trị đã có.
- Sửa liên kết từ bảng quy tắc về tab Writing thực tế (`/admin/skills?tab=writing`).
- Khai báo `saxes` trực tiếp vì DOCX reader import package này nhưng trước đó package chưa được cài trực tiếp.

#### File được sửa trong lượt này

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

### Nếu muốn tối ưu flow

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

### Kiểm tra

- `npm run test:writing`: 9/9 test pass.
- `npm run typecheck`: pass sau khi sửa tích hợp.
- Chưa xác minh thao tác end-to-end với đăng nhập thật, MongoDB Atlas, AI provider hoặc vector index production.

---

<a id="source-writing-gar-ep-implementation-acceptance-md"></a>

## GAR-EP — Chính sách chấp nhận lời giải thích trong Writing

**Tài liệu nguồn:** `WRITING-GAR-EP-IMPLEMENTATION-ACCEPTANCE.md`


- **Loại tài liệu:** Biên bản nghiệm thu triển khai
- **Ngày:** 2026-12-14
- **Trạng thái:** Đã nghiệm thu triển khai ngoại tuyến; nghiệm thu trực tiếp trên môi trường production đang chờ
**Phạm vi:** Chấp nhận lời giải thích trong đánh giá Writing, tính toàn vẹn tham chiếu, phân giải ứng viên thích ứng và chiếu phản hồi

Trong tài liệu này, “lời giải thích” là explanation, “đề xuất sửa” là correction, “phản hồi” là feedback; các nhãn trạng thái như `grounded`, `assessed`, `unverified` và `verified` được giữ nguyên vì chúng là giá trị kỹ thuật trong hệ thống.

### 1. Quyết định nghiệm thu

Triển khai GAR-EP đáp ứng các tiêu chí nghiệm thu ngoại tuyến đã yêu cầu:

- Có thể giữ lời giải thích hữu ích trong phản hồi cho người học khi phần xử lý ngôn ngữ cục bộ không thể tự xác lập quy tắc một cách độc lập.
- Những lời giải thích này vẫn ở trạng thái **đã được AI đánh giá/chưa được xác minh độc lập** (`assessed/unverified`), không được coi là có căn cứ độc lập.
- Mâu thuẫn rõ ràng, trích dẫn câu gốc bịa đặt, khẳng định sai về câu gốc, tham chiếu mơ hồ/không liên quan, nội dung sai cấu trúc/chỉ mô tả và các lỗi toàn vẹn hiện có vẫn bị từ chối hoặc dùng phương án dự phòng an toàn hiện tại.
- Cập nhật lời giải thích từ Groq có thể được giữ qua bước phân giải ứng viên thích ứng nếu đề xuất sửa không đổi và lời giải thích vượt qua các kiểm tra toàn vẹn.
- Bước chiếu phản hồi không đánh dấu mục là `verified` nếu thống kê cho thấy lời giải thích chưa xác minh, đã dùng phương án dự phòng hoặc bị mâu thuẫn.
- Baseline GAR-EP dùng tối đa hai lượt gọi LLM logic. Bản vá tại Mục 18 cho phép thêm tối đa hai lượt sửa explanation có điều kiện, với trần tổng cộng bốn calls.

**Giới hạn nghiệm thu:** Đây là nghiệm thu triển khai ngoại tuyến, không phải nghiệm thu production. Không chạy đánh giá Gemini/Groq trực tiếp, không kiểm thử toàn trình trên trình duyệt, không triển khai production và không cập nhật phản hồi lịch sử trong MongoDB.

### 2. Phạm vi và ràng buộc

#### Nội dung thuộc phạm vi

- Tách biệt việc thiếu bằng chứng hỗ trợ với bằng chứng cho thấy explanation sai.
- Giữ prose hữu ích, phù hợp ngữ cảnh ở trạng thái assessed/unverified khi không có fact ngôn ngữ độc lập.
- Phân biệt tham chiếu lemma/thuật ngữ ngữ pháp được hỗ trợ và cụm từ phù hợp ngữ cảnh với tham chiếu bịa đặt hoặc không liên quan.
- Giữ lời giải thích Groq hợp lệ khi đề xuất sửa không đổi trong bước phân giải thích ứng.
- Chiếu trạng thái xác minh phản hồi một cách thận trọng, không thêm trường dữ liệu vào cơ sở dữ liệu.
- Bổ sung kiểm thử hồi quy tập trung, dùng nhà cung cấp mô hình giả lập.

#### Nội dung được giữ nguyên

- Kiến trúc Writing và các chính sách quyết định Detection/Correction.
- Kiểm tra anchor, tính toàn vẹn ngữ nghĩa, mâu thuẫn giữa lời giải thích và đề xuất sửa, cũng như chính sách lựa chọn đề xuất sửa.
- Ngân sách lượt gọi LLM: tối đa hai lượt cho assessment/review, cộng tối đa hai lượt sửa explanation có điều kiện theo Mục 18; trần tổng cộng là bốn calls.
- Hành vi RAG/Knowledge Base và các inventory linguistic-fact.
- MongoDB schema, feedback đã lưu và các revision lịch sử.
- Cấu hình provider, biến môi trường và thông báo fallback cho người dùng.

Không thêm mô-đun production mới. Không thêm câu mẫu correction hoặc ánh xạ từ theo benchmark vào mã production.

### 3. Nguyên nhân gốc đã xác nhận

#### 3.1 Thiếu bằng chứng bị xem như bằng chứng nội dung sai

Trước đây, `inspectExplanation` ánh xạ mọi tham chiếu được đánh dấu mơ hồ, không liên quan hoặc không hỗ trợ thành `unbound_quoted_form`. `finalizeExplanations` xem mã này là lỗi của lời giải thích; nếu không thể khôi phục bằng quy tắc có cấu trúc hoặc lời giải thích ban đầu, hệ thống thay nội dung bằng thông báo không khả dụng hiện có.

Chính sách này đã gộp hai tình huống khác nhau:

1. Một khẳng định sai rõ ràng hoặc không an toàn.
2. Một lời giải thích có thể hợp lý nhưng quy tắc ngữ pháp chưa được các quy tắc cục bộ xác minh độc lập.

Không nên kết luận tình huống thứ hai là sai chỉ vì bộ phân giải sự kiện ngôn ngữ cục bộ không nhận diện được.

#### 3.2 Nhánh `unverified` hẹp hơn mục đích ban đầu

Bộ hoàn tất vốn đã có nhánh giữ lời giải thích ở trạng thái unverified, nhưng chỉ đi vào nhánh đó khi lời giải thích không có mã lỗi. Thuật ngữ, lemma hoặc cụm từ theo ngữ cảnh hợp lệ nhưng kích hoạt `unbound_quoted_form` không đi tới nhánh này và có thể bị thay bằng phương án dự phòng chung.

#### 3.3 Adaptive resolution có thể loại prose Groq mới

Với đề xuất sửa không đổi, bước phân giải ứng viên trước đây giữ lời giải thích ban đầu nếu lời giải thích review mới khác đi nhưng `resolveLinguisticFact` không nhận diện quy tắc ngữ pháp đó. Vì vậy, phạm vi bao phủ ngôn ngữ cục bộ trở thành điều kiện để chấp nhận cập nhật lời giải thích, ngay cả khi reviewer đã đưa ra nội dung mới không mâu thuẫn.

#### 3.4 Projection có thể thể hiện mức xác minh quá cao

Trước đây, bước chiếu suy ra `verificationStatus: "verified"` chỉ từ kết quả tổng thể. Bước này không kiểm tra xem còn lời giải thích nào chưa xác minh hay không. Schema đã lưu không có trường riêng cho trạng thái xác minh lời giải thích, nên trạng thái hiện được áp dụng thận trọng cho toàn bộ mục phản hồi lỗi ngôn ngữ.

### 4. Chính sách trước và sau

| Trường hợp | Trước đây | Sau thay đổi |
|---|---|---|
| Lời giải thích có căn cứ cục bộ | Được giữ hoặc dựng lại từ bằng chứng có cấu trúc | Tiếp tục được giữ ở trạng thái có căn cứ; các kiểm tra an toàn giữ nguyên |
| Lời giải thích hữu ích nhưng không có sự kiện ngôn ngữ cục bộ | Có thể bị thay nếu tham chiếu trích dẫn tạo `unbound_quoted_form` | Được giữ ở trạng thái AI đã đánh giá/chưa xác minh khi tham chiếu và kiểm tra toàn vẹn cho phép |
| Lemma đã biết hoặc có quan hệ hình thái bề mặt được hỗ trợ | Có thể bị từ chối nếu cách trích dẫn không phải dạng bề mặt nguyên văn | Được chấp nhận là unverified khi lemma có quan hệ được hỗ trợ với dạng quan sát thấy trong câu gốc |
| Thuật ngữ ngữ pháp chưa có trong danh sách | Có thể bị từ chối như một từ trích dẫn không hỗ trợ | Thuật ngữ ngữ pháp có nhãn rõ ràng có thể được giữ dưới dạng thuật ngữ/chưa xác minh |
| Cụm từ kết hợp hoặc cụm từ theo ngữ cảnh | Yêu cầu cụm từ xuất hiện nguyên văn trong câu gốc/câu đã sửa | Có thể được giữ là chưa xác minh nếu được ghi nhãn rõ là cụm từ và có mức giao nhau đủ với ngữ cảnh nguồn/đã sửa |
| Trích dẫn nguồn bịa đặt | Bị từ chối | Tiếp tục bị từ chối |
| Khẳng định rõ ràng nhưng sai về câu gốc | Bị từ chối | Tiếp tục bị từ chối; từ xuất hiện trong câu đã sửa không chứng minh khẳng định về câu gốc |
| Tham chiếu lặp lại gây mơ hồ | Bị từ chối do mơ hồ | Tiếp tục bị từ chối do mơ hồ |
| Tham chiếu chỉ xuất hiện trong câu không liên quan | Bị từ chối do không liên quan | Tiếp tục bị từ chối do không liên quan |
| Explanation mâu thuẫn với correction được chấp nhận | Bị từ chối | Tiếp tục bị từ chối |
| Groq cập nhật lời giải thích nhưng đề xuất sửa không đổi | Có thể bị lời giải thích ban đầu ghi đè nếu không có bộ phân giải sự kiện cục bộ | Được giữ khi nội dung mới vượt qua kiểm tra toàn vẹn lời giải thích |
| Cả hai nhà cung cấp mô hình đều không đưa ra nội dung dùng được | Dùng phương án dự phòng an toàn hiện có | Tiếp tục dùng phương án dự phòng hiện có; không thêm thông báo mới |
| Lời giải thích còn chưa xác minh tại bước chiếu | Có thể nằm trong phản hồi được đánh dấu verified | Mục phản hồi giữ trạng thái assessed trừ khi thống kê xác nhận không còn nội dung chưa xác minh/dự phòng/mâu thuẫn |

### 5. Hành vi chấp nhận explanation

#### 5.1 Có căn cứ (grounded)

Lời giải thích vượt qua kiểm tra toàn vẹn hiện có và được xác lập bởi bằng chứng cục bộ được hỗ trợ tiếp tục đi qua nhánh xác lập căn cứ có cấu trúc. Đề xuất sửa và anchor vẫn chịu các bước kiểm tra hợp lệ và cổng kiểm tra ngữ nghĩa hiện tại.

#### 5.2 AI đã đánh giá, chưa xác minh độc lập

Hệ thống có thể giữ lời giải thích mà không khẳng định mã cục bộ đã chứng minh quy tắc ngữ pháp. Các trường hợp được triển khai bao gồm:

- Thuật ngữ ngữ pháp có nhãn nhưng chưa có trong danh mục thuật ngữ đóng.
- Lemma có quan hệ hình thái bề mặt hiện có và bị giới hạn, xuất hiện trong câu.
- Cụm từ kết hợp hoặc cụm từ có nhãn, với các token mang nội dung giao nhau đủ với câu nguồn hoặc câu đã sửa hợp lệ.
- Nội dung lời giải thích khác vượt qua kiểm tra toàn vẹn hiện có nhưng không có sự kiện ngôn ngữ được xác định độc lập.

Các trường hợp này không được tính là có căn cứ. Chúng tiếp tục được ghi nhận bằng thống kê lời giải thích `unverified` hiện có và khi chiếu sẽ cho phản hồi ở trạng thái `assessed`.

#### 5.3 Mâu thuẫn hoặc không hợp lệ

Các trường hợp sau tiếp tục không vượt qua kiểm tra toàn vẹn tương ứng và có thể dùng phương án dự phòng an toàn hiện tại:

- Dạng từ được trích dẫn không có trong câu nguồn nhưng được trình bày rõ là trích nguyên văn câu nguồn.
- Trích dẫn bịa đặt không thể liên kết với câu gốc, đề xuất sửa, ngữ cảnh được chấp nhận hoặc ngữ cảnh thuật ngữ/tham chiếu được nhận diện.
- Tham chiếu mơ hồ hoặc chỉ xuất hiện trong câu không liên quan.
- Lời giải thích phủ định rõ từ/cụm từ thay thế đã được chấp nhận.
- Lời giải thích sai cấu trúc, sai ngôn ngữ hoặc chỉ mô tả/không khả dụng.
- Khẳng định về lemma không được hỗ trợ nếu lemma không thể liên hệ với dạng từ quan sát được theo phạm vi hình thái học giới hạn hiện tại.

Bản triển khai không chuyển mọi tham chiếu không được hỗ trợ thành tham chiếu được chấp nhận. Cụm từ theo ngữ cảnh và thuật ngữ chỉ được giữ ở trạng thái **unverified**; tham chiếu bịa đặt/sai về câu gốc, mơ hồ, không liên quan và mâu thuẫn vẫn bị từ chối.

### 6. Các thay đổi về tính toàn vẹn tham chiếu

Bộ phân loại tham chiếu trong [`explanation-grounding.ts`](../lib/writing/llm-first/explanation-grounding.ts) hiện phân biệt các trường hợp sau:

1. **Ngữ cảnh thuật ngữ rõ ràng:** Trích dẫn đứng sau nhãn ngữ pháp như thuật ngữ, thì, thức, cấu trúc, mệnh đề hoặc quy tắc có thể được phân loại là thuật ngữ thay vì từ vắng mặt trong câu gốc. Điều này không tự xác minh quy tắc.
2. **Ngữ cảnh lemma:** Lemma được gắn nhãn rõ chỉ được chấp nhận ở trạng thái chưa xác minh khi hình thái học giới hạn hiện tại hoặc bộ sinh dạng tiếng Anh thường quy hiện có liên kết nó với một dạng từ trong đúng ngữ cảnh câu gốc. Không dùng câu đã sửa làm bằng chứng cho khẳng định về câu gốc.
3. **Cụm từ theo ngữ cảnh:** Cụm từ được ghi nhãn rõ là cụm từ kết hợp/thành ngữ/cách diễn đạt chỉ được xem là liên quan ngữ cảnh khi ít nhất một nửa token nội dung riêng biệt (dài từ ba ký tự trở lên) trùng với token trong câu gốc/câu đã sửa cục bộ. Cụm từ vẫn ở trạng thái chưa xác minh.
4. **Tham chiếu không hợp lệ:** Tham chiếu mơ hồ, không liên quan, trích dẫn bịa đặt không được hỗ trợ và khẳng định về câu gốc không có dạng từ trùng khớp tiếp tục tạo lỗi toàn vẹn.

Không thêm danh sách lemma, inventory quy tắc ngữ pháp, ánh xạ correction hoặc câu benchmark mới.

### 7. Cập nhật Groq và identity của correction

Phân giải ứng viên thích ứng vẫn xác định danh tính của đề xuất sửa theo vị trí trong câu gốc, từ/cụm từ được trích, nội dung thay thế và nhóm lỗi. Thay đổi này chỉ điều chỉnh quyết định giữ lời giải thích:

- Nếu lời giải thích được rà soát vượt qua kiểm tra hiện có và không chỉ mô tả, nó được giữ khi đề xuất sửa không đổi.
- Nếu lời giải thích sau rà soát không hợp lệ hoặc chỉ mô tả, lời giải thích ban đầu còn dùng được vẫn có thể được giữ.
- Thay đổi chính sách lời giải thích này không thêm, xóa, đổi anchor hoặc thay đổi lựa chọn chỉnh sửa.

Kiểm thử hồi quy xác nhận chính xác vị trí bắt đầu/kết thúc trong câu gốc, từ/cụm từ được trích, nội dung thay thế, nhóm lỗi, câu sau khi sửa, giới hạn hai lượt gọi và lời giải thích do Groq cung cấp.

### 8. Bước chiếu dữ liệu và ý nghĩa trạng thái

`verificationStatus` hiện có được gắn vào toàn bộ mục phản hồi lỗi ngôn ngữ; schema không có trường riêng cho trạng thái lời giải thích. Phạm vi này được ghi rõ trong [`types.ts`](../lib/writing/types.ts).

Projection trong [`projection.ts`](../lib/writing/llm-first/projection.ts) chỉ đánh dấu item là `verified` khi:

- outcome tổng thể là `reviewed`;
- có thống kê explanation;
- số lượng fallback, unverified và contradicted của explanation đều bằng 0; và
- quyết định không phải là validation abstention tường minh.

Nếu không thỏa các điều kiện trên, item giữ trạng thái `assessed`. Vì thống kê được tổng hợp theo assessment chứ không theo từng correction, chỉ cần một explanation unverified thì toàn bộ language-feedback item được projection trong assessment đó sẽ bị hạ trạng thái một cách thận trọng. Điều này tránh hàm ý rằng explanation unverified đã được xác minh độc lập mà không đổi MongoDB schema.

Chuỗi `EXPLANATION_UNAVAILABLE` hiện tại không thay đổi. Projection vẫn có thể chuẩn hóa nội dung chỉ-mô-tả về đúng giá trị hiện có đó; không thêm fallback message mới.

### 9. Các file đã sửa

| File | Thay đổi |
|---|---|
| [`lib/writing/llm-first/explanation-grounding.ts`](../lib/writing/llm-first/explanation-grounding.ts) | Phân biệt tham chiếu terminology/lemma/cụm từ theo ngữ cảnh với tham chiếu sai rõ ràng; giữ tham chiếu theo ngữ cảnh được hỗ trợ ở trạng thái unverified. |
| [`lib/writing/llm-first/candidate-resolution.ts`](../lib/writing/llm-first/candidate-resolution.ts) | Không còn hoàn nguyên explanation review hợp lệ chỉ vì local linguistic fact resolver không nhận diện quy tắc đó. |
| [`lib/writing/llm-first/projection.ts`](../lib/writing/llm-first/projection.ts) | Yêu cầu thống kê explanation xác nhận không còn bất định chưa xử lý trước khi đánh dấu toàn bộ item là verified. |
| [`lib/writing/types.ts`](../lib/writing/types.ts) | Ghi rõ ngữ nghĩa `verificationStatus` áp dụng cho toàn feedback item. |
| [`tests/writing-llm-first.test.ts`](../tests/writing-llm-first.test.ts) | Thêm mười EP regression test tập trung, cập nhật kiểm thử chính sách collocation và siết kỳ vọng trạng thái projection. |

Không sửa schema, provider, route, Detection, Correction, RAG hoặc file môi trường cho GAR-EP.

### 10. Regression test

Đã thêm mười ca `EP-*` sử dụng fixture câu mới:

| Test | Hành vi nghiệm thu |
|---|---|
| EP-01 | Explanation mood tiếng Pháp được grounding độc lập và vẫn ở trạng thái grounded. |
| EP-02 | Prose collocation hữu ích, phù hợp ngữ cảnh được giữ là unverified dù không có linguistic fact cục bộ. |
| EP-03 | Lemma tiếng Anh có dạng bề mặt được hỗ trợ và terminology ngữ pháp hiện có được giữ là unverified thay vì fallback. |
| EP-04 | Thuật ngữ ngữ pháp lạ nhưng được gắn nhãn rõ được giữ là unverified. |
| EP-05 | Trích dẫn bịa đặt được trình bày là nội dung câu nguồn bị từ chối. |
| EP-06 | Khẳng định rõ ràng nhưng sai về dạng từ trong câu nguồn bị từ chối. |
| EP-07 | Explanation mâu thuẫn rõ với correction bị từ chối và được tính là contradicted. |
| EP-08 | Explanation Groq vẫn được giữ qua adaptive candidate resolution khi correction không đổi, tối đa hai calls. |
| EP-09 | Projection trả `assessed`, không phải `verified`, khi thống kê explanation có nội dung unverified. |
| EP-10 | Explanation unavailable hiện có vẫn được dùng nếu cả hai provider không cung cấp prose dùng được; correction và anchor không đổi. |

Coverage bổ sung được giữ nguyên:

- Kiểm thử từ tự tạo không được chấp nhận (`ER03`).
- Kiểm thử tiền tố tường minh phải quan sát được (`ER04`).
- Kiểm thử âm tính hiện có cho khẳng định về câu nguồn (`P4`).
- Các test về tham chiếu mơ hồ, tham chiếu không liên quan, sai ngôn ngữ, mâu thuẫn correction, anchor chính xác, semantic safety và giới hạn review calls.
- Kỳ vọng của test collocation cũ được cập nhật theo policy mới: collocation liên quan được giữ là unverified; việc này không thay đổi test âm tính về trích dẫn bịa hoặc khẳng định sai về nguồn.

### 11. Bằng chứng validation

Các lệnh sau được chạy offline sau những thay đổi implementation cuối cùng:

| Lệnh | Kết quả thực tế |
|---|---|
| `npm run typecheck` | **PASS**, exit code 0 |
| `npm run test:writing` | **PASS — 386/386**, 0 lỗi ở lần xác thực mới nhất |
| `node --experimental-strip-types --test tests/gar-provider-cooldown.test.mjs` | **PASS — 3/3**, 0 lỗi |
| `node --conditions=react-server --import tsx --test tests/writing-benchmark*.test.ts` | **PASS — 28/28**, 0 lỗi |
| `git diff --check` | **PASS**, exit code 0 |
| `git diff --cached --check` | **PASS**, exit code 0 |

Tại thời điểm nghiệm thu GAR-EP ban đầu, Writing đạt 379/379 (tăng mười test so với baseline 369). Các bản vá theo dõi về độ ổn định và chính sách explanation đã bổ sung regression case tập trung; lần chạy mới nhất đạt 386/386. Tổng số test pass ở lần xác thực mới nhất là 417 (386 Writing + 3 provider cooldown + 28 benchmark). Typecheck và diff checks là validation bổ sung, không tính là test case.

Lệnh provider cooldown phát cảnh báo Node `MODULE_TYPELESS_PACKAGE_JSON` hiện có; cả ba test đều pass. Benchmark có in một số verdict fixture dự kiến (ví dụ `MISSED_ALL` ở một vài fixture kiểm soát); toàn bộ test suite benchmark vẫn pass 28/28.

### 12. Bảng nghiệm thu

| Yêu cầu | Kết quả | Bằng chứng |
|---|---|---|
| EP-01: grounded / AI-assessed-unverified / contradicted-invalid được phân biệt | **PASS offline** | EP-01, EP-02, EP-07 và explanation statistics |
| EP-02: phân biệt các loại reference integrity | **PASS offline** | EP-03 đến EP-06; giữ các test âm tính cho reference mơ hồ/không liên quan/bịa đặt |
| EP-03: giữ Groq update khi correction không đổi | **PASS offline** | EP-08 xác nhận nội dung, identity, anchor và tối đa hai calls |
| EP-04: projection không phóng đại trạng thái của explanation unverified | **PASS offline** | EP-09 và ngữ nghĩa trạng thái tổng hợp đã được ghi rõ |
| EP-05: coverage regression test bắt buộc | **PASS offline** | Mười EP test cùng các test âm tính được giữ lại |
| Baseline assessment/review tối đa hai logical calls | **PASS trong regression mock** | EP-08 và EP-10; conditional repair được bổ sung riêng tại Mục 18 |
| Tổng tối đa bốn logical calls khi cần repair | **PASS offline** | FQ4 xác nhận review hai calls cộng tối đa hai lượt repair |
| Không đổi schema/cập nhật dữ liệu lịch sử | **PASS theo phạm vi thay đổi** | Không sửa model/schema hoặc migration persistence |
| Không gọi provider live | **PASS theo quy trình** | Mọi provider interaction trong test đều được mock |
| Nghiệm thu Writing production/live | **CHƯA CHẠY** | Cần một đợt live acceptance có kiểm soát và được phê duyệt riêng |

### 13. Hạn chế và rủi ro còn lại

1. **AI-assessed không đồng nghĩa với đúng.** Explanation có vẻ hữu ích vẫn có thể sai nếu cả model reviewer lẫn kiểm tra mâu thuẫn cục bộ đều không phát hiện lỗi. Trạng thái vẫn là assessed/unverified để không phóng đại mức độ chắc chắn.
2. **Nhãn terminology dùng heuristic.** Một thuật ngữ bịa đặt được đặt trong ngữ cảnh ngữ pháp thuyết phục vẫn có thể được giữ là unverified; nó không được đánh dấu grounded.
3. **Mức giao nhau của cụm từ chỉ cho biết liên quan, không chứng minh quy tắc.** Ngưỡng overlap giúp hạn chế tham chiếu không liên quan nhưng không thể xác lập một collocation đúng.
4. **Lemma vẫn bị giới hạn phạm vi.** Không thêm lexical list; dạng bất quy tắc hoặc hiếm mà morphology hiện tại không hỗ trợ vẫn có thể bị từ chối.
5. **Trạng thái được tổng hợp theo assessment.** Vì `explanationStats` là thống kê tổng hợp, một explanation unverified khiến toàn bộ language feedback trong assessment đó ở trạng thái `assessed`.
6. **Revision cũ được giữ nguyên.** Feedback MongoDB cũ chứa fallback trước đây không được xử lý lại bởi implementation này.
7. **Chất lượng provider chưa được xác minh live.** Mock test chứng minh pipeline với response được cung cấp, không chứng minh Groq/Gemini live luôn tạo explanation tốt hơn.
8. **Chưa nghiệm thu UI/browser.** Tài liệu này chỉ ghi kết quả test backend/projection.

### 14. Danh sách kiểm tra live acceptance (chưa thực hiện)

Trước khi tuyên bố nghiệm thu production:

- Dùng tài khoản test được phê duyệt và bài Writing có cấu trúc tiếng Anh/Pháp thông thường lẫn chưa từng gặp.
- Xác nhận tối đa bốn logical calls: assessment/review và tối đa hai lượt repair có điều kiện; diagnostics chỉ chứa metadata an toàn.
- Xác nhận Groq rewrite phù hợp ngữ cảnh còn tồn tại sau projection và hiển thị ở trạng thái assessed khi chưa được grounding độc lập.
- Xác nhận trích dẫn nguồn bịa, khẳng định sai về nguồn, tham chiếu không liên quan/mơ hồ và mâu thuẫn correction vẫn dùng fallback.
- Dùng submission/revision mới khi kiểm tra code đã thay đổi; feedback lịch sử không tự động được đánh giá lại.
- Xác nhận anchor/replacement phía người học không đổi khi chỉ cập nhật explanation.
- Ghi request/revision identifiers và trạng thái explanation cuối cùng nhưng không ghi bài làm, secret hoặc raw provider payload.

Báo cáo này không cho phép gọi provider live, ghi dữ liệu production, cập nhật feedback lịch sử hoặc truy cập file môi trường.

### 15. Rollback và kiểm soát thay đổi

- Không tạo commit hoặc push.
- Workspace đã có các thay đổi chưa commit khác trước implementation này; không revert toàn bộ file hoặc reset working tree.
- Nếu được phê duyệt rollback, chỉ hoàn nguyên các hunk GAR-EP trong năm file tại Mục 9 và giữ nguyên các thay đổi có sẵn khác.
- Không xóa feedback lịch sử hoặc sửa dữ liệu MongoDB trong quá trình rollback.

### 16. Trạng thái cuối

**GAR-EP — Nghiệm thu triển khai offline: PASS.**

**Nghiệm thu production/provider live: ĐANG CHỜ.**

### 17. Bản vá theo dõi: giảm fallback cho hòa hợp chủ-vị và bổ ngữ động từ

Sau khi tái hiện việc explanation bị fallback ở các dạng như `gets → get`, `goes → go` và `read → reading`, bản vá ngoại tuyến mở rộng việc grounding bằng các quan hệ hình thái/ngữ cảnh có thể tái sử dụng:

- Với động từ hiện tại đơn theo quy tắc, nhận diện dạng thêm `-s/-es` dựa trên dạng bề mặt, rồi kiểm tra đại từ chủ ngữ rõ ràng (`I/you/we/they` hoặc `he/she/it`). Hỗ trợ trường hợp cùng chủ ngữ được dùng chung qua động từ nối bằng `and`, `but` hoặc `or`.
- Với các động từ bổ ngữ đã nằm trong phạm vi nhận diện hiện có, cho phép quote ở dạng động từ nguyên mẫu trần hoặc `to`-infinitive; kiểm tra governor ngay trước quote để nhận diện mẫu `enjoy + V-ing`.
- Nếu explanation có quote không được ràng buộc nhưng correction và ngữ cảnh được grounding độc lập, chỉ thay explanation bằng nội dung đã grounding đó. Khẳng định sai rằng một dạng cụ thể có trong câu nguồn, tham chiếu không liên quan/mơ hồ và mâu thuẫn với correction vẫn không được chấp nhận.
- Nếu explanation có một quote chưa xác minh độc lập nhưng có ít nhất một tham chiếu gắn với câu nguồn, correction hoặc thuật ngữ được nhận diện, cho phép giữ nguyên ở trạng thái `assessed/unverified`. Không áp dụng cho nội dung chỉ mô tả, khẳng định sai về câu nguồn, tham chiếu mơ hồ/không liên quan, mâu thuẫn, hoặc explanation không có nội dung gắn với correction; không nâng trạng thái thành `verified`.
- Không thêm danh sách benchmark sentence hoặc bảng ánh xạ từ-correction; không đổi selection/correction, schema, provider, RAG hoặc giới hạn hai logical calls.

Regression coverage mới dùng câu kiểm thử riêng: động từ theo chủ ngữ trực tiếp và chủ ngữ dùng chung qua liên từ; `enjoy + bare verb`; quote chưa xác minh nhưng explanation gắn với correction được giữ là `assessed`; quote giả nhưng correction có thể grounding độc lập; khẳng định sai về dạng trong câu nguồn; và trường hợp không provider nào có prose dùng được vẫn hiển thị trạng thái unavailable. Các kiểm tra đồng thời xác nhận correction, anchor/replacement/category không đổi khi chỉ xử lý explanation.

Tại thời điểm bản vá Mục 17, xác thực đạt `npm run typecheck` PASS; Writing 386/386; provider cooldown 3/3; benchmark regression 28/28; `git diff --check` và `git diff --cached --check` PASS. Ngân sách hai logical calls tại thời điểm đó được thay đổi có kiểm soát ở Mục 18. Không gọi Gemini/Groq trực tiếp. Kết quả offline không chứng minh độ bao phủ phổ quát của ngữ pháp hoặc tính ổn định của provider live.

### 18. Bản vá: sửa explanation fallback trước khi projection

#### Thay đổi hành vi

Khi assessment/review kết thúc mà còn explanation fallback, pipeline production thực hiện tối đa hai lượt repair explanation trước khi chiếu feedback cho người học:

- Chỉ chạy khi `explanationStats.fallback` còn lớn hơn 0, còn correction có fallback tương ứng và ngân sách chưa đạt bốn logical calls. Không gọi thêm provider khi explanation đã được giải quyết.
- Mỗi lượt gửi một request gộp cho các correction còn fallback, dùng provider khác với provider gần nhất. Request chứa câu gốc, corrected text, ngôn ngữ, CEFR, correction identity/anchor, replacement và mã cảnh báo validation; không gửi lại prose bị từ chối.
- Repair prompt yêu cầu lý do chính xác theo câu cụ thể; với cấu trúc phối hợp/so sánh, mô tả quan hệ song song tại chỗ và tránh khái quát quá mức thành quy tắc tuyệt đối về từ nối hoặc loại từ.
- Chỉ chấp nhận response explanation-only với `correctionId` hợp lệ. Sau đó chạy lại final explanation validation và xác nhận số lượng correction, anchor, quote, replacement và category không đổi.
- Explanation mới phải vượt qua các integrity checks hiện có. Kết quả được giữ ở trạng thái phù hợp (`grounded` hoặc `assessed/unverified`); không được nâng thành `verified` chỉ vì provider repair tạo ra prose.
- Nếu lượt repair đầu lỗi, không trả explanation, hoặc explanation vẫn không an toàn, lượt repair thứ hai thử provider còn lại. Nếu cả hai lượt không tạo được explanation đạt validation, giữ nguyên fallback hiện có. Không thêm thông báo fallback mới và không retry vô hạn.
- Review thường dùng hai calls; khi vẫn còn fallback có thể dùng thêm tối đa hai calls repair. Direct mode có thể dùng tổng cộng tối đa ba calls nếu cần cả hai lượt repair. Trần tuyệt đối là bốn logical calls cho một assessment.
- Repair chạy trước `finalDiagnostic` và `projectLFA`; vì vậy quyết định cuối cùng, thống kê explanation và trạng thái projection phản ánh kết quả repair.
- Không đổi correction selection, cấu hình provider, schema MongoDB, RAG/Knowledge Base, hay feedback đã lưu. Không gọi provider live trong validation.

#### Kiểm thử và validation mới nhất

Regression tests bao phủ lượt repair thứ ba chưa đạt rồi lượt thứ tư thành công, giữ nguyên fallback khi cả hai lượt repair lỗi, không đổi correction/anchor, trạng thái explanation không bị phóng đại, dừng ở trần bốn calls, và không tiêu tốn repair call khi không còn fallback. Các assertion fallback cũ được ràng buộc với `EXPLANATION_UNAVAILABLE` đang được export thay vì lặp lại một literal đã lỗi thời.

Kết quả validation offline sau bản vá:

| Lệnh | Kết quả |
|---|---|
| `npm run typecheck` | **PASS**, exit code 0 |
| `npm run test:writing` | **PASS — 390/390**, 0 lỗi |
| `node --experimental-strip-types --test tests/gar-provider-cooldown.test.mjs` | **PASS — 3/3**, 0 lỗi |
| `node --conditions=react-server --import tsx --test tests/writing-benchmark*.test.ts` | **PASS — 28/28**, 0 lỗi |
| FQ4 focused repair tests | **PASS — 4/4**, 0 lỗi |
| `git diff --check` và `git diff --cached --check` | **PASS**, exit code 0 |

Tổng cộng 421 test offline pass ở lần validation này (390 Writing + 3 provider cooldown + 28 benchmark). Các test offline không gọi Gemini/Groq. Kiểm tra provider trực tiếp riêng được ghi tại Mục 19; chưa có production acceptance hoặc browser acceptance. Repair làm tăng độ trễ khi được kích hoạt; nếu cả hai lượt repair không giải quyết được vấn đề, người học vẫn nhận fallback an toàn hiện có.

### 19. Kiểm tra repair trực tiếp với đoạn văn người dùng cung cấp

Đã chạy riêng `repairFinalExplanationFallbacks` với đúng đoạn văn người dùng gửi, sau khi dựng một `Result` đầu vào giả lập có hai calls assessment/review đã hoàn thành và ba correction đang ở fallback. Đây là provider-backed repair-only test, không phải toàn bộ Writing assessment qua API/UI; không ghi MongoDB.

- Lượt repair thứ ba gọi Gemini nhưng response không qua schema validation (`AI_SCHEMA_INVALID`).
- Lượt repair thứ tư chuyển sang Groq; response qua final explanation validation, không thay đổi corrections/anchors và đưa `remainingFallbacks` về 0.
- Ba corrections được kiểm tra là `being consistent → consistency`, lần xuất hiện thứ hai của `practicing → practice`, và `to memorize → memorizing`.
- Explanation sau repair vẫn là nội dung do AI cung cấp, chưa được xác minh độc lập. Trong response có cách diễn đạt khái quát về `both`; vì vậy kết quả này chứng minh cơ chế có thể phục hồi fallback sau lỗi schema ở call thứ ba, nhưng không chứng minh chất lượng sư phạm hoàn hảo.

Sau lần chạy trực tiếp này, repair prompt được làm rõ thêm để tránh khái quát hóa quy tắc khi giải thích cấu trúc phối hợp/so sánh. Lần gọi live nói trên không chạy lại với prompt được cập nhật.

Không kiểm tra lần gọi primary/review với provider live, trạng thái MongoDB, hoặc render trên web. Kết quả không chứng minh bản sửa đã được deploy; môi trường local/deployed cần chạy đúng build mới để có trần bốn calls.

### 20. Chẩn đoán raw provider output khi bỏ qua explanation acceptance

Theo yêu cầu kiểm tra model trả lời gì, chạy một harness tạm thời dùng cùng repair prompt/payload nhưng validator của repair bị bỏ qua khi thu raw JSON. Không sửa source production, không chiếu raw output ra UI và không ghi MongoDB.

- Gemini ở lượt repair thứ ba gặp `AI_HTTP_503` trong cả hai provider attempts nội bộ; harness sau đó chuyển sang Groq ở lượt logical thứ tư.
- Groq trả JSON đủ ba explanation. Nội dung tập trung vào: dùng `consistency` để song song với `patience`; giữ dạng động từ nguyên mẫu `practice` song song với `join`; và dùng `memorizing` trong phép so sánh hành động.
- Đây chỉ là raw provider output. Nó chưa qua final explanation acceptance, không được xem là đã xác minh độc lập và không được hiển thị trực tiếp cho học viên. Production fallback/integrity gates vẫn được giữ nguyên.

Ghi chú: câu cuối mô tả trạng thái tại thời điểm chẩn đoán raw; policy production sau đó được nới có giới hạn tại Mục 21. Raw output vẫn không được đưa thẳng ra UI.

### 21. Nới điều kiện giữ explanation không mâu thuẫn

Để tránh fallback chỉ vì một trích dẫn chưa thể grounding độc lập, production hiện giữ explanation tiếng Việt có cấu trúc hợp lệ ở trạng thái `assessed/unverified` khi:

- Explanation không phải nội dung trống/generic fallback, không vượt giới hạn cấu trúc và không có dấu hiệu sai ngôn ngữ.
- Các vấn đề còn lại chỉ là quote chưa được liên kết chắc chắn (`unbound_quoted_form`); explanation vẫn phải có ít nhất một tham chiếu liên quan trực tiếp đến câu nguồn, correction/replacement hoặc thuật ngữ được nhận diện.
- Reference mơ hồ/không liên quan không tự nó gây fallback nếu explanation còn một tham chiếu liên quan; chúng không được xem là bằng chứng grounding.

Fallback vẫn được giữ cho khẳng định tường minh sai về câu nguồn, explanation mâu thuẫn với correction, thuật ngữ bị nhận diện là mâu thuẫn, sai ngôn ngữ, response không hợp lệ/rỗng hoặc explanation không có tham chiếu liên quan nào. Các điều kiện này giữ cho phần nới không biến thành hiển thị mọi raw prose.

Đây là mức tin cậy thấp hơn có chủ đích: explanation được hiển thị là AI-assessed/unverified, không được gọi là verified. Heuristic vẫn có thể bỏ sót một explanation sai nhưng không tạo mâu thuẫn rõ; vì vậy policy giảm false positive của fallback nhưng không bảo đảm explanation luôn đúng. Không có provider live call sau thay đổi policy này.

Kiểm thử điều chỉnh: quote mơ hồ nhưng explanation vẫn gắn với correction được giữ unverified; ví dụ không liên quan đơn độc và khẳng định sai về câu nguồn vẫn fallback; ví dụ minh họa không grounding độc lập được giữ unverified khi explanation còn tham chiếu trực tiếp đến correction.

Validation sau thay đổi policy: `npm run typecheck` PASS; Writing 390/390; provider cooldown 3/3; benchmark 28/28; tổng cộng 421 test offline pass. Không có provider live call sau thay đổi này.

Offline replay raw Groq response đã thu trước đó qua policy mới cho đoạn văn mẫu cho kết quả `fallback=0`, `grounded=0`, `unverified=3`. Đây là replay cục bộ của response cũ, không phải lần gọi provider mới.

### 22. Bắt buộc explanation tiếng Việt không rỗng trong prompt repair

Primary, reviewer và repair prompts được làm rõ rằng mọi correction cần có explanationVi không rỗng, viết bằng tiếng Việt; tiếng Anh/Pháp chỉ xuất hiện trong trích dẫn ngắn của dạng nguồn hoặc dạng sửa. Repair prompt không còn yêu cầu model bỏ correction khi không chắc, và schema repair từ chối mảng explanations rỗng hoặc thiếu correctionId; response sai ngôn ngữ/không đạt acceptance sẽ được retry qua lượt repair kế tiếp nếu còn ngân sách.

Đây là biện pháp giảm lỗi chứ không phải bảo đảm tuyệt đối: prompt không thể buộc provider luôn tuân thủ. Backend vẫn bảo đảm trường cuối cùng không rỗng bằng explanation được chấp nhận hoặc fallback tiếng Việt hiện có. Nếu cả hai repair attempts đều lỗi, thiếu nội dung hoặc không qua điều kiện ngôn ngữ/integrity, fallback vẫn có thể xuất hiện.

Validation sau thay đổi prompt/schema: `npm run typecheck` PASS; Writing 390/390; provider cooldown 3/3; benchmark 28/28; tổng cộng 421 test offline pass. Không có provider live call sau thay đổi prompt/schema.

### 23. Chủ ngữ ghép, song song, phủ định và thuật ngữ explanation

Primary/reviewer instructions nay yêu cầu xác định đầy đủ cụm chủ ngữ và số ngữ pháp trước khi xét hòa hợp; không rút gọn chủ ngữ ghép về một thành phần. Prompt mở rộng rà soát song song cho các cấu trúc liệt kê, liên từ và cặp liên từ tương quan, đồng thời cảnh báo không suy ra lỗi chỉ từ sự hiện diện của liên từ.

Với tiếng Pháp, prompt yêu cầu suy ra ý định khẳng định/phủ định chỉ khi ngữ cảnh đủ rõ; giải thích đúng dấu hiệu thực sự có trong câu; phân biệt bỏ `ne` thừa để giữ nghĩa khẳng định với cấu trúc phủ định `ne...pas` khi ý định phủ định đơn giản đã rõ. Khi ý định mơ hồ, không được bịa ý định cho người viết. Prompt explanation/repair bổ sung thuật ngữ tiếng Việt nhất quán cho động từ phản thân, động từ nguyên mẫu, danh động từ/dạng V-ing và các loại mạo từ. Danh sách thuật ngữ grounding cũng nhận diện các cụm này để tránh xem thuật ngữ ngữ pháp là quote không có căn cứ.

Validation offline sau thay đổi: `npm run typecheck` PASS; Writing 391/391; provider cooldown 3/3; benchmark 28/28; tổng cộng 422 test offline pass. Không gọi Gemini/Groq live; prompt được kiểm tra qua mocked-provider tests, nên chưa có xác nhận tuân thủ trên provider thật.

### 24. Checklist bao phủ ngữ pháp tiếng Pháp

Thêm `frenchGrammarSafety` vào prompt dùng chung của primary và reviewer. Checklist yêu cầu kiểm tra mệnh đề; cụm danh từ/mạo từ; giống-số; động từ, thức và bổ ngữ; thì kép/phân từ; vị trí đại từ; các kiểu phủ định và `ne explétif`; mệnh đề quan hệ và giới từ. Mô hình phải áp dụng sửa đổi rồi đọc lại toàn câu, giữ biến thể và văn phong tiếng Pháp hợp lệ, không tự suy diễn ý định hoặc báo lỗi phong cách thành lỗi ngữ pháp.

Repair-only prompt không nhận checklist vì lượt đó chỉ được sửa explanation, không được thay đổi correction. Có thêm kiểm thử bảo đảm primary/reviewer nhận checklist. Chưa chạy lại typecheck/test sau thay đổi checklist này; chưa gọi provider live.

---

<a id="source-writing-manual-topic-creation-md"></a>

## Tạo đề Writing thủ công trong trang quản trị

**Tài liệu nguồn:** `WRITING-MANUAL-TOPIC-CREATION.md`


### Luồng sử dụng

1. Mở `/admin/skills?tab=writing`. Danh sách đề vẫn hiển thị trạng thái, số học viên đã mở đề, số bài nộp và phân trang.
2. Chọn **+ Thêm đề luyện** cạnh tiêu đề danh sách.
3. Nhập tên đề, ngôn ngữ (Anh/Pháp), trình độ (A1–C2), yêu cầu đề bài và bài mẫu tùy chọn.
4. Chọn **Lưu nháp**. Khi API thành công, modal đóng, danh sách được tải lại và chi tiết đề mới mở ra.
5. Trong chi tiết, chọn **Xuất bản đề** để học viên nhìn thấy đề trong catalog. Đề nháp không được trả về bởi API catalog học viên.

Nếu API báo lỗi, lỗi xuất hiện trong modal và nội dung đã nhập được giữ lại. Bài mẫu có thể để trống cả khi tạo, chỉnh sửa và xuất bản đề.

### API và kiểm tra dữ liệu

- `POST /api/admin/skills/writing` giữ nguyên `GET` dùng cho danh sách thống kê. Cả hai kiểm tra phiên đăng nhập và quyền admin.
- `POST` dùng helper `readWritingJson`; kiểm tra title 1–180 ký tự, instructions 1–4.000 ký tự, sample 0–6.000 ký tự, ngôn ngữ `en`/`fr` và trình độ `A1`–`C2`.
- Server tự gán `status: "draft"` và `version: 1`; phản hồi `201` chứa `topic.id`.
- `PATCH /api/admin/skills/writing/[id]` chấp nhận sample rỗng, vẫn dùng `version` để phát hiện cập nhật cạnh tranh và trả `409` khi phiên bản đã cũ.
- Catalog học viên lọc trạng thái `published`, nên đề chỉ xuất hiện sau khi admin xuất bản.

### Nhập đề Word

Khung nhập Word không còn nằm trên tab danh sách Writing. Đường dẫn tạm `/admin/skills?tab=writing&import=word#writing-upload` vẫn mở chức năng hiện hữu; link trong Kho học liệu AI đã được chuyển sang đường dẫn này. Có thể quay lại danh sách bằng link trên trang nhập.

### File thay đổi

- `components/admin/skills/writing-admin.tsx`: thêm modal tạo nháp, giữ dữ liệu khi lỗi, mở chi tiết đề mới; cho phép để trống bài mẫu; chuyển khung nhập Word sang chế độ query riêng.
- `app/api/admin/skills/writing/route.ts`: thêm endpoint POST có kiểm tra phiên, quyền và dữ liệu; không thay đổi GET thống kê.
- `app/api/admin/skills/writing/[id]/route.ts`: cho phép lưu và xuất bản đề với sample rỗng, giữ kiểm tra version.
- `components/admin/knowledge/WritingRulesPanel.tsx`: cập nhật link nhập Word để không trỏ đến khung đã ẩn.
- `tests/admin-writing-topics.test.ts`: kiểm tra 401, 403, dữ liệu sai 400, tạo draft sample rỗng, ẩn khỏi catalog trước xuất bản, hiển thị sau xuất bản và conflict version 409.

### Kiểm tra đã chạy

- `npm run typecheck`
- `node --experimental-test-module-mocks --conditions=react-server --import tsx --test tests/writing-rule-embedding.test.ts tests/writing-rich-text.test.ts tests/admin-writing-topics.test.ts`
- `git diff --check`

Test endpoint dùng mock cho session và MongoDB; chưa tạo dữ liệu trong database thật. Cần kiểm tra thủ công trên web với tài khoản admin: tạo đề không có bài mẫu, lưu nháp, tải lại trang, xuất bản và xác nhận đề chỉ hiện trong catalog sau khi xuất bản. Cũng cần xác nhận người chưa đăng nhập và tài khoản không phải admin lần lượt nhận 401 và 403 trong môi trường web thật.

---

<a id="source-writing-v1-integration-md"></a>

## Writing V1

**Tài liệu nguồn:** `WRITING-V1-INTEGRATION.md`


### Tích hợp vào Alice TeachingLand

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

### Tải Word và duyệt

- Chọn ngôn ngữ chung cho một tệp. Mỗi chủ đề bắt đầu bằng tiêu đề dạng `A1 — My Daily Routine`, tiếp theo là `Đề bài:`, bài gốc và mục `Bản sửa tối thiểu`. Các mục `Bài viết đã đánh dấu`, `Chi tiết từng chỗ đánh dấu` và `Nhận xét theo tiêu chí` dùng theo mẫu `Alice_Writing_Training.docx`. Mỗi nhận xét có dạng `1. gets → get [error / grammar] Chủ ngữ I dùng động từ nguyên mẫu.`
- Bấm **Xem trước**, sau đó **Lưu đề nháp**. Gửi lại nội dung đã nhập sẽ dùng lại đề đã lưu, kể cả khi đề đó đã được chỉnh hoặc xuất bản. Tệp có nội dung đã đổi sẽ tạo bản nháp mới.
- Mở một đề trong bảng để chỉnh đề và bài mẫu. Trong **Duyệt học liệu từ tệp**, chọn các lỗi hoặc gợi ý đáng lưu, chỉnh lời giải thích nếu cần rồi duyệt. Điểm mạnh và nhận xét về bài mẫu được giữ để tham khảo. Bài mẫu lấy từ **Bản sửa tối thiểu**.
- Việc duyệt quy tắc và xuất bản đề là hai thao tác riêng. Quy tắc lưu với embedding khi nhà cung cấp trả vector hợp lệ. Mục không tạo được vector có thể thử lại. Sau khi admin xuất bản, học viên mới thấy đề ở danh sách.

### Vector Search và AI

Phần này tái sử dụng collection `knowledge_entries` và index `writing_rules_vector`. Trên Atlas, đường dẫn vector là `embedding.vector`. Số chiều cần khớp với `WRITING_EMBEDDING_DIMENSIONS` và dữ liệu đã ghi, ví dụ 3072 ở cấu hình đã thử. Các trường lọc gồm `kind`, `language`, `category`, `embeddingStatus`, `embedding.key` và `embedding.model`. Cấu hình endpoint/model/profile embedding giống giai đoạn trước. Khi dùng Gemini, lớp embedding hỗ trợ cả chìa khóa Writing riêng và `GEMINI_API_KEY`.

Bộ chấm nhận đề, bài viết và tiêu chí. Nó xác thực đoạn trích theo bài viết, tìm tối đa bốn quy tắc theo lỗi nghi ngờ, rồi cung cấp cho AI bằng chứng để giải thích. Nhãn nguồn trong UI dựa trên các tham chiếu có thật đã được kiểm tra. Nếu retrieval không có kết quả hoặc chưa sẵn sàng, phản hồi ban đầu vẫn hiển thị với nhãn **AI đề xuất**. Bài mẫu xuất hiện bên cạnh trình soạn thảo.

### Thống kê và dữ liệu bài nộp

- **Học viên đã mở** đếm duy nhất từng tài khoản đăng nhập mở chi tiết đề. Tải lại cùng đề không tăng số đếm. Mở danh sách đề không ghi lượt xem.
- **Bài nộp** đếm các phiên bản đã gửi, gồm cả bài đã lưu nhưng AI đang lỗi. Thử lại một yêu cầu dùng cùng mã lần nộp.
- Admin xem bài viết gốc, thời điểm nộp, phiên bản đề và phản hồi AI trong chi tiết đề. Nội dung nguồn nằm trong `writing_attempts`, tách khỏi `knowledge_entries`. Nếu dùng bài nộp làm học liệu về sau, cần bước tuyển chọn, loại thông tin nhận diện và phê duyệt trước khi tạo embedding hoặc tạo bộ dữ liệu huấn luyện.

### Kiểm tra trên môi trường dev

1. Đăng nhập admin, tải tệp mẫu. Kết quả gồm 3 chủ đề, 3 bài mẫu, 12 lỗi, 3 gợi ý và 6 điểm mạnh. Lưu nháp, tải lại cùng tệp và đối chiếu đề không tăng.
2. Duyệt một quy tắc, dùng công cụ thử tìm ở kho Writing, rồi xuất bản một đề.
3. Đăng nhập học viên, mở đề hai lần và nộp đoạn có lỗi như `My brother have two dogs.` trong đề phù hợp. Kiểm tra bài mẫu, nhận xét, đoạn trích và nhãn nguồn.
4. Mở lại dashboard admin để kiểm tra số người mở và bản ghi bài nộp. Dùng thêm tài khoản thứ hai để xác nhận cách đếm duy nhất.
5. Trên dev có thể thử cấu hình provider không khả dụng, nộp bài một lần rồi thử chấm lại khi provider hoạt động. Đối chiếu dashboard chỉ có một bài nộp cho cùng yêu cầu.

Đã kiểm tra parser với tệp Word mẫu, TypeScript của các file Writing, schema Mongoose và hành vi giao diện với DB/API/AI giả lập. Cần chạy lại trên repo đầy đủ với phiên đăng nhập, MongoDB Atlas và AI provider thật.

---

<a id="source-writing-contextual-correction-audit-md"></a>

## Audit Writing AI: contextual correction và regression tests

**Tài liệu nguồn:** `writing-contextual-correction-audit.md`


**Phạm vi:** Audit source hiện tại, các test liên quan và cấu hình an toàn có thể đọc tại chỗ. Không sửa source, test, business logic hoặc cấu hình trong audit này. Chỉ tạo báo cáo này.

### Tóm tắt

**Finding nghiêm trọng nhất — P1:** `lib/writing/assess.ts` hiện chỉ chứa detection response parser và prompt builder, không export `assessWriting`. Submission route vẫn import và gọi hàm này. Vì vậy typecheck thất bại; các test pipeline không thể chạy qua assessment và đều ném `TypeError`. Đây là lỗi code-path được xác nhận từ source và test, không phải kết luận về request production cụ thể.

**Kết quả kiểm thử tại workspace hiện tại:** `npm run test:writing` có 44 tests, **16 pass / 28 fail**. Trong 28 lỗi, 26 assessment tests dừng ở `assessWriting is not a function`; hai retrieval tests không đạt vì database mock không mô phỏng riêng aggregate metadata và aggregate vector. `npx eslint` trên các file Writing/AI liên quan pass. Typecheck fail. Bộ AI gateway test riêng không chạy được do thiếu `.test-build/provider`.

Không có runtime log hoặc requestId của incident cũ được cung cấp. Nguyên nhân incident cũ vẫn **UNVERIFIED**. Không gọi live provider hoặc browser; các kết quả mocked không chứng minh LLM thực tế có phát hiện đủ correction.

### Findings

#### P1 — Assessment orchestration không được export; mọi Writing assessment bị chặn

**Evidence**

- [assess.ts](../lib/writing/assess.ts#L1) hiện định nghĩa detection types/parser và prompt builder ([readDetectionResponse](../lib/writing/assess.ts#L42), [buildDetectionInstructions](../lib/writing/assess.ts#L181)); file không có import/provider call, không có `assessWriting` export và không điều phối segmentation, normalization, validation, retrieval hay verification.
- [submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L4) import `assessWriting` và gọi ở [dòng 118](../app/api/skills/writing/[id]/submissions/route.ts#L118). TypeScript xác nhận import không tồn tại. Nếu đường chạy runtime được bundle, exception sẽ đi vào nhánh lỗi, đánh dấu revision `failed`, xóa feedback và trả HTTP 503 ([dòng 145–160](../app/api/skills/writing/[id]/submissions/route.ts#L145)).
- `npx tsc --noEmit` fail với TS2305 cho route và TS2694/TS2339 cho test; các lỗi implicit `any` trong assessment test phát sinh do kiểu trả về assessment không còn tồn tại.
- `npm run test:writing`: 26 test thuộc `writing-feedback-assessment.test.ts` fail với `TypeError [Error]: assessWriting is not a function`. 16 test còn lại gồm các kiểm tra route/persistence, serialization, rich text, embedding, segmentation/normalizer độc lập và một vector search test.

**Tác động:** Không thể dùng test hoặc code hiện tại để khẳng định flow phát hiện, giữ lại, xác minh hay lưu correction hoạt động. Regression test đã được viết cho flow mong muốn nhưng orchestration thiếu khiến chúng không chạy đến logic đang kiểm tra.

**Phân loại:** P1 — đường assessment Writing bị hỏng trên toàn luồng. Không xếp P0 vì chưa có bằng chứng ảnh hưởng ngoài tính năng Writing hoặc tác động an toàn dữ liệu.

#### P2 — Modules mới và mô tả implementation không khớp luồng thực tế

- [detection-contract.ts](../lib/writing/detection-contract.ts#L1), [preprocess.ts](../lib/writing/preprocess.ts#L1), [feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L135), [feedback-validator.ts](../lib/writing/feedback-validator.ts#L22) và [verify-feedback.ts](../lib/writing/verify-feedback.ts#L412) có các hàm riêng, nhưng không có orchestration `assessWriting` để nối chúng vào request.
- `assess.ts` còn chứa một parser/prompt khác thay vì import contract từ `detection-contract.ts`. Hai định nghĩa cùng mục đích có thể lệch nhau; hiện không có integration test nào xác nhận contract thực được gửi tới provider.
- [implementation report](./writing-ai.md#source-writing-independent-detection-implementation-md) ghi `npm run test:writing` và typecheck pass, nhưng kết quả hiện tại là 16/44 pass và typecheck fail. Báo cáo đó không còn đại diện cho trạng thái source/test hiện tại.

**Khuyến nghị:** Khôi phục/hoàn tất một orchestration entry point duy nhất, nối các module đã có, rồi chạy lại integration tests và cập nhật implementation report sau khi kiểm chứng.

#### P2 — Hai test Hybrid RAG không mô phỏng độc lập metadata và vector queries

- [rule-search.ts](../lib/writing/rule-search.ts#L793) chạy `searchMetadata` và `searchVector` bằng `Promise.allSettled`. Metadata dùng Mongo aggregate ở [dòng 470 trở đi](../lib/writing/rule-search.ts#L470); vector cũng dùng aggregate ở [dòng 569 trở đi](../lib/writing/rule-search.ts#L569).
- Hai case “preserves exact metadata references when embedding generation fails” và “preserves exact metadata references when vector search is unavailable” trong [writing-rule-search.test.ts](../tests/writing-rule-search.test.ts#L83) mock `.find()` để trả metadata, trong khi code thực tế gọi `.aggregate()`. Mock aggregate của test trả rỗng hoặc ném lỗi, nên metadata candidate không được tạo.
- Kết quả là lỗi embedding/vector được ném ra khi không có reference metadata trong mock; hai test fail dù ý định của test là xác nhận metadata fallback. Test về score threshold hiện pass.

**Khuyến nghị:** Sửa fixture test để mô phỏng các pipeline aggregate metadata/vector riêng rẽ; không thay đổi ngưỡng vector. Sau khi orchestration được nối lại, bổ sung assertion rằng retrieval lỗi không xóa feedback hợp lệ.

#### P2 — AI gateway regression test không có build prerequisite và không nằm trong test scripts

- [tests/core.test.cjs](../tests/core.test.cjs#L1) require `../.test-build/provider` và `../.test-build/config`.
- Không có `.test-build` trong workspace hiện tại; `node --test tests/core.test.cjs` fail ngay với `MODULE_NOT_FOUND`, chưa chạy test case nào.
- `test:writing` có test Writing/rule-search/route/serialization nhưng không gọi `tests/core.test.cjs`; package không định nghĩa build step hoặc script gateway riêng để tạo `.test-build`.
- Do đó, retry/fallback, Groq/Gemini JSON mode, finish reason truncation/content blocking, usage và free-tier guard của gateway **chưa được regression-tested trong lần audit này**.

**Khuyến nghị:** Hoặc thêm build prerequisite/script rõ ràng cho suite gateway, hoặc viết test trực tiếp trên source với dependency injection hiện có. Đưa test gateway vào pipeline CI phù hợp trước khi dựa vào kết quả.

#### P2 — Một normalization test không khớp chính sách quote nguyên văn hiện tại

- [feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L178) cố ý không trim `quote` và `replacement` để bảo toàn nội dung dùng xác định anchor.
- [assessment test](../tests/writing-feedback-assessment.test.ts#L218) đặt quote/replacement có khoảng trắng bao quanh (`" I has "` và `" I have "`) nhưng mong hệ thống tự bỏ khoảng trắng và sinh anchor cho `"I has"`.
- Với normalizer hiện tại, quote có khoảng trắng không xuất hiện nguyên văn trong câu; kết quả sẽ là `QUOTE_NOT_FOUND`, không phải normalization thành anchor mong đợi. Test này hiện bị che bởi lỗi thiếu `assessWriting`, nên chưa có kết quả runtime trực tiếp trong lượt chạy.

**Khuyến nghị:** Chốt contract rõ ràng: nếu cho phép trim khoảng trắng biên từ model thì chỉ trim field của feedback, không đụng source text, sau đó re-resolve substring chính xác; nếu ưu tiên quote tuyệt đối nguyên văn thì sửa fixture/assertion để mong rejection an toàn.

#### P2 — Căn cứ loại feedback trong semantic verification mới được kiểm tra hình thức

- [verify-feedback.ts](../lib/writing/verify-feedback.ts#L508) xác nhận `evidenceQuote` là substring của câu và bao gồm quote đang đánh giá, `reasonVi` có độ dài tối thiểu, và `reasonCode` nằm trong allowlist. Khi đủ điều kiện, `rejected` loại feedback ([dòng 570](../lib/writing/verify-feedback.ts#L570)).
- Các kiểm tra trên chứng minh evidence text có nguồn gốc từ câu, nhưng không chứng minh rằng lý do ngôn ngữ do verifier nêu là đúng. LLM vẫn có thể đưa ra một reason hợp lệ về mặt cấu trúc nhưng sai về ngữ nghĩa.
- Không có test trực tiếp cho `applyVerificationResponse` được chạy độc lập; assessment integration tests bị chặn ở missing export.

**Khuyến nghị:** Giữ nguyên fallback khi verdict malformed/unavailable; bổ sung unit tests trực tiếp cho các verdict có/không có bằng chứng và review chính sách mức tin cậy trước khi xem `rejected` là căn cứ loại bỏ. Không dùng `reasonCode` đơn lẻ làm bằng chứng.

#### P3 — `git diff --check` phát hiện whitespace ngoài phạm vi audit

`git diff --check` trả exit code 2 vì dòng 283 trong [writing-admin.tsx](../components/admin/skills/writing-admin.tsx#L283) có trailing whitespace. File này đã dirty trong workspace trước khi tạo audit report và không được chỉnh trong task này.

### Trace pipeline theo source hiện tại

| Giai đoạn | Bằng chứng từ source | Kết luận audit |
|---|---|---|
| Detection | Prompt và parser tồn tại trong `assess.ts`, nhưng không có provider call hoặc caller nào nối chúng vào assessment. | Không biết AI đã trả bao nhiêu lỗi; không thể xác định hai correction bị bỏ ở Detection hay sau đó. |
| Sentence preprocessing | `segmentWritingSentences` dùng `Intl.Segmenter` và offsets theo `String.slice` trong [preprocess.ts](../lib/writing/preprocess.ts#L10). Có test segmentation en/fr và Unicode nằm trong assessment test, nhưng integration bị chặn. | Module tồn tại; chưa chứng minh được nó chạy trong submission path. |
| Normalization/validation | Có rejection codes và strict validator trong [feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L5) và [feedback-validator.ts](../lib/writing/feedback-validator.ts#L22). | Không được gọi từ assessment hiện tại; không thể quy lỗi cho validator. |
| Retrieval | Metadata match theo taxonomy/errorCode; vector query giữ threshold mặc định `0.55` ([rule-search.ts](../lib/writing/rule-search.ts#L82), [dòng 678](../lib/writing/rule-search.ts#L678)). Hai retrieval branch chạy độc lập; nếu có reference ở branch còn lại thì giữ lại. Nếu không có reference và branch lỗi, hàm throw ([dòng 871–876](../lib/writing/rule-search.ts#L871)). | Low score làm rỗng references, không tự loại feedback trong module retrieval. Cần assessment caller bắt lỗi để đảm bảo fallback, nhưng caller đang thiếu. |
| Semantic verification | Hàm `applyVerificationResponse` giữ `uncertain`, chỉ loại `rejected` khi qua kiểm tra evidence hình thức; reference ID/version phải khớp candidate và verdict relevant ([verify-feedback.ts](../lib/writing/verify-feedback.ts#L412)). | Module tồn tại nhưng không có caller. Chưa xác minh được chính sách này trong runtime. |
| Final feedback/persistence | Route gọi assessment, lưu `completed`, và có nhánh ghi `failed`/503 khi assessment throw ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L118)). UI hiển thị nhãn dựa trên reference trong [WritingWorkspace.tsx](../components/skills/WritingWorkspace.tsx#L58). | Persistence/idempotency test chạy qua mock và pass; không chứng minh production assessment hoạt động. |

#### Câu hỏi về incident trước

1. **Detection có tạo đủ ba lỗi?** Không xác định. Không có raw AI response.
2. **Validation loại bỏ hai lỗi?** Không xác định. Orchestration/validation integration thiếu; không có rejection logs.
3. **Vector score thấp có trực tiếp loại feedback?** Module retrieval chỉ lọc reference dưới threshold hiện tại, nhưng không có caller để xác minh end-to-end.
4. **Không có candidate KB có tự loại feedback?** Source verifier hiện có đường giữ feedback khi không có reference; nhưng chưa được nối vào luồng.
5. **Semantic verification có nhầm thiếu reference thành lỗi?** Prompt ghi không được reject vì thiếu KB; apply layer không có nhánh `NO_KB_REFERENCE` để loại. Tuy nhiên module chưa được gọi.
6. **LLM fallback có hoạt động?** Gateway có provider loop, nhưng Writing assessment hiện không gọi gateway do thiếu `assessWriting`; do đó fallback cho Writing không hoạt động trong source trạng thái này.

Incident cũ tiếp tục được đánh dấu **UNVERIFIED**: không có cùng `requestId`, raw response, stage logs hoặc runtime trace để phân biệt Detection / Validation / Verification. Lỗi export hiện tại là lỗi khác, được xác nhận từ workspace source/test.

### Runtime, requestId và observability

- Submission route nhận `requestId`, dùng làm revision ID và ghi development-only persistence logs ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L58)).
- Generic provider logs task/provider/model/attempt/duration/token counts, nhưng API không nhận `requestId` trong `AIRequest` hoặc `generateWithFallback` ([provider types](../lib/ai/types.ts#L1), [provider.ts](../lib/ai/provider.ts#L540)). Không có đường nối correlation AI provider ↔ submission hiện tại.
- `assess.ts` không có stage logs; vì vậy các log Detection/Normalization/Validation/RAG/Verification được mô tả trong implementation report không xuất hiện trong source hiện tại.
- Không có runtime log nào được đính kèm hoặc tìm thấy trong phạm vi source/test. Không ghi hoặc đọc API key. Không gọi live provider.

#### Cấu hình an toàn quan sát được

`.env.local` có task enabled, free-tier-only, paid provider bị chặn, budget đặt 0; providers được allow/confirm là Groq và Gemini; primary là Groq, fallback là Gemini. Model config quan sát được là `openai/gpt-oss-20b` và `gemini-3.5-flash-lite`. Các biến timeout cho Writing là `MAX_OUTPUT_TOKENS=4096`, `TOTAL_REQUEST_TIMEOUT_MS=40000`, `REQUEST_TIMEOUT_MS=25000`, `MAX_RETRIES=1`.

Đây chỉ là cấu hình local. Không xác minh được trạng thái billing/quota ở tài khoản provider, deployment config hoặc provider thực tế được chọn cho incident. Tên model trong config không phải bằng chứng đã có request live.

### Regression/testing results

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

### Ước lượng token và latency

- **Thực tế hiện tại:** Không có assessment LLM call nào được xác nhận từ test/runtime; test mock fail trước orchestration. Token usage và latency của incident không có dữ liệu, không thể báo con số thực.
- **Cấu hình trần:** 4,096 output tokens mỗi provider response, total deadline 40 giây cho một `generateJSON`, timeout mỗi request tối đa 25 giây, một retry/provider. Với hai logical stage theo thiết kế (detection và batch verification), nominal cap là 8,192 output tokens nếu mỗi stage chỉ có một provider response.
- **Fallback/retry:** Trong trường hợp transient failure, mỗi logical stage có thể thử tối đa hai provider với retry; trần cấu hình lý thuyết là tối đa 4 response × 4,096 = 16,384 output tokens/stage, 32,768 cho hai stage. Đây là giới hạn bảo thủ, không phải mức sử dụng dự kiến; total deadline thường chặn đủ số lượt này.
- **Latency thực tế:** Không đo vì không có live provider. Retrieval timeout hiện tại gồm embedding 12 giây và vector aggregate 8 giây cho mỗi lượt query; latency end-to-end cần đo sau khi phục hồi orchestration.
- **Chi phí:** Free-tier flags được đặt đúng trong local config, nhưng không thể xác nhận chi phí bằng 0 nếu chưa kiểm tra account/provider billing và quota bên ngoài.

### Patch đề xuất — chờ phê duyệt riêng

1. Khôi phục `assessWriting` trong `assess.ts` làm orchestration duy nhất; gọi một detection `generateJSON`, preprocess toàn bài, normalize và strict-validate từng record, sau đó retrieval/verification theo batch.
2. Bọc retrieval errors tại orchestration để giữ feedback hợp lệ khi references rỗng hoặc retrieval unavailable; không giảm threshold hoặc giả tạo references.
3. Giữ verifier rejection evidence gates, nhưng viết unit tests trực tiếp cho confirmed/revised/rejected/uncertain, đặc biệt `NO_KB_REFERENCE`, sai sentenceId, evidence không chứa anchor và provider failure.
4. Hợp nhất hoặc chọn rõ một detection contract; không để `assess.ts` và `detection-contract.ts` drift.
5. Sửa fixtures cho metadata/vector query độc lập; quyết định rõ chính sách trim quote/replacement và cập nhật test phù hợp.
6. Làm cho gateway tests chạy từ source hoặc thêm build prerequisite; đưa vào test script/CI. Sau đó chạy lại typecheck, `test:writing`, gateway tests và targeted ESLint.
7. Chỉ sau khi có browser/provider environment được xác nhận an toàn, chạy acceptance live riêng và ghi cùng requestId ở route, assessment stages, provider metadata, persistence và serialization. Không log essay, raw AI payload hoặc secrets.

### Giới hạn chưa xác minh

- Nguyên nhân của incident cũ: **UNVERIFIED** do thiếu runtime evidence cùng requestId.
- Provider/model/quota thực tế ở production và có gọi live hay không.
- Raw detection, normalization rejection reasons, retrieval scores, verifier verdicts và final persisted output của incident.
- End-to-end behavior sau khi assessment orchestration được phục hồi.
- Free-tier/account billing và latency p50/p95 thực tế.
- Khả năng verifier phân biệt chính xác correction ngữ cảnh tiếng Anh/Pháp khi có evidence text hợp lệ nhưng kết luận ngôn ngữ sai.

---

<a id="source-writing-feedback-audit-md"></a>

## Writing AI Feedback — Audit

**Tài liệu nguồn:** `writing-feedback-audit.md`


### 1. Executive Summary

- **[CONFIRMED] Frontend can erase a successful feedback result without a text change.** `ActivityEditor` calls `editor.setEditable(!readOnly)` without disabling Tiptap's default `emitUpdate`. Tiptap emits an `update` event when `setEditable` is called; the editor forwards it to `onChange`. When `busy` becomes false, `WritingWorkspace` handles that event as an edit and calls `setRevision(null)`. The same can happen when the editor first mounts.
- **[CONFIRMED] Any editor update clears the revision, not just a change to the assessed text.** The current handler resets `requestId` and `revision` without comparing the next plain text with the previous text. Formatting-only changes therefore invalidate feedback even though assessment uses plain text.
- **[CONFIRMED] The submission route writes the same feedback twice.** It calls `revision.set()` and `attempt.save()` twice after assessment. The second pass is redundant and creates an unnecessary persistence/error path. This is a confirmed code issue, but it does not by itself prove why the separate HTTP response in the report had an empty array.
- **[NOT TESTED] The supplied non-empty assessment logs and empty HTTP response use different revision IDs.** They cannot establish where feedback was lost for either request. A same-request trace is needed to diagnose the empty HTTP response.
- Diagnostic logging was added with development-only guards and metadata only. No assessment, persistence, idempotency, or rendering business behavior was changed.

### 2. Current Architecture

1. The student page at `app/(main)/skills/writing/[id]/page.tsx` renders `WritingWorkspace`.
2. `WritingWorkspace` loads the prompt, latest attempt revision, and saved draft; it uses `ActivityEditor` for editing.
3. Submit calls `POST /api/skills/writing/[id]/submissions` through `writingRequest`.
4. The route creates or reuses an idempotent `WritingAttempt`, invokes `assessWriting`, stores the result in its revision subdocument, and returns `{ revision }`.
5. Client state receives the response and conditionally mounts `FeedbackList`.

### 3. End-to-End Data Flow

1. **AI Detection:** `assessWriting(text, prompt, requestId)` calls `generateJSON`; `readFeedback` requires a `feedback` array and limits it to 20 items.
2. **Validation:** `validateFeedback` checks kind-specific fields, exact quote anchors, replacements, categories, and prompt criteria. Invalid items are dropped.
3. **Hybrid RAG / Semantic Verification:** `addReferences` retrieves references for eligible language/style feedback. When candidates exist, a second AI call may reject an item; otherwise the original validated feedback is retained.
4. **Persistence:** the route sets `feedback` and `assessmentStatus: "completed"` on `attempt.revisions[0]`, then saves.
5. **API serialization:** the route returns the Mongoose revision subdocument through `Response.json`.
6. **Client API:** `writingRequest` returns Axios `response.data`; it does not map or strip the `revision` fields.
7. **React state:** `setRevision(result.revision)` stores the result.
8. **Rendering:** completed revisions mount `FeedbackList`; processing and failed states have separate status UI.

### 4. Frontend Audit

- **[PASS] Feedback kinds render:** `FeedbackList` handles `language_error`, `style_suggestion`, and `prompt_requirement`. It renders category/label, anchor quote, replacement, `explanationVi`, and `suggestionVi`.
- **[PASS] No hiding CSS found:** the feedback section is rendered below the editor in the student column. The inspected layout has no `hidden` or clipping rule that would hide the list.
- **[CONFIRMED] References are represented only by a generic source label:** the UI shows “Tham chiếu kho Writing” when `references` is non-empty; it does not render individual reference IDs or versions.
- **[CONFIRMED] Empty feedback is ambiguous:** a completed revision with `feedback: []` displays “AI chưa ghi nhận lỗi hoặc điểm cần cải thiện.” The UI cannot distinguish a valid no-issue result from an empty result caused by detection/validation/verification.
- **[PASS] `writingRequest` does not transform successful responses:** it returns `apiClient`'s `data`. The shared Axios interceptor only retries a 401 after token refresh; there is no success response mapper or cache.
- **[PASS] `ActivityEditor` prop synchronization suppresses update events:** `setContent(value, { emitUpdate: false })` is used when syncing a changed `value`.
- **[CONFIRMED] `readOnly` changes do emit editor updates:** `ActivityEditor` calls `setEditable(!readOnly)` with Tiptap's default `emitUpdate = true`. Tiptap 3.32.2 emits an `update` from `setEditable`, and `useEditor` forwards it to the component's `onUpdate`. This invokes Writing's `onChange` even when editor content is unchanged.

### 5. Backend Audit

- **[PASS] Validation is not silently bypassed:** `validateFeedback` rejects invalid items; the current runtime evidence reports 6 raw, 5 valid, and 1 rejected for one request.
- **[PASS] Semantic verification does not remove items when no RAG candidate exists:** `addReferences` returns the input feedback unchanged when it has no candidates. With candidates, only an explicit `rejected` verdict removes a candidate; uncertain/unmatched results preserve it.
- **[NOT TESTED] The reported `beforeCount: 5, afterCount: 5` belongs to a different revision ID from the empty response.** It says nothing about verification for that empty response.
- **[CONFIRMED] An empty assessment can still be marked completed:** if `assessWriting` returns `[]`, the route persists an empty feedback array with `assessmentStatus: "completed"` and returns HTTP 200.
- **[CONFIRMED] A completed idempotent replay returns the stored revision before calling AI again.** The route uses a deterministic attempt ID derived from user, prompt, and `requestId`; matching completed revisions are returned as-is, including an empty feedback array.

### 6. MongoDB Persistence Audit

- **[PASS] The revision schema declares `feedback` as an array of `writingFeedbackSchema`, defaulting to `[]`.** The nested schema declares the feedback fields used by the union, including anchor, replacement, suggestion, error code, and references. No schema transform, `toJSON`/`toObject` transform, or save middleware that strips feedback was found in the inspected model/schema.
- **[PASS] The model's `pre("validate")` hook checks duplicate revision/feedback IDs, matching `revisionId`, criteria, and anchor text.** It does not clear feedback.
- **[CONFIRMED] The submission route sets and saves the completed feedback twice.** This is redundant. A `VersionError` on the second save returns 409; a different error enters the failure branch, which sets feedback to `[]` and status to `failed`, then returns 503. It is a persistence risk but is not direct proof of a 200 response with an empty completed revision.
- **[NOT TESTED] No database read-back or persistence integration test was run for the same `requestId`.** The current unit tests do not cover the submission route.

### 7. React State Lifecycle Audit

- **[CONFIRMED] `setRevision(result.revision)` is followed by `setBusy(false)` in the same submission lifecycle.** When `readOnly` changes back to false, `ActivityEditor`'s `setEditable(true)` emits `onUpdate`; the Writing handler sees `busy === false`, calls `setRevision(null)`, and hides the just-received feedback. The handler also clears `requestId`.
- **[CONFIRMED] Initial editor mount can trigger the same reset:** the `setEditable` effect runs when the editor instance becomes available, even if it is already editable. If a latest completed revision has just been restored, this update can clear it.
- **[CONFIRMED] Formatting-only document updates clear feedback:** Tiptap's `onUpdate` covers document updates, while Writing compares no plain-text value before resetting state. Formatting can change HTML while leaving the text used for assessment unchanged.
- **[PASS] `setContent(..., { emitUpdate: false })` does not itself call the Writing `onChange` callback.**
- **[PASS] Changing `busy` alone does not directly call `setRevision(null)`; the indirect `setEditable` → `onUpdate` callback is the trigger.**
- **[SUSPECTED] A completed revision from the previous prompt could remain briefly if the same `WritingWorkspace` instance is reused for a different `id`: the load effect does not immediately clear `revision`, and an early return occurs when a newer draft differs from latest text. This route-transition case has not been tested.**
- **[PASS] `useWritingDraft.restore` updates draft content and refs but does not mutate the revision. Autosave runs separately and does not directly clear feedback.

### 8. Root Cause Analysis

#### UI feedback disappearing despite a non-empty API response

**[CONFIRMED code path]** `ActivityEditor`'s editable-state effect calls Tiptap `setEditable` with its default `emitUpdate = true`. Tiptap emits `update`; the React editor bridge calls the supplied `onUpdate`; Writing's `onChange` handler then clears `revision` and `requestId` without checking whether the assessed plain text changed. The read-only transition back to editable after submit is sufficient to trigger this. This is the strongest code-level explanation for feedback disappearing after a successful response.

#### HTTP 200 response containing `feedback: []`

**[NOT TESTED / unresolved for the supplied response]** That response itself proves the payload was empty before the browser rendered it. The supplied non-empty AI logs have a different revision ID, so they cannot localize this request. Plausible source paths in code are:

1. `assessWriting` returned no valid/final feedback for that request.
2. A completed idempotent replay returned a previously stored empty result.
3. A persistence/serialization issue occurred for that request.

The schema and direct response code do not show evidence of a transform stripping feedback. New same-`requestId` development logs are needed to distinguish these paths.

### 9. Evidence

| Finding | Evidence |
|---|---|
| Workspace clears revision on editor change | `components/skills/WritingWorkspace.tsx:163-178` |
| Response is stored, then busy is cleared | `components/skills/WritingWorkspace.tsx:113-132` |
| Completed feedback list render condition | `components/skills/WritingWorkspace.tsx:200-201` |
| Editor forwards Tiptap updates | `components/admin/activities/activity-editor.tsx:42` |
| Editable toggle emits update by default | `components/admin/activities/activity-editor.tsx:47-49`; `node_modules/@tiptap/core/src/Editor.ts:310-314`; `node_modules/@tiptap/react/src/useEditor.ts:132` |
| External content sync suppresses update | `components/admin/activities/activity-editor.tsx:52-54` |
| Replayed completed result returns as stored | `app/api/skills/writing/[id]/submissions/route.ts:92-100` |
| Duplicate completed set/save | `app/api/skills/writing/[id]/submissions/route.ts:119-174` |
| Failure path clears feedback | `app/api/skills/writing/[id]/submissions/route.ts:177-194` |
| Validation and verification | `lib/writing/assess.ts:46-84`, `86-137`, `145-218` |
| Feedback schema and checks | `src/models/WritingAttempt.ts:12-27,62-101`; `src/models/writing/schemas.ts:61-108` |
| Latest revision and draft restore | `app/api/skills/writing/[id]/route.ts:36-41`; `components/skills/WritingWorkspace.tsx:85-101`; `src/models/writing/use-draft.ts:22-31` |
| Client API response pass-through | `lib/writing/client-api.ts:5-17`; shared interceptor in `lib/http.ts:48-91` |

### 10. Proposed Fix

Do not remove `setRevision(null)` unconditionally or leave old feedback visible after real text edits. After approval:

1. Call `editor.setEditable(!readOnly, false)` so changing the busy/read-only state does not masquerade as an editor content update.
2. In Writing's `onChange`, compute `nextText` once. Continue updating/saving `contentHtml`, but only clear `revision` and `requestId` when `nextText !== text`. This preserves feedback for formatting-only changes while invalidating it for actual assessment-text edits.
3. Clear prompt/revision/request state when the `id` changes, preventing state from one prompt leaking during a route transition.
4. Remove the duplicate completed `revision.set`/`attempt.save` pair and keep one explicit persistence operation. Preserve optimistic concurrency, failure state, and idempotent replay behavior.
5. Use neutral copy for a completed revision with an empty feedback array, so it is not presented as proof that the AI found no errors.
6. Keep an explicit response DTO or verify Mongoose JSON serialization in a focused test; do not introduce a mapper that drops fields.

### 11. Files Required to Change After Approval

- `components/admin/activities/activity-editor.tsx` — suppress synthetic update on editable-state changes.
- `components/skills/WritingWorkspace.tsx` — reset feedback only when assessed plain text changes; reset state on prompt ID change; refine empty-result copy.
- `app/api/skills/writing/[id]/submissions/route.ts` — consolidate duplicate persistence and preserve idempotency.
- `lib/writing/assess.ts` — no business change currently proposed; retain validation/RAG behavior.
- Add focused tests for the submission route and the editor/workspace state lifecycle; avoid new dependencies unless the existing test setup cannot cover the UI behavior.

### 12. Regression Risks

- Retaining feedback for formatting-only changes is correct only while assessment depends on plain text; if assessment later uses HTML, the invalidation key must change.
- Consolidating saves must preserve `processing` recovery, `VersionError` handling, and deterministic idempotency.
- Any explicit DTO must preserve all three feedback variants and optional nested fields.
- Diagnostic output must remain development-only and metadata-only; never log article text, raw AI payloads, tokens, or user identifiers.
- Tiptap `setEditable` semantics are version-specific; the regression test should cover the installed Tiptap version.

### 13. Testing Plan

Use the supplied deterministic text:

```text
I gets up at six every morning. I has breakfast with my mother. I goes to school by bus. After school, I do my homewrok. I likes playing football with my freinds.
```

Mock AI output for the six expected corrections (`gets → get`, `has → have`, `goes → go`, `homewrok → homework`, `likes → like`, `freinds → friends`) and test:

1. Validation keeps all six fixture items and verification preserves them when no candidate rejects them.
2. A mocked submission route persists six items and its HTTP JSON contains the same six items for the same `requestId`.
3. Replaying that `requestId` returns the same completed revision without creating another attempt.
4. A save/read-back test confirms nested feedback, anchors, replacement, explanation, suggestions, and references survive Mongoose serialization.
5. Editor tests verify initial mount, `setEditable` toggles, and external `setContent` do not clear state; formatting-only edits preserve it; changed plain text clears it.
6. Client tests verify the response and React state keep the feedback after `busy` becomes false and after reload.
7. Empty completed feedback is distinct from `failed` and visibly reported as an empty result, not an assessment failure.
8. Run the exact sample through a browser with a test account and verify Network response, console correlation IDs, React render, and reload restoration.

Current validation after diagnostic-only changes: `npm run typecheck` passed; targeted ESLint passed; `npm run test:writing` passed 9/9. No submission-route mocked-AI or React lifecycle regression tests exist yet.

### 14. Unverified Items

- **[NOT TESTED]** The actual `requestId`/`revisionId` of the non-empty runtime log versus the empty HTTP response; the supplied IDs differ.
- **[NOT TESTED]** The current MongoDB record for the empty completed revision and whether it is an idempotent replay.
- **[NOT TESTED]** A live browser run observing the Tiptap `setEditable` event and feedback unmount.
- **[NOT TESTED]** End-to-end persistence and serialization with a real MongoDB document.
- **[NOT TESTED]** The supplied six-error text against a deterministic mocked AI fixture through the entire route.
- **[NOT TESTED]** Prompt-to-prompt navigation state reuse.

The current audit therefore confirms the frontend invalidation bug and identifies a separate empty-API-result investigation, but does not claim the unrelated runtime IDs share one failure cause.

---

<a id="source-writing-feedback-fix-report-md"></a>

## Báo cáo sửa lỗi Writing AI Feedback

**Tài liệu nguồn:** `writing-feedback-fix-report.md`


### 1. Root cause

- **Đã xác nhận trong source:** `ActivityEditor` đổi trạng thái editable bằng `editor.setEditable(!readOnly)`. Mặc định của Tiptap là phát `update`, khiến Writing nhận một `onChange` không tương ứng với việc sửa nội dung. Handler cũ xóa revision và request ID vô điều kiện, nên feedback vừa nhận có thể biến mất khi `busy` trở về `false`; thay đổi chỉ định dạng cũng làm mất feedback.
- **Đã xác nhận trong source:** state và draft trong `WritingWorkspace` không được cô lập theo prompt ID nếu component được tái sử dụng khi điều hướng.
- Route submission có hai lần `revision.set()`/`attempt.save()` sau assessment. Lần lưu thứ hai là dư thừa và tạo thêm một điểm lỗi persistence. Đây là vấn đề code đã xác nhận, nhưng không chứng minh nguyên nhân của response `feedback: []` trước đây.
- **Chưa xác định:** response rỗng cụ thể đã nêu trong audit dùng `revisionId` khác với log AI có feedback. Không có bằng chứng runtime cùng `requestId` để kết luận response đó đã được sửa bởi thay đổi này.

### 2. Changes implemented

- `ActivityEditor` gọi `setEditable(!readOnly, false)`. Đồng bộ `setContent(..., { emitUpdate: false })` được giữ nguyên.
- Writing tiếp tục lưu cả plain text và HTML để autosave. Chỉ xóa revision, request ID và lỗi khi plain text dùng cho assessment thực sự thay đổi; sửa định dạng vẫn cập nhật HTML và autosave.
- `WritingWorkspace` được cô lập bằng React `key` theo prompt ID. Khi chuyển đề, draft/state được khởi tạo lại; response bất đồng bộ của instance cũ không thể cập nhật state của instance mới.
- Empty feedback của assessment đã hoàn tất hiển thị đúng câu trung tính: “Chưa có nhận xét AI cho lần kiểm tra này.” Trạng thái `processing` và `failed` vẫn có UI riêng.
- Route giữ bước tạo/lưu ban đầu ở trạng thái `processing`, sau assessment chỉ lưu completed một lần, rồi trả về revision trong attempt có đúng `requestId`. Giữ nguyên xử lý `VersionError`, phục hồi lỗi thành `failed` và idempotent replay.
- Diagnostic logging development-only và metadata-only được giữ lại; không log bài viết, token hay API key.
- Không đổi Mongoose schema, AI provider, Hybrid RAG, embedding model hoặc vector index.

### 3. Files changed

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

### 4. Before / After behavior

| Tình huống | Trước | Sau |
|---|---|---|
| `busy` chuyển về false | `setEditable` có thể phát update và xóa feedback | Toggle editable không phát update |
| Chỉ đổi định dạng | Xóa revision/request ID và feedback | Cập nhật HTML, tiếp tục autosave, giữ feedback |
| Plain text thay đổi | Xóa feedback (đúng mục đích nhưng không phân biệt format) | Xóa revision/request ID/error đúng khi text đổi |
| Chuyển prompt | State/draft cũ có thể còn trong cùng instance | Instance mới được tạo theo prompt ID |
| Completed với feedback rỗng | Có thể bị hiểu là AI xác nhận không có lỗi | Hiển thị thông báo trung tính |
| Lưu completed | Ghi cùng kết quả hai lần | Một lần lưu, tìm revision theo đúng request ID và trả revision đó |

### 5. Automated test results

- `npm run test:writing` — **PASS, 14/14**.
  - Assessment dùng mocked AI: sáu sửa lỗi qua validation và giữ lại qua semantic verification khi verdict là `uncertain`.
  - Submission route dùng mocked models/assessment: API trả đủ sáu feedback, chỉ có một lần save completed; retry cùng `requestId` trả lại revision mà không tạo attempt hoặc gọi assessment lần nữa.
  - Mock `VersionError` vẫn trả `409`; lỗi assessment vẫn phục hồi revision về `failed`.
  - Mongoose document được validate và serialize offline; test xác nhận anchor, replacement, explanation và references còn nguyên.
  - Các Writing tests hiện có tiếp tục đạt.
- `npm run typecheck` — **PASS**.
- ESLint các file source và test đã đổi — **PASS**.

**Giới hạn:** route test dùng persistence mock, không kết nối MongoDB. Mongoose schema validation/JSON serialization được kiểm tra trên document trong bộ nhớ; chưa chạy integration test đọc lại document từ MongoDB thật. Không dùng production database.

### 6. Browser verification results

- **NOT TESTED — chưa xác minh browser end-to-end.** Đã thử trang local `http://localhost:3002/skills/writing/<id>` với API mock qua browser. Trang vẫn ở “Đang tải đề bài…”, request prompt bị `401`/`ERR_ABORTED`, và browser không thực thi request mock cho route Writing. Không có phiên đăng nhập thử nghiệm được cung cấp. Vì vậy không thể xác nhận trong browser chuỗi Detection → API → React state → `FeedbackList`, reload thật hoặc các thao tác editor.
- Đã kiểm tra trực tiếp call site của editor quản trị như mô tả ở mục 3, nhưng đây không thay thế browser regression test.
- Các test tự động xác nhận backend mock dùng cùng một `requestId` cho response và idempotent replay; đây không phải bằng chứng runtime cho request rỗng đã được báo cáo.

### 7. Regression risks

- Feedback được giữ lại khi HTML đổi nhưng text không đổi vì assessment hiện dùng plain text. Nếu sau này assessment dùng HTML, khóa invalidation phải được cập nhật.
- Save test không mô phỏng MongoDB thật; optimistic concurrency được kiểm tra bằng mock `VersionError`.
- Chưa có test React DOM/browser tự động cho toggle editable, formatting-only edit, prompt transition và reload UI.
- Form quản trị dùng chung `ActivityEditor` được rà soát tại call site nhưng chưa chạy kiểm thử browser riêng.

### 8. Remaining issues

- Chưa đối chiếu được `requestId` của response rỗng với log Detection/Validation/Verification/Persistence/Serialization của cùng request. Không tuyên bố response đó hoặc cơ chế completed-idempotent replay có feedback rỗng đã được giải quyết.
- Cần chạy browser test có đăng nhập thử nghiệm và backend/database cô lập, rồi đối chiếu cùng `requestId` trên toàn luồng.
- Cần cân nhắc bổ sung UI test infrastructure nếu muốn tự động hóa các regression React/Tiptap thay vì chỉ kiểm thử browser thủ công.

### 9. Rollback instructions

- Nếu thay đổi chưa commit, hoàn tác riêng các hunk của bản sửa trong file đã liệt kê ở mục 3 và xóa ba test mới cùng fixture/report nếu không cần. Không dùng `git restore` cho toàn bộ file: workspace đang có các thay đổi chưa commit từ công việc trước.
- Nếu đã commit thành một commit riêng, dùng `git revert <commit-hash>`. Không revert các thay đổi audit/logging hoặc thay đổi Writing khác không thuộc commit này.

---

<a id="source-writing-independent-detection-audit-md"></a>

## Writing AI: Independent Error Detection & Hybrid RAG Fallback Audit (CHECK)

**Tài liệu nguồn:** `writing-independent-detection-audit.md`


**Audit date:** 2026-12-04  
**Scope:** Current workspace source and deterministic local test trace. No business logic was changed.

### Executive summary

The assessment pipeline already asks the LLM to produce feedback before any Knowledge Base lookup. Therefore, retrieval is not a prerequisite for creating feedback. If the detector returns only “I has” for the reported three-sentence submission, the current code does not perform another independent detection pass to discover “She go” or “eatting”.

There are two distinct potential loss points:

1. **Detection omission:** validation only validates items returned by the detector; it does not scan the remaining text for further errors.
2. **Over-strict validation / verification removal:** valid model output can be dropped if required fields or exact category/quote/occurrence rules do not match. Later, semantic verification may remove an item on `rejected` even when its candidate has no Knowledge Base references.

Source code establishes these mechanisms, but the incident cannot be assigned to Detection, Validation, or Verification without the raw AI response and stage logs for that submission's actual `requestId`. No production/runtime logs or incident request ID were supplied or available in this audit.

### Pipeline trace

The submission route uses the submitted `requestId` as the revision ID, passes it to `assessWriting`, and uses it again when persisting and serializing the result ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L42-L68), [assessment call and persistence](../app/api/skills/writing/[id]/submissions/route.ts#L118-L144)).

#### Detection

- `assessWriting` makes an initial `generateJSON("writing-assessment", ...)` call with the assignment, title, language, level, criteria, complete text, and taxonomy ([assess.ts](../lib/writing/assess.ts#L140-L160)).
- The prompt requests up to 20 items and supports grammar, spelling, sentence structure, vocabulary, style suggestions, and assignment criteria. It does **not** make a separate detector pass or require an explicit coverage checklist confirming every sentence was inspected ([assess.ts](../lib/writing/assess.ts#L11-L21)).
- The detector's output is the sole candidate list. If the model returns only one error, code has no independent mechanism to infer the other two.
- `generateJSON` uses provider JSON mode for Groq and Gemini, then parses JSON and applies the module validator. Provider routing is constrained by free-tier configuration, confirmed providers, and excludes OpenAI ([provider.ts](../lib/ai/provider.ts#L292-L315), [provider.ts](../lib/ai/provider.ts#L375-L391), [config.ts](../lib/ai/config.ts#L14-L27)). JSON mode does not enforce the Writing-specific object schema itself.

#### Validation

- Each model item is independently passed to `validateFeedback`; invalid items are filtered out before retrieval ([assess.ts](../lib/writing/assess.ts#L166-L194)).
- Language errors require nonempty `explanationVi`, a nonempty exact quote found in the submission, a recognized exact category, and a string replacement different from the quote ([assess.ts](../lib/writing/assess.ts#L46-L77)).
- Categories are exact enum members (`spelling`, `grammar`, `sentence_structure`, `vocabulary`) ([types.ts](../lib/writing/types.ts#L1-L5)). No aliases/case normalization currently occurs.
- If `occurrence` is absent, a repeated quote is rejected as ambiguous; an out-of-range occurrence also fails. The anchor is then computed from the exact matched quote. This is strict and avoids fabricated anchors, but can reject otherwise repairable AI output.
- An invalid `errorCode` is omitted rather than rejecting the item; valid codes are checked against the taxonomy ([error-taxonomy.ts](../lib/writing/error-taxonomy.ts#L1-L9)).
- The development-only Validation log reports aggregate accepted/rejected counts and the index/kind of invalid items, but does not log safe rejection reasons or the AI fields. Consequently, it cannot identify which field was incompatible ([assess.ts](../lib/writing/assess.ts#L170-L195)).

For the reported sample, `She go` → `She goes` and `eatting` → `eating` would pass current validation **if** the model returned them with valid categories, exact quotes/occurrences, nonempty explanations, and non-identical string replacements. The source cannot establish whether the model actually returned those items.

#### Retrieval

- Retrieval runs only for already-valid anchored language errors/style suggestions, capped at six items. The loop performs up to two lookups concurrently and caches identical lookup keys ([assess.ts](../lib/writing/assess.ts#L86-L109)).
- Metadata lookup is exact on `errorCode`; semantic vector search filters on language/category and keeps results meeting the existing `WRITING_VECTOR_MIN_SCORE` default of `0.55` ([rule-search.ts](../lib/writing/rule-search.ts#L151-L202)).
- A score below threshold removes that **reference**, not the feedback item. If the embedding/vector operation fails, `addReferences` converts the lookup failure to an empty reference list ([assess.ts](../lib/writing/assess.ts#L95-L106)).
- The embedding client has a 12-second request timeout and validates response dimensions ([embedding.ts](../lib/writing/embedding.ts#L4-L40)). Vector aggregation has an 8-second `maxTimeMS` ([rule-search.ts](../lib/writing/rule-search.ts#L177-L192)).
- No matching metadata/vector rule returns an empty list. There is no direct `if references empty then remove feedback` branch.

#### Semantic verification

- Current code creates a verification candidate for each valid item even when `references` is `[]`. If there are anchored candidates, it calls `generateJSON` with the full text and candidates; it does not skip the verifier when the Knowledge Base is empty ([assess.ts](../lib/writing/assess.ts#L86-L118)).
- A `rejected` verdict removes the item whenever it has a candidate, without requiring supporting references. This is the key RAG/verification coupling risk: empty retrieval is not itself a rejection, but a verifier's ungrounded `rejected` verdict can still remove feedback ([assess.ts](../lib/writing/assess.ts#L119-L130)).
- `uncertain`, missing/malformed notes, or a verification provider failure retain the original item. `confirmed` only updates the explanation/attaches citations when the output cites valid references; without usable citations the original feedback is retained ([assess.ts](../lib/writing/assess.ts#L124-L137)).
- Thus the current behavior is not “no KB candidate automatically means reject.” It is “no KB candidate still invokes verification, and the verifier is allowed to reject without KB evidence.” This distinction must be preserved in the fix.

#### Final feedback and UI source label

The assessment returns the filtered feedback. The route stores it as completed and logs count snapshots in development; the UI labels items with references as “Tham chiếu kho Writing” and items without references as “AI đề xuất” ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L119-L144), [WritingWorkspace.tsx](../components/skills/WritingWorkspace.tsx#L55-L61)).

### Findings against the requested questions

| Question | Audit finding |
|---|---|
| Did AI detection produce all three errors? | **Unverified for the incident.** The detector is the only discovery stage; current source does not independently enumerate missed errors. |
| Did validation remove two? | **Possible, not evidenced for the incident.** Exact quote/category/explanation/replacement/occurrence mismatches reject items, and current logs only provide aggregate counts and item index/kind. |
| Can a low vector score affect keeping feedback? | **Not directly.** It removes a reference. Verification can still remove a candidate later if it returns `rejected`. |
| Does no Knowledge Base candidate remove feedback? | **Not directly.** Empty references alone do not remove it. However, the verifier still runs, and its `rejected` result removes the item without reference evidence. |
| Is missing reference confused with invalid feedback? | **Not as an explicit branch, but the contract is unsafe.** Empty references are passed to verification; a `rejected` verdict is accepted without requiring evidence separate from retrieval. |
| Is LLM fallback active? | **Provider fallback is implemented** for configured free-tier providers on provider/validation failures. It does not retry detection for omitted errors. The second verification LLM call usually runs for anchored feedback even with empty references; it is not a fallback detection pass. |

### Runtime trace and evidence limits

#### Available deterministic trace

Ran:

```text
NODE_ENV=development node --experimental-test-module-mocks --conditions=react-server --import tsx --test tests/writing-feedback-assessment.test.ts
```

The existing test uses a fixed mocked `requestId` (`11111111-1111-4111-8111-111111111111`), a different six-error sample, mocked detection output, empty retrieval results, and `uncertain` verifier verdicts. The same ID appears at every assessment stage:

```text
[Writing Detection] rawFeedbackCount: 6
[Writing Validation] rawFeedbackCount: 6, validFeedbackCount: 6, rejectedFeedbackCount: 0
[Writing Verification] beforeCount: 6, afterCount: 6, removedCount: 0
```

This confirms the existing pipeline retains valid feedback with empty retrieval and uncertain verification under that mock. It does **not** confirm behavior for the reported input or actual provider output.

#### Incident trace unavailable

The requested same-`requestId` runtime comparison cannot be completed from the available evidence:

- The reported submission's `requestId` and raw detection response were not supplied.
- Assessment stage logs are development-only; the generic AI provider logs task/provider/model/outcome, not a correlation `requestId` ([assess.ts](../lib/writing/assess.ts#L28-L39), [provider.ts](../lib/ai/provider.ts#L595-L661)).
- The local deterministic test is mocked and uses a different input.

To settle the incident stage, correlate one real `requestId` across `Detection AI Response`, `Validation Summary`, `Verification Summary`, and route `Before set` / `After save` / `Serialized` logs. The current logs can establish raw vs valid counts and final count, but not the raw rejected field values; if validation count is lower, add privacy-safe reason codes and item indexes in a follow-up implementation, not full submission text or unredacted model payloads.

### Root cause (confidence-qualified)

**Primary architectural root cause, high confidence:** detection coverage depends on a single unconstrained LLM response. Nothing scans for omitted errors after generation. This directly explains how a partial model answer could contain only `I has` and leave `She go` and `eatting` undiscovered.

**Additional loss path, high confidence:** strict validation rejects incompatible output without normalization, and currently emits insufficient reason detail to identify the exact rejected field from logs.

**Additional verification risk, high confidence:** `rejected` removes valid feedback even when retrieval yielded no references. That is not proof this caused the incident; the exact verifier output for the incident is unavailable.

### Proposed architecture (approval required before implementation)

1. **Independent detection, still one bounded assessment call.** Revise the detection contract to explicitly inspect every sentence and independently cover grammar, spelling, vocabulary, sentence structure, context/coherence, and stated assignment criteria. Ask for a structured list with required `kind`, category, exact `quote`, `occurrence`, replacement/suggestion, explanation, severity, and optional taxonomy code. Keep the 20-item cap and avoid a second full detection call.
2. **Provider-compatible structured output.** Continue provider-specific JSON mode (Groq `json_object`, Gemini `application/json`) and enforce a shared strict local schema. Only add provider JSON-schema mode if the actual configured free-tier providers support it; keep fallback providers and do not weaken validation.
3. **Safe feedback normalization before strict validation.** Normalize known category aliases and enum casing, trim/type-check supported fields, ignore unknown error codes rather than discarding an otherwise sound item, and resolve anchors only from exact text matches. Infer an omitted occurrence only when the quote occurs exactly once; reject ambiguous repeated matches. Do not invent quotes, replacements, or unsupported corrections. Retain strict rejection for unresolvable/unsafe records.
4. **Separate assessment from evidence enrichment.** Valid AI feedback is the canonical result. Keep current metadata search, vector search, embedding model/index, and threshold. Attach only approved references with verified identity/version. Empty results, low scores, embedding errors, and vector unavailability must leave feedback unchanged and produce the “AI đề xuất” UI label.
5. **Evidence-aware verification.** Keep verdicts `confirmed`, `rejected`, `uncertain`. Empty retrieval is not a verdict. Allow removal only when the verifier identifies a concrete invalidity grounded in the submission/correction (not merely absent KB evidence); uncertainty/provider failure retains the feedback. Consider running verification only when there are actual candidates to verify, or keep the current single batched verification call if it also checks corrections. Never issue one verification call per item.
6. **Keep request correlation and safe observability.** Preserve requestId across route, detection, validation, retrieval, verification, persistence and serialization. Add per-item stage outcome/reason codes and counts without logging essay text, keys, or full AI responses.

### Files likely to change after approval

| File | Proposed purpose |
|---|---|
| `lib/writing/assess.ts` | Detection contract, normalized strict validation, safe anchor resolution, evidence-independent feedback retention, and verification verdict policy. |
| `lib/writing/error-taxonomy.ts` | Canonical aliases/codes if needed; retain strict canonical taxonomy. |
| `lib/writing/types.ts` | Adjust types only if normalized output or verification types need explicit representation; preserve persisted/UI compatibility. |
| `lib/writing/rule-search.ts` | Only if a narrow error-handling seam is needed to expose retrieval outcome; preserve embedding/index/threshold. Prefer keeping current retrieval API if `assess.ts` can handle failures safely. |
| `lib/ai/provider.ts` | Only if a supported provider-specific structured-output capability is confirmed necessary; keep current free-tier route/fallback. |
| `tests/writing-feedback-assessment.test.ts` and `tests/writing-feedback-fixtures.ts` | Deterministic mocked AI and pipeline regressions. |
| `tests/writing-rule-search.test.ts` | Vector threshold, metadata, embedding failure, and unavailable-search cases. |
| `package.json` | Ensure the Writing test command includes the rule-search tests if they are intended as regression coverage. |
| `components/skills/WritingWorkspace.tsx` | No expected change: current reference-dependent labels already match the requested wording. |

Do not modify the submission route, persistence schema, frontend state, idempotency, or unrelated admin/import work unless implementation tests show a directly coupled defect.

### Regression test plan

Use mocked provider and retrieval seams; no real provider calls, DB writes, or embedding API calls. For cases 1–6, return all three expected corrections from mocked detection and assert all three survive to final feedback:

1. KB contains all three relevant rules; all three retained with approved references and reference label.
2. KB contains one rule; all three retained, only supported item(s) cited.
3. KB is empty; all three retained with no references and AI label.
4. Vector scores below existing threshold; all three retained without vector references.
5. Embedding request rejects/times out; all three retained, with exact metadata hits retained if metadata retrieval succeeded.
6. Vector search is unavailable; all three retained, with any exact metadata hits preserved.
7. Category alias/casing and missing anchor fields are normalized only when mapping is unambiguous; exact quote/replacement constraints remain enforced; repeated quote without a resolvable occurrence is rejected.
8. Verifier returns `uncertain`; valid feedback remains unchanged.
9. Verifier identifies one false positive with a concrete reason; only that item is removed, with no reference absence used as the reason.
10. Fully grammatical input with no model feedback returns no language-error feedback.

Also assert exact output shape/anchor offsets, no references are fabricated, and labels are “Tham chiếu kho Writing” with valid refs versus “AI đề xuất” without refs. The test should assert no extra per-item verification LLM calls.

Current test gap: `tests/writing-feedback-assessment.test.ts` covers six mocked corrections with empty retrieval and `uncertain`, but does not cover the exact reported sample or ten requested scenarios. `tests/writing-rule-search.test.ts` covers a vector score of `0.65` and weak score `0.4` with the default `0.55` threshold, but is currently not listed in the `test:writing` script ([package.json](../package.json#L4-L17)).

### Token and latency estimate

These are request-count/upper-bound estimates from source, not measured production metrics:

- **Current LLM stages:** one detector call plus one batched verification call for anchored feedback, normally at most two logical `generateJSON` operations. Provider retries/fallback attempts are additional HTTP requests but share each operation's configured total deadline.
- **Proposed LLM stages:** keep one detector call and at most one batched verifier call; normalization/retrieval add no LLM calls. Do not add a per-error verifier.
- Provider config defaults `AI_MAX_OUTPUT_TOKENS` to 2,048 per call and `AI_TOTAL_REQUEST_TIMEOUT_MS` to 25,000 ms; configured values may differ. The theoretical default output ceiling is therefore up to 4,096 generated tokens across two calls, not expected consumption.
- Embedding retrieval can make up to six unique requests (three waves of two, due to the six-item shortlist and pairwise concurrency); each embedding request times out at 12 seconds. Each vector aggregate has an 8-second DB `maxTimeMS`. Actual p50/p95 latency and token consumption are unknown.
- `generateJSON` returns token usage but `assessWriting` currently discards it. Logs do not capture token totals, so a defensible actual token/cost estimate requires non-content metrics in a later approved change.
- Provider configuration enforces free-tier-only mode and excludes the paid OpenAI route ([config.ts](../lib/ai/config.ts#L14-L27)). Expected provider charges are $0 only while selected providers' free quotas/terms are honored; embedding quota and provider free-tier changes remain external constraints.

### Unverified items

- Actual detection output/count for the reported submission.
- Whether Validation rejected the two items and, if so, which fields failed.
- Actual verifier verdicts and candidate references for that request.
- Production provider/model selected, retry/fallback count, token usage, embedding availability, vector scores, and latency.
- Whether the issue is reproducible with the exact submission under current provider configuration.

No business logic, tests, provider settings, embedding configuration, vector threshold/index, frontend, persistence, or idempotency code was changed for this audit.

---

<a id="source-writing-independent-detection-implementation-md"></a>

## Triển khai Writing AI: Independent Detection và Hybrid RAG

**Tài liệu nguồn:** `writing-independent-detection-implementation.md`


**Ngày:** 2026-12-04
**Trạng thái:** Đã triển khai và kiểm tra bằng mocked regression tests. Không chạy live-provider test.

### Architecture trước / sau

#### Trước

```text
Một LLM call (detection)
  -> strict validation trực tiếp trên từng output
  -> tối đa 6 RAG lookups
  -> verifier có thể reject dù retrieval rỗng
  -> lưu feedback
```

Detection chỉ trả về một mảng không gắn sentence; code không thể biết câu nào đã được xem và không thể tìm lỗi bị bỏ sót. Category phải trùng chính xác enum. Quote được dò trên toàn bài; thiếu occurrence với quote lặp sẽ bị loại. `rejected` từ verifier có thể xóa feedback mà không cần bằng chứng từ bài viết.

#### Sau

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

### Thay đổi đã triển khai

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

### Detection contract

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

### Normalization và strict validation

#### Quy tắc normalization

- Canonicalize kind/category/severity không phân biệt hoa thường; hỗ trợ alias phổ biến như `grammar_error`, `spelling_error`, `structure`, `vocab`, `language-error`.
- Chuẩn hóa errorCode sang dạng uppercase underscore; chỉ giữ code có trong taxonomy và phù hợp category. Code sai/không rõ bị bỏ riêng, không làm mất correction còn hợp lệ.
- Trim trường chuỗi và áp dụng giới hạn độ dài. Không sửa text nguồn hoặc Unicode-normalize quote.
- SentenceId hợp lệ sẽ giới hạn quote search trong câu đó. SentenceId không hợp lệ bị reject, không fallback dò một câu khác.
- Nếu sentenceId thiếu, chỉ resolve khi quote/occurrence xác định được đúng một vị trí. Quote lặp không có đủ thông tin bị reject.
- Occurrence được tính trong phạm vi sentenceId; anchor offsets được tạo từ vị trí substring nguyên văn trong bài.
- Không bịa quote, replacement, criterion hoặc reference.

#### Validation rejection codes

Các code đang dùng: `MALFORMED_FEEDBACK`, `UNKNOWN_KIND`, `INVALID_FIELD_TYPE`, `FIELD_TOO_LONG`, `MISSING_EXPLANATION`, `INVALID_SENTENCE_ID`, `QUOTE_NOT_FOUND`, `AMBIGUOUS_OCCURRENCE`, `INVALID_OCCURRENCE`, `MISSING_QUOTE`, `INVALID_CATEGORY`, `MISSING_REPLACEMENT`, `INVALID_REPLACEMENT`, `INVALID_SEVERITY`, `INVALID_CRITERION`, `MISSING_SUGGESTION`, `UNEXPECTED_FIELD`.

Log phát rejection theo tổng số và map code → count, cùng `requestId`; khi cần phân biệt field, key có dạng `INVALID_FIELD_TYPE:category`. Không ghi giá trị nội dung bị loại. ErrorCode không hợp lệ được đếm riêng trong `normalizationWarningCounts`.

### Verification policy

| Verdict | Kết quả |
|---|---|
| `confirmed` | Giữ correction. Chỉ đính kèm references mà candidate identity/version khớp và verifier đánh dấu `relevant`. |
| `uncertain` | Giữ correction ban đầu; reference vẫn chỉ được thêm nếu được xác minh độc lập. |
| `rejected` có căn cứ | Chỉ loại nếu sentenceId khớp, reasonCode hợp lệ, reason cụ thể, evidence quote là substring nguyên văn của câu và bao gồm quote đang xét. |
| `rejected` thiếu căn cứ / malformed | Giữ feedback như chưa xác minh; ghi count `rejectedWithoutEvidence` và `REJECTED_WITHOUT_GROUNDED_EVIDENCE`. |
| Verifier unavailable | Giữ feedback; không gắn reference chưa được xác minh. |

ReasonCode không được xem là bằng chứng tự thân. Hiện không lưu trạng thái verification riêng trong MongoDB/UI; feedback giữ nguyên nếu chưa xác minh, tránh schema change ngoài phạm vi.

### Files changed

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

### Regression test results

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

#### Mocked trace (không phải live provider)

Với mock `requestId=11111111-1111-4111-8111-111111111111`, test ghi nhận: 3 sentences; 3 raw/normalized/valid feedback; 0 rejection; 0 metadata/vector refs; 3 no-reference feedback; 3 `uncertain`; 3 final feedback. Mock provider khai báo 280 token ở detection và 290 ở verification; tổng latency quan sát trong process test khoảng 15 ms.

Đây chỉ là kiểm tra correlation/log shape trong mocked runtime. **Không dùng kết quả này để khẳng định Groq/Gemini thực tế phát hiện đủ ba lỗi.** Live provider test chưa chạy. Incident cũ tiếp tục được đánh dấu **UNVERIFIED** vì không có runtime evidence của cùng requestId.

### Token usage và latency

- Luồng bình thường: một detection `generateJSON` và tối đa một batched verification `generateJSON`. Không thêm LLM call cho mỗi feedback. Provider retry/fallback giữ nguyên config.
- Token counts thật được log từ `AIResult.usage` nếu provider trả về. Test mock dùng số 280/290 chỉ để xác nhận observability; không đại diện token tiêu thụ thực tế.
- RAG chạy tối đa cho 20 feedback có anchor, concurrency 2 và cache lookup giống nhau. Vì vậy tối đa 20 embedding requests / 10 batches khi mọi feedback khác nhau. Mỗi embedding request timeout 12 giây; vector aggregate giới hạn 8 giây. Trường hợp xấu lý thuyết có thể gần 200 giây cho retrieval batches, chưa tính database metadata lookup và hai LLM stages. Đây là giới hạn latency cần đo trên deployment thực; số thực tế thường thấp hơn khi có cache, early response hoặc ít feedback.
- Token dùng cho detection tăng vì gửi toàn bài kèm sentence map để có thể trả sentenceId. Không có live measurements hoặc giá/quota provider thực để tính chi phí tiền chính xác. Chế độ free-tier-only được giữ nguyên; quota miễn phí vẫn phụ thuộc provider.

### Limitations còn lại

- LLM có thể bỏ sót lỗi dù prompt yêu cầu kiểm tra từng câu; coverage tự báo cáo không thể chứng minh đã kiểm tra đủ. Nếu detector chỉ trả một lỗi thì hệ thống không tự suy diễn các lỗi còn lại.
- Không chạy live-provider acceptance test, nên chưa xác nhận model/provider đang cấu hình thật có trả đủ ba corrections hay tuân thủ contract ổn định.
- Incident requestId/raw response/runtime logs chưa có; Detection, Validation hay Verification là nguyên nhân thực tế vẫn **UNVERIFIED**.
- Full retrieval cho tối đa 20 feedback có thể tăng latency/quota; cần đo staging trước khi thay đổi concurrency hoặc giới hạn.
- ReasonVi của verifier chỉ dùng để quyết định nội bộ sau khi qua kiểm tra quote/reasonCode; trạng thái chưa xác minh không được persist riêng vì không cần schema change cho yêu cầu này.

### Rollback instructions

Hoàn tác riêng các thay đổi của implementation này; không revert toàn workspace vì trước đó đã có thay đổi chưa commit.

1. Khôi phục phần thay đổi trong `lib/writing/assess.ts`, `lib/writing/rule-search.ts`, `lib/writing/error-taxonomy.ts`, `package.json`, `tests/writing-feedback-assessment.test.ts`, `tests/writing-feedback-fixtures.ts`, và `tests/writing-rule-search.test.ts` bằng cách revert đúng các hunk thuộc task này.
2. Xóa các module mới `lib/writing/preprocess.ts`, `lib/writing/detection-contract.ts`, `lib/writing/feedback-normalizer.ts`, `lib/writing/feedback-validator.ts`, `lib/writing/verify-feedback.ts`, cùng report implementation này nếu rollback đầy đủ được yêu cầu.
3. Không rollback `components/skills/WritingWorkspace.tsx`, submission route, schema, persistence hoặc các file admin/import; chúng không thuộc implementation này.
4. Chạy lại `npm run typecheck` và `npm run test:writing` sau rollback.

---

<a id="source-writing-regression-recheck-md"></a>

## Writing AI regression recheck

**Tài liệu nguồn:** `writing-regression-recheck.md`


**Ngày kiểm tra:** 2026-12-04

**Phạm vi:** Source Writing AI, regression tests liên quan và ba lệnh kiểm thử được yêu cầu. Chỉ audit; không thay đổi source hoặc test. Không gọi live LLM.

### Kết luận

`assessWriting` **đã được khôi phục** và hiện điều phối Detection → Normalization → Validation → Hybrid RAG → Contextual Verification → Final feedback. `npx tsc --noEmit` pass. Mock MongoDB trong `writing-rule-search.test.ts` đã phân biệt metadata aggregate với vector aggregate; toàn bộ test file này pass trong lần chạy.

`npm run test:writing` có **56 tests: 52 PASS / 4 FAIL**. Ba failures liên quan đến references phù hợp bị bỏ khi verifier trả `uncertain`; một failure do quote/replacement có khoảng trắng biên không được normalize như assertion kỳ vọng. Feedback correction vẫn được giữ trong các trường hợp KB rỗng, vector score thấp và vector retrieval unavailable. Không thể kết luận hệ thống hoạt động chính xác cho live provider vì không chạy LLM thật.

Không có finding P1 được xác nhận trong phạm vi lần recheck này. Có hai lỗi P2 ảnh hưởng references/normalization và một lỗ hổng P3 về test coverage.

### Findings

#### P2 — References đã được verifier đánh dấu relevant bị bỏ khi correction verdict không phải `confirmed`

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

#### P2 — Normalization không trim quote/replacement nhưng test yêu cầu trim

**Evidence**

- Normalizer cố ý giữ nguyên `quote` và `replacement`; chỉ các trường khác được trim ([feedback-normalizer.ts](../lib/writing/feedback-normalizer.ts#L176)).
- Test đưa `quote: " I has "` và `replacement: " I have "` rồi mong anchor quote `"I has"` và replacement `"I have"` ([writing-feedback-assessment.test.ts](../tests/writing-feedback-assessment.test.ts#L218)).
- Quote có khoảng trắng không xuất hiện nguyên văn trong câu gốc nên `resolveAnchor` từ chối record; test nhận 2 feedback thay vì 3 ở dòng 232.

**Nguyên nhân gốc:** Contract giữa prompt/test và normalizer không thống nhất. Prompt yêu cầu quote nguyên văn, trong khi test mong normalization loại khoảng trắng biên. Không có thay đổi text gốc hay offset source.

**Đề xuất sửa:** Thực hiện normalization an toàn trên field do model trả về: có thể trim khoảng trắng biên khi quote sau trim khớp chính xác một substring trong sentence tương ứng; sau đó tính lại anchor từ source nguyên bản. Trim replacement chỉ theo contract đã chốt, không tự suy diễn nội dung. Giữ rejection nếu quote sau trim vẫn mơ hồ hoặc không khớp. Không sửa assertion chỉ để ép test pass.

#### P3 — Chưa có regression test riêng cho verdict `revised`

**Evidence**

- Source có nhánh `revised`, evidence gate và `revalidateRevision` dùng lại normalization/strict validation, giữ nguyên anchor/identity ([verify-feedback.ts](../lib/writing/verify-feedback.ts#L211), [dòng 529–560](../lib/writing/verify-feedback.ts#L529)).
- Các test hiện có bao phủ `uncertain`, `rejected`, `NO_KB_REFERENCE`, sai sentenceId, hallucinated references và provider failure; không có fixture trả verdict `revised` và kiểm tra replacement đã sửa / revision không hợp lệ.

**Tác động:** Typecheck không chứng minh logic revision đúng; trường hợp revised thành công và fallback về original chưa được xác nhận tự động.

**Đề xuất sửa:** Thêm test cho revision hợp lệ giữ nguyên anchor, revision đổi vị trí/quote bị từ chối và giữ feedback gốc, replacement không hợp lệ, category/errorCode malformed, cùng reference không được tái sử dụng sau khi correction đổi. Không thay đổi logic chỉ để đáp ứng test.

### Kiểm tra yêu cầu cụ thể

#### Pipeline và contract

| Thành phần | Kết quả |
|---|---|
| `assessWriting` | Đã export tại [assess.ts](../lib/writing/assess.ts#L102); route có thể import hàm. |
| Detection | Một `generateJSON` call với toàn bài, sentence map, taxonomy, criteria và coverage ([assess.ts](../lib/writing/assess.ts#L111)). Contract dùng chung từ [detection-contract.ts](../lib/writing/detection-contract.ts#L48). |
| Sentence-aware | `Intl.Segmenter` tạo IDs và offsets; các test English/French, Unicode và source slicing pass. Coverage chỉ được ghi nhận, không dùng để tự thêm feedback. |
| Normalization/validation | Mỗi record normalize rồi strict validate riêng; lỗi một record không làm mất record khác ([assess.ts](../lib/writing/assess.ts#L126)). Sai sentenceId/quote/occurrence vẫn bị reject. |
| Hybrid RAG | Metadata và vector retrieval song song ở [rule-search.ts](../lib/writing/rule-search.ts#L808); threshold hiện tại giữ nguyên. Caller bắt lỗi mỗi candidate và tiếp tục với references rỗng ([assess.ts](../lib/writing/assess.ts#L64)). |
| Verification | Tối đa một batched call nếu có candidate; lỗi provider hoặc malformed envelope giữ feedback ban đầu ([assess.ts](../lib/writing/assess.ts#L136)). |
| Final feedback | Kết quả verification được nối lại theo feedback ID; feedback assignment/word-limit không bị đưa vào contextual verifier ([assess.ts](../lib/writing/assess.ts#L151)). |

#### Verdicts

- **confirmed:** Giữ correction; attach references nếu identity/version khớp và verifier đánh dấu `relevant`.
- **revised:** Chỉ nhận revision language-error khi evidence grounded và replacement/category/anchor vượt qua normalization cùng strict validation; nếu không, giữ original như uncertain. Source có triển khai, nhưng **chưa có regression test revised**.
- **rejected:** Chỉ loại khi evidence quote là substring của câu, bao gồm anchor, cùng reason text/code hợp lệ. Không đủ evidence thì giữ original và tăng `rejectedWithoutEvidence`.
- **uncertain:** Giữ correction. Tuy nhiên, lỗi P2 nêu trên làm mất references đã được xác nhận relevant ở verdict này.
- **Không có KB reference:** `NO_KB_REFERENCE` không thuộc allowlist; test xác nhận feedback không bị loại.

Lưu ý: grounded-evidence gate kiểm tra nguồn gốc/định dạng evidence, không thể tự chứng minh lập luận ngôn ngữ của LLM đúng. Không chạy live model để đánh giá độ chính xác ngữ nghĩa.

#### MongoDB mock và retrieval fallback

- [writing-rule-search.test.ts](../tests/writing-rule-search.test.ts#L182) phân loại aggregate có `$vectorSearch` thành vector pipeline; aggregate còn lại là metadata pipeline. Hai nhóm có results/errors riêng và test giữ danh sách pipeline để assert.
- Toàn bộ retrieval tests trong `test:writing` pass, bao gồm metadata giữ lại khi embedding fail, metadata giữ lại khi vector unavailable, vector giữ lại khi metadata lỗi, merge/version/provenance, empty success và cả hai nhánh unavailable.
- Pipeline integration tests xác nhận **feedback** vẫn còn khi KB rỗng, vector score thấp, vector unavailable và embedding lỗi. Riêng embedding failure test fail ở **citation** bị mất, không phải feedback bị mất.

### Kết quả lệnh kiểm thử

| Lệnh | Kết quả |
|---|---|
| `npx tsc --noEmit` | **PASS**, exit code 0. |
| `npm run test:writing` | **FAIL — 56 tests: 52 pass, 4 fail.** Ba lỗi references ở [test lines 165, 179, 204](../tests/writing-feedback-assessment.test.ts#L165); một lỗi normalization ở [line 232](../tests/writing-feedback-assessment.test.ts#L232). Toàn bộ tests `writing-rule-search.test.ts` pass. |
| `git diff --check` | **FAIL**, exit code 2: trailing whitespace tại [writing-admin.tsx](../components/admin/skills/writing-admin.tsx#L283), ngoài phạm vi Writing AI logic được audit. |

`git status --short` trước audit cho thấy nhiều source/test/doc đã modified hoặc untracked. Không revert hay sửa các thay đổi đó; trong audit này chỉ tạo báo cáo.

### Đề xuất sửa theo thứ tự

1. Sửa `keepOriginal` để giữ references đã được xác minh độc lập với correction verdict; chạy lại ba assertions references và test “uncertain”.
2. Đồng bộ normalization contract cho quote/replacement whitespace; chỉ resolve anchor từ exact substring của source và không sửa source text.
3. Bổ sung test deterministic cho `revised` thành công và fallback an toàn.
4. Cân nhắc dùng [feedback-consolidator.ts](../lib/writing/feedback-consolidator.ts#L59) thay cho helper `consolidate` cục bộ trong [assess.ts](../lib/writing/assess.ts#L45), hoặc kiểm thử rõ trường hợp dedupe/narrowing để tránh hai implementation lệch nhau.
5. Chạy lại đúng ba lệnh trên; chỉ coi regression suite đạt khi cả 56+ tests liên quan pass. Sau đó kiểm tra lại trailing whitespace ngoài phạm vi riêng nếu được phê duyệt.

### Giới hạn

- Không chạy live LLM, browser hoặc deployment.
- Mock providers/retrieval chỉ xác nhận code path theo fixtures; không chứng minh LLM production phát hiện đủ correction.
- Không có runtime evidence của incident production cùng requestId; kết luận về incident cụ thể vẫn **UNVERIFIED**.
