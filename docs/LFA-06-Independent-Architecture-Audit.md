# LFA-06 — Independent Architecture Audit

**Loại công việc:** Independent, read-only architecture review
**Ngày:** 2026-12-07
**Phạm vi:** Writing AI từ submission API đến persistence và editor highlighting
**Change ID:** LFA-06

## 1. Executive Summary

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

## 2. Current Architecture

### 2.1 Submission-to-feedback flow

1. `WritingWorkspace` gửi văn bản, HTML, requestId và prompt version đến submission route [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:84).
2. Route xác thực user, tạo khóa attempt ổn định theo user/prompt/requestId, kiểm tra prompt version, lưu revision `processing/completed/failed`, gọi `assessWriting()` và serialize revision [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts:42).
3. Route replay trả lại revision completed hiện có theo idempotency; route không xem lại provider nếu revision đã completed [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts:92).
4. `assessWriting()` tạo context, word-limit feedback và dispatch theo `WRITING_LFA_ENABLED === "true"` [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts:32), [assessment-context.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/assessment-context.ts:39).
5. Khi LFA bật, production runner truy xuất note RAG tùy chọn, chạy assessment/review, project feedback và append word-limit feedback [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:9).
6. Mongo schema validate anchor, revision ownership và feedback kind; existing revisions/submissions vẫn compatible với common feedback schema [WritingAttempt.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/WritingAttempt.ts:16), [writing/schemas.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/writing/schemas.ts:65).
7. UI chỉ render language/prompt/style feedback đã được filter; LFA `assessed`/`verified` đều có thể render language feedback, nhưng không hiển thị internal status như trạng thái verification [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:27).
8. Editor lấy anchor exact offsets và dựng ProseMirror decorations; invalid/unsafe anchor không highlight [editor-highlight.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/editor-highlight.ts:20).

### 2.2 LFA execution

- Số logical calls: một call `direct`; hoặc primary call + independent secondary call/review. Có independent fallback nếu primary call thất bại; primary và secondary không được trùng provider [llm-first.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/experimental/llm-first.ts:98).
- Trong review, data có `draft.correctedText`; review cũng nhận toàn bộ original text, sentence map, task criteria và reference notes. Đây là một cross-model self-review, không phải legacy detector+candidate+verification [llm-first.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/experimental/llm-first.ts:111).
- Provider gateway áp dụng free-tier policy, provider list, timeout/retry; production LFA overrides primary/fallback thành provider chính xác cho từng logical call [llm-first-production.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/llm-first-production.ts:32), [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts:64).

### 2.3 Legacy execution

Nhánh legacy có detection call, candidate normalization/retrieval, second verification call, optional secondary recovery, native/legacy resolution, và final consistency [legacy-assessment.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/pipeline/legacy-assessment.ts:39). Khi gate LFA tắt, đường chạy vẫn chọn nhánh này. Vì lý do này, legacy components không được coi là unreachable chỉ vì production hiện đang chạy LFA theo gate.

## 3. Dependency Graph

### 3.1 Metrics measured

| Scope | TypeScript files | LOC |
|---|---:|---:|
| `lib/writing/` | 38 | 9.239 |
| `lib/ai/` | 6 | 2.137 |
| Writing submission API routes | 4 | 298 |
| `src/models/` (toàn bộ models scope, không chỉ Writing) | 22 | 2.332 |
| `components/skills/` | 18 | 7.058 |
| Writing tests | 11 | 6.242 |

`lib/writing/` có **123 relative import edges** được đo bằng static TypeScript import/from matching. Không tính package imports, dynamic import alias, hay call graph. Không phát hiện SCC/circular relative import trong snapshot này.

### 3.2 Major modules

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

### 3.3 Direct/indirect dependencies

- LFA production: `assess.ts` -> `llm-first-production.ts` -> `llm-first.ts` + `rule-search.ts` + `atomic-edit.ts` + `assessment-context.ts` + `lfa-projection.ts`.
- LFA `rule-search.ts` phụ thuộc `embedding.ts`, `types.ts`, `error-taxonomy.ts`.
- Legacy: `legacy-assessment.ts` trực tiếp điều phối 11 module; nó dùng candidate lifecycle, registry, verification, knowledge context, resolver, recovery và final builder.
- Persistence: submission route -> `WritingAttempt`/`WritingPrompt` -> shared Writing schema [WritingAttempt.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/WritingAttempt.ts:47), [writing/schemas.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/src/models/writing/schemas.ts:65).
- Highlight: `WritingWorkspace` -> `ActivityEditor`/shared feedback anchor -> `editor-highlight.ts` [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx:114), [editor-highlight.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/editor-highlight.ts:48).
- Dynamic imports: `assess.ts` động import đúng một production branch; legacy hoặc LFA module được tải tùy gate [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts:46).

### 3.4 Circular dependencies and dead-code assessment

- **Không đo được circular dependency hiện tại** trong static relative graph của `lib/writing/`.
- Không có đủ bằng chứng để gọi legacy modules “unreachable”: chúng được selected tại runtime qua feature gate và được import/test trực tiếp.
- Candidate modules có thể giảm reachability sau khi gate migration hoàn tất, nhưng phải migration parity trước.
- `detection-contract.ts`, `feedback-processing.ts`, `verify-feedback.ts` và toàn bộ stage legacy có zero hoặc chỉ legacy callers; vẫn không phải dễ remove trước một rollback gate.
- `writing-llm-first.test.ts` không nằm trong `test:writing`. Đây là test-only coverage gap, không phải module dead code.
- `scripts/benchmark-writing-llm-first.ts` là benchmark-on-demand; không được package script hóa.

## 4. Complexity Metrics

- `lib/writing/` ~9.239 LOC gồm cả LFA, legacy và RAG.
- `rule-search.ts` alone ~2.545 LOC; đây là RAG/admin shared infrastructure, không phải legacy detector.
- Legacy orchestration khoảng 442 LOC, còn hàng nghìn LOC phụ thuộc.
- LFA production core thực tế khoảng 208 LOC (132 + 37 + 39 + 43 atomic edit), trước các shared module.
- Logical LLM calls trong LFA: 1 direct; tối đa 2 review; primary failure cũng dùng 2 independent logical calls.
- Retrieval: tối đa một pre-assessment RAG retrieval trong production LFA khi knowledge gate bật; review không thực hiện retrieval bổ sung.
- Validation stages LFA: envelope, correction shape, exact sentence/quote/occurrence, overlap/atomic simulation, correctedText consistency, extreme rewrite, feedback budget, task criteria, partial-sentence recovery.
- Gateway retries: HTTP/retry nằm ngoài logical call; có thể tạo nhiều HTTP attempts nhưng không làm assessment call vượt quá hai logical decisions.

## 5. Legacy Module Classification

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

## 6. Feature Parity Matrix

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

## 7. Architectural Risks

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

## 8. Alternative Architecture Comparison

### A. Minimal cleanup

Giữ cả hai pipeline, đổi tên LFA, tách projection, thêm test script và xóa naming duplication.

- Maintainability: trung bình
- Correction quality: không đổi
- Runtime: ít thay đổi
- Effort: thấp-trung
- Regression: thấp
- Rollback: cao
- **Nhận định:** phù hợp trước khi có parity evidence.

### B. Complete migration to a single LFA pipeline

Xóa legacy assessment/stages sau parity gate.

- Maintainability: cao
- Correction quality: phụ thuộc benchmark và live review
- Runtime: thấp hơn nhánh legacy
- Effort: cao
- Regression: cao
- Rollback: chỉ an toàn với git/release gate
- **Nhận định:** mục tiêu dài hạn phù hợp.

### C. Further consolidation

Gộp RAG, atomic edit, exact projection, provider review thành một “all-in-one validator”.

- Maintainability: thấp hơn nếu vocabulary/provenance/inngestion mixed
- Correction quality: chưa chứng minh tăng
- Runtime: không chắc giảm
- Effort: cao
- Regression: rất cao
- Rollback: kém
- **Nhận định:** không khuyến nghị; gộp guard không tạo invariant, chỉ làm root lớn hơn.

**Recommendation:** chọn **A trước, sau đó B theo các Change ID**, không chọn C.

## 9. Recommended Target Architecture

1. Một public entry `assessWriting()` giữ backward compatibility.
2. Một LFA production module làm assessment/review adapter.
3. Chỉ một envelope core: exact quote/occurrence/sentenceId, corrected text, feedback, task feedback.
4. Chỉ một shared exact-edit primitive: sentence segmentation, atomic simulation, overlap, anchor narrowing và correctedText consistency.
5. RAG là optional supporting retrieval, không gate corrections.
6. Provider gateway giữ free-tier/free-provider/fallback policy.
7. Student feedback model giữ language/prompt/style kinds và exact anchors; internal status không render.
8. Legacy stage modules được giữ trong một compatibility window, sau đó xóa chỉ khi parity và live benchmark đạt.

## 10. Proposed File Removal and Modification List

### Modify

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

### Candidate deletion after approval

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

## 11. Implementation Roadmap

### LFA-06A — Test and naming cleanup

- Add LFA test file to configured suite.
- Rename/move LFA modules out of `experimental/`.
- Merge `lfa-projection.ts` or state it clearly as compatibility.
- Acceptance: typecheck, test:writing, direct LFA test 25/25, no provider call increase.
- Rollback: revert package/module moves.

### LFA-06B — LFA benchmark parity

- Benchmark grammar, spelling, vocabulary, structure, EN/FR, assignment, word-limit, dependent edits and clean text.
- Compare with legacy only as a measurement reference, not as correctness oracle.
- Acceptance: no regression on exact anchors, correctedText, task feedback, provider fallback, 1/2 logical calls.
- Rollback: keep legacy gate.

### LFA-06C — Semantic safety evidence

- Create live and mock fixtures for subject/polarity/action/intent and excessive rewrite.
- Determine whether one cross-model review is sufficient; do not add third call by default.
- Acceptance: no subject/polarity/action/intent changes and no assignment rewrite.
- Rollback: keep gate.

### LFA-06D — Legacy isolation

- Mark legacy modules behind a compatibility-only gate.
- Remove test-only imports and move remaining shared helpers.
- Acceptance: LFA route and direct tests pass with legacy branch unavailable in build.
- Rollback: feature gate.

### LFA-06E — Legacy removal

- Delete legacy modules only after parity/live evidence and release approval.
- Update imports, tests and docs.
- Acceptance: full writing suite, test:writing, typecheck, diff check and live smoke.
- Rollback: release branch/tag containing legacy modules.

## 12. Regression and Rollback Strategy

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

## 13. Actual Validation Results

- `npm run typecheck`: **PASS** — `tsc --noEmit` exit code 0.
- `npm run test:writing`: **PASS** — 254 tests passed, 0 failed.
- Direct LFA test: **PASS** — `tests/writing-llm-first.test.ts`, 25 passed, 0 failed.
- `git diff --check`: **PASS** for tracked worktree changes, exit code 0.
- No source code modified for this audit.
- Live provider/UI: not executed as a live AI production validation in this audit. The authenticated Writing route could not be used without session credentials; no live PASS claimed.

## 14. Limitations and Unverified Assumptions

- Static metrics use relative imports and LOC physical lines; they do not represent runtime call frequency or dynamic alias imports.
- The 123-edge graph is static, not a call graph.
- Mock tests prove structural behavior, not live provider quality.
- `.env.local` effective values and live provider credentials were not exposed or treated as evidence.
- Legacy removal parity is not proven end-to-end.
- Knowledge references in LFA remain unverified; RAG is supporting context only.
- The source worktree contains prior UWI/LFA changes; audit does not revert or retest every prior report claim.
- Live HTTP/DB/worker behavior is not fully established.

## 15. Final Recommendation

**Adopt LFA-06A through LFA-06C as a controlled minimal cleanup before any legacy deletion.**

The current architecture has a valid LLM-First production core and should not be expanded with new verification layers or “single mega-validator.” It also cannot currently justify complete legacy removal because semantic parity, live provider quality, RAG references and partial recovery need benchmark evidence.

Recommended sequence:

1. Add LFA test to standard suite.
2. Rename/relocate LFA modules.
3. Measure live and mock quality with fixed benchmarks.
4. Keep rollback gate and legacy modules isolated.
5. Delete legacy modules in a later approved Change ID only after migration parity.
