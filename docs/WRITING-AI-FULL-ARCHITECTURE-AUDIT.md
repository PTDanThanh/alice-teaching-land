# FULL ARCHITECTURE AUDIT — WRITING AI / KF06 PHASE 5

Ngày audit: 2026-12-05

Phạm vi: source code thực tế, import graph, test suite local và cấu hình provider.
Ràng buộc: audit read-only. Không sửa implementation, không live AI request, không ghi database, không commit.

## 1. Executive Summary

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

## 2. Current Architecture

### 2.1 Source Code Inventory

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

### 2.2 Dependency Graph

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

## 3. AS-IS Pipeline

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

## 4. Separation of Concerns

### Detection

- **CONFIRMED:** Detection nhận full text, sentences, chunks, taxonomy và knowledgeRules; build instructions yêu cầu đọc toàn văn và từng sentence. [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
- **CONFIRMED:** Detection không sửa source text. Candidate edit xảy ra sau bằng normalize/validate/simulation.
- **CONFIRMED:** `knowledgeRules` chỉ là optional context; code Detection vẫn chạy independent.
- **SUSPECTED:** Prompt quá dài và bao gồm quá nhiều yêu cầu; risk instruction dilution, long-context omission và malformed JSON.

### RAG

- **CONFIRMED:** Pre-detection retrieval không phụ thuộc detected category/errorCode. [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L1934).
- **CONFIRMED:** Targeted issue retrieval vẫn yêu cầu quote/category/errorCode/replacement [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L658-L760); đây là secondary retrieval, không phải pre-detection.
- **CONFIRMED:** Metadata search skips without valid errorCode. Trong targeted retrieval, invalid taxonomy không block vector [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L658-L663).
- **CONFIRMED:** `retrieveCandidates` cache theo issue key category+quote+sentence+errorCode+replacement+explanation [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L88-L112).
- **SUSPECTED:** Caching có thể giảm duplicate retrieval, nhưng cache key quá chi tiết; candidate với cùng rule nhưng text khác vẫn gọi riêng.
- **CONFIRMED:** Mỗi candidate gửi references cùng rule đầy đủ trong verification data; compact mode giảm examples xuống một.

### Normalization

- **CONFIRMED:** Normalizer giữ quote/replacement exact, canonicalizes enum and errorCode [feedback-normalizer.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-normalizer.ts#L136-L252).
- **CONFIRMED:** Normalizer có recovery invalid occurrence theo unique quote [feedback-normalizer.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-normalizer.ts#L72-L124).
- **SUSPECTED:** Chấp nhận recovered candidate nhưng cảnh báo chỉ nằm trong logs; không có `candidateTrace` serialized cho operator UI.

### Validation

- **CONFIRMED:** Structural validation exact source slice [feedback-validator.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-validator.ts#L22-L108).
- **CONFIRMED:** Validation không tự xác minh ngôn ngữ; đó là verification.

### Verification

- **CONFIRMED:** Independent provider có thể được yêu cầu bằng `AI_WRITING_CROSS_MODEL_ENABLED`. Mỗi logical call vẫn qua cùng AI gateway and task routing.
- **CONFIRMED:** Cross-model guard rejects if returned provider equals detection provider [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L410-L412).
- **CONFIRMED:** Verification response có nhiều task: candidate verdict, analysis, revision, evidence, references, plus additionalFeedback.

### Coverage Recovery

- **CONFIRMED:** Secondary findings trong cùng response không được promoted verified [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L415-L430).
- **CONFIRMED:** Overlap guard rejects recovery candidate if anchor overlaps existing/final/recovered candidate.
- **SUSPECTED:** Candidate rejected in verification may not be preserved for recovery because `occupied` uses original candidates and final, không thêm rejected replacement as recoverable context.

### Final Guard

- **CONFIRMED:** Unsafe candidates remove replacement and references, explanation is replaced with manual review text [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L544-L548).
- **CONFIRMED:** Final feedback không expose replacement unsafe.
- **SUSPECTED:** Explanation từ primary/revision có thể mâu thuẫn category/replacement nếu verifier response không pass all four analysis fields; incomplete confirmation is unverified/unsafe theo guard.

---

## 5. Root Cause Analysis

### ARCH-001 — `assess.ts` là orchestration God Module

- **Severity:** High
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L149-L570)
- **Evidence:** Một function điều phối 10 giai đoạn, kiểm tra environment gates, log, state, recovery, final.
- **Root cause:** Thiếu service boundary Candidate Lifecycle/VerificationOrchestrator.
- **Impact:** Khó test, khó trace, rủi ro state/ordering.
- **Recommended solution:** Tách `assessWriting` thành pipeline service; module CandidateLifecycle, VerificationBatch, Recovery, Persistence.
- **Confidence:** CONFIRMED.
- **Verification:** Review function complexity/import; existing test suite; no runtime data needed.

### ARCH-002 — Correction scope guard có thể quá bảo thủ

- **Severity:** High
- **File:** [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L263-L350)
- **Evidence:** Guard rejects boundary duplication and whole-sentence context loss. Nó đặc biệt nhạy với replacement dài hoặc copy suffix.
- **Root cause:** Lexical heuristics dùng LCS/token repetition thay vì dependency/combined edit simulation.
- **Impact:** Valid coordinated corrections có thể bị unsafe.
- **Recommended solution:** Dùng atomic edit simulation; cho phép controlled expansion only; test overlap with real LLM revisions.
- **Confidence:** CONFIRMED.
- **Verification:** `KF06 blocks...` and `allows safe multiword...` tests pass [writing-feedback-assessment.test.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/tests/writing-feedback-assessment.test.ts#L1125-L1181).

### ARCH-003 — Verifier không convert sentence-level correction thành atomic correction

- **Severity:** Critical
- **File:** [buildVerificationInstructions](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L1015) and [revalidateRevision](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420)
- **Evidence:** Contract cho phép revision.quote/replacement, nhưng không có default decomposition algorithm; verifier có thể trả full-sentence replacement.
- **Root cause:** Verifier được yêu cầu vừa analyze vừa output correction revision, không có atomic edit plan.
- **Impact:** Case 1/3: `cook`/`tell` correction có thể become unsafe or dropped.
- **Confidence:** SUSPECTED without live response.
- **Verification:** Add tests for full-sentence revision and two coordinated atomic replacements.

### ARCH-004 — One JSON response combines verification and coverage recovery

- **Severity:** High
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L409)
- **Evidence:** Same call asks for `verifications` và `additionalFeedback`; compact payload remains up to 17,831 chars in observed log.
- **Root cause:** Two logical tasks share one JSON contract/output.
- **Impact:** Larger output schema, malformed/truncated JSON risk, and recovery can be lost with verification.
- **Confidence:** SUSPECTED.
- **Verification:** Schema/response tests and provider truncation instrumentation.

### ARCH-005 — `AI_INVALID_JSON` not differentiated from truncation/parser/schema failures

- **Severity:** High
- **File:** [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L527-L540)
- **Evidence:** `JSON.parse(content)` catches all parse failures and maps to `AI_INVALID_JSON`; explicit finish reason handling maps Groq `length` and Gemini `MAX_TOKENS` to `AI_OUTPUT_TRUNCATED`.
- **Root cause:** Parser error is normalized away; no raw prefix/expected JSON length/finish reason retained.
- **Impact:** Log from Phase 5 cannot prove malformed vs truncated vs provider behavior.
- **Confidence:** CONFIRMED for classification; root of observed case NOT VERIFIED.
- **Verification:** Preserve bounded diagnostic such `finishReason`, content length and JSON parse offset; do not log content.

### ARCH-006 — Verification has no overall retry budget/response size budget

- **Severity:** Medium
- **File:** [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L180-L202), [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L568-L615)
- **Evidence:** Total 25 s default, per-provider timeout 20 s, max retries 1. Candidate payload can be compact or original.
- **Root cause:** No size-aware output token allocation or batched split for long context.
- **Impact:** 14.86 s verification and 32.573 k original payload are consistent with overload/truncation risk.
- **Confidence:** CONFIRMED for budget; NOT VERIFIED that long context caused observed invalid JSON.
- **Verification:** Log provider finish reason and timing before and after response.

### ARCH-007 — Coordinated-verbatim candidates can be dropped at overlap stage

- **Severity:** High
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L415-L430), [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420-L488)
- **Evidence:** Revision expansion rejects overlap with occupied/accepted candidates.
- **Root cause:** Overlap is treated as a duplicate; coordinated replacement spans may legitimately cover neighboring atomic errors.
- **Impact:** Case 2/3 may keep one verb and lose the second.
- **Confidence:** SUSPECTED.
- **Verification:** Test a single span `wake up early and go` vs two atomic `wake/go` edits.

### ARCH-008 — RAG targeted retrieval can repeat knowledge across candidates

- **Severity:** Medium
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L88-L112), [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L2381)
- **Evidence:** Cache is issue-keyed, not rule-keyed. Verification candidate data embeds each reference's full rule/example.
- **Root cause:** No shared reference dictionary for batched verification.
- **Impact:** Token/retrieval duplication and payload growth.
- **Confidence:** CONFIRMED.
- **Verification:** Count unique entryIds vs attached references in live logs.

### ARCH-009 — metadata targeted retrieval depends on valid errorCode

- **Severity:** Medium
- **File:** [rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts#L658-L665)
- **Evidence:** Metadata branch returns empty when no errorCode; vector remains independent.
- **Root cause:** Metadata retrieval is issue taxonomy-specific.
- **Impact:** Case 4 `eatted` may miss a relevant rule if category/errorCode classification differs.
- **Confidence:** CONFIRMED in code; actual miss NOT VERIFIED.
- **Verification:** Unit test eatted and contextual classification.

### ARCH-010 — Candidate loss stages not serialized in a compact lifecycle report

- **Severity:** Medium
- **File:** [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L220-L324), [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L544-L570)
- **Evidence:** Rich logs exist but only in development. No persisted candidate lifecycle ID beyond feedbackId.
- **Root cause:** Internal traces are request-local maps and not persisted.
- **Impact:** Production incidents are hard to diagnose.
- **Confidence:** CONFIRMED.
- **Verification:** Existing lifecycle tests and logs; audit no historical log file found.

### ARCH-011 — Frontend can hide feedback in failed/processing states

- **Severity:** Medium
- **File:** [WritingWorkspace.tsx](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/components/skills/WritingWorkspace.tsx#L219-L222)
- **Evidence:** Feedback only rendered completed; processing/failed states replace list.
- **Root cause:** UI state has no partial feedback rendering.
- **Impact:** Candidate persistence should reveal feedback; UI cannot show partial recovery on failed status.
- **Confidence:** CONFIRMED for UX behavior; NOT VERIFIED as loss of feedback.
- **Verification:** Route test success/failure; inspect revision API.

### ARCH-012 — Persistence turns any assessment exception into failed with empty feedback

- **Severity:** High
- **File:** [submissions/route.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/app/api/skills/writing/[id]/submissions/route.ts#L145-L164)
- **Evidence:** Catch sets feedback=[] and assessmentStatus=failed on any thrown exception.
- **Root cause:** No partial-result persistence; assess returns no best-effort result on catastrophic provider failure.
- **Impact:** Losing prior candidate output can produce 503 and no feedback even if pre-detection/detection succeeded.
- **Confidence:** CONFIRMED.
- **Verification:** Route test `recovers assessment failures as a failed revision`.

---

## 6. Candidate Lifecycle Analysis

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

## 7. AI Gateway Audit

### Routing

- `AI_FREE_TIER_ONLY=true`, paid disabled, monthly budget zero, provider allow-list and confirmed providers enforced [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L104-L180).
- Task route uses `AI_WRITING_ASSESSMENT_PRIMARY/FALLBACK`, otherwise generic providers [config.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/config.ts#L104-L180).
- Cross-model verification swaps primary and removes fallback per call [assess.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/assess.ts#L387-L412).

### JSON

- Groq: `response_format.json_object`, `max_completion_tokens`.
- Gemini: `responseMimeType.application/json`, `maxOutputTokens`.
- Groq/Gemini finish reasons explicitly detect truncation.
- Generic response length 32k check before JSON parse [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L527-L540).

### Errors

- `AI_OUTPUT_TRUNCATED`: confirmed provider finish reason.
- `AI_INVALID_JSON`: thrown only by `JSON.parse` failure after non-empty content; not HTTP failure or output truncation if finishReason exposed normally.
- `AI_INVALID_RESPONSE`: empty, non-string or >32k content.
- `AI_ALL_PROVIDERS_FAILED`: no provider success after retries.
- Schema validation failure: module validator throw `AI_SCHEMA_INVALID` [provider.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/ai/provider.ts#L680-L721).
- HTTP failure: `AI_HTTP_*`.

### Observed Phase 5 `AI_INVALID_JSON`

Không thể xác nhận loại nguyên nhân. Căn cứ source:

- Không có raw response/finishReason trong report.
- 32.573k original, 17.831k compact might indicate large input, not necessarily output truncation.
- Gemini `MAX_TOKENS` and Groq `length` would already classify truncation if those fields arrive.
- `JSON.parse` failure can include malformed JSON, incomplete JSON from provider, incompatible parser, or schema envelope with trailing text.
- 14.860 ms and 10 final feedback are consistent with provider call completing but invalid JSON, but are insufficient evidence.

---

## 8. Prompt and Contract Audit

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

## 9. RAG Audit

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

## 10. Correction Integrity Audit

### Coordinated corrections

- [feedback-consolidator](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/feedback-consolidator.ts#L59) compares actual edit spans.
- [validateCorrectionScope](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L263) prevents boundary duplication.
- [revalidateRevision](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L420) permits exact expanded quote only if unique and inside evidenceQuote.
- This is strong against unsafe copy, but no explicit atomic multi-edit model exists.

### Overlap

- Consolidator dedups exact edit but no general parse of dependent edits.
- Verifier revision rejects overlap with any occupied/accepted anchor.
- Recovery rejects overlap with existing/final/recovered anchors.
- Two coordinated verbs can be represented by separate candidates or one expanded anchor; current architecture supports both only partially.

### Temporal consistency

- Detection instruction covers context temporal [detection-contract.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/detection-contract.ts#L49-L98).
- Verification instructions cover preceding/following tense [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L1015).
- No deterministic temporal check.

### Category mismatch

- Confirmed verdict requires `analysis.classification=pass`, but revised category is revalidated [verify-feedback.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/verify-feedback.ts#L659-L1014).
- If verifier uses whole-sentence correction, scope/analysis may be incomplete and candidate becomes unverified/unsafe.

---

## 11. Test Results

### Executed

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: PASS, 140/140.
- `git diff --check`: PASS.
- Suite includes provider routing 2 tests, rule-search 63 tests, assessment 58 tests, rich-text 2 tests, and additional embedding/serialization/route suites.

### Coverage strengths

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

### Coverage gaps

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

## 12. Architectural Technical Debt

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

## 13. Proposed TO-BE Architecture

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

### TO-BE stage contracts

1. **Preprocess:** return sentences, chunks, original offsets only.
2. **RAG:** candidate rules and reference dictionary.
3. **Detection:** independent, returns `Finding[]` with exact quote and atomic replacement.
4. **Candidate lifecycle:** normalization/validation/consolidation as pure pipeline stages.
5. **Verification:** batched logical call; returns verdict, atomic edit plan, evidence, reference verdict.
6. **Recovery:** derived from missing coverage and unverified candidates; deterministic overlap and scope guard.
7. **Final guard:** verify explanation/replacement/category consistency.
8. **Persistence:** save partial status/result if provider recovers after first stage; only set failed on fatal assessment failure.

### Data contracts

- `FindingInput`: feedbackId, sentenceId, quote, optional occurrence, atomic replacement, category, errorCode.
- `ReferenceDictionary`: entryId→title/ruleVi/examples, once per request.
- `VerificationOutput`: per-feedback verdict and optional atomic edits.
- `CandidateTrace`: detection/normalization/validation/consolidation/retrieval/scope/verification/recovery statuses.

---

## 14. AS-IS vs TO-BE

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

## 15. Prioritized Implementation Roadmap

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

## 16. Findings Summary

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

## 17. Final Recommendation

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
