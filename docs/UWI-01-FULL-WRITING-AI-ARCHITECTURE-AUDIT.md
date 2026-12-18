# UWI-01 — Full Writing AI Architecture Audit

## 1. Executive Summary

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

## 2. Audit Scope and Limitations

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

## 3. Current Architecture Diagram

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

## 4. Actual End-to-end Execution Flow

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

## 5. Source File and Module Inventory

### Inventory

- 44 Writing-related source files trong lib/writing, Writing API và frontend.
- Tổng 8.243 dòng trong các module đã đo.
- 163 test cases trong các file `tests/writing-*.test.ts`.

### Modules lớn nhất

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

## 6. Dependency Graph

- `submissions/route.ts -> assess.ts`
- `assess.ts -> detection-stage -> rule-search`
- `assess.ts -> candidate-lifecycle -> feedback-processing -> rule-search`
- `candidate-lifecycle -> verify-feedback`
- `assess.ts -> verification-stage -> verify-feedback -> reference-dictionary`
- `assess.ts -> recovery-stage -> feedback-processing -> atomic-edit`
- `assess.ts -> final-feedback-builder -> final-consistency`

Fan-out cao nhất thuộc `verify-feedback.ts`, `rule-search.ts`, `assess.ts` và `candidate-lifecycle.ts`.

## 7. Data Transformation Matrix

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

## 8. Candidate Lifecycle State Diagram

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

## 9. Responsibility Ownership Matrix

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

## 10. Knowledge Lifecycle Analysis

- Pre-detection retrieval chạy theo document/context.
- Targeted retrieval cache theo category, quote, sentence, errorCode và replacement.
- Cross-category shared rules được bổ sung khi sentence/quote matching tồn tại.
- Reference dictionary deduplicate entryId/version.
- Final reference chỉ được attach nếu provider xác nhận relevant và reference tương thích candidate/revision.

Retrieval thành công không đồng nghĩa rule được áp dụng đúng ngữ cảnh. Applicability vẫn phụ thuộc verification.

## 11. Revision and Recovery Analysis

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

## 12. Validation and Guard Analysis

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

## 13. Context Engineering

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

## 14. Redundant and Legacy Logic Findings

- Old candidate lifecycle đã được split, nhưng `feedback-processing.ts` và `verify-feedback.ts` vẫn có normalize/validate theo cùng pipeline.
- `assess.ts` duy trì nhiều diagnostic maps và result state riêng.
- `verify-feedback.ts` kết hợp verification và reference reconciliation.
- `rule-search.ts` lớn 2.545 dòng, kết hợp metadata, keyword, vector, ranking và budgets.
- UI có reference type nhưng không có reference presentation.

Không đủ bằng chứng xác nhận tính legacy của toàn bộ module. Một số duplicate là guard theo different phase.

## 15. LIVE-01 to LIVE-05 Root Cause Analysis

### LIVE-01 — Coordinated Verb Agreement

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

### LIVE-02 — Cross-sentence Temporal Context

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

### LIVE-03 — Parallel Structure

**Observed:** Chỉ `decided studying -> decided to study`; companion `improving -> improve` missing.

**Confirmed mechanics:**

- Revision span có thể expand exact anchor.
- Existing test confirms exact grounded revision có thể produce complete correction.

**Unconfirmed:**

- Runtime verifier response
- Evidence grounding
- Secondary recovery execution

**Confidence:** Suspected / Medium

### LIVE-04 — Exact Anchor Resolution

**Observed:** Correct repeated anchor được chọn nhưng remains unverified.

**Confirmed mechanics:**

- Repeated clear cần context/evidence targeting exact occurrence.
- Missing ErrorCode làm targeted metadata lock không đầy đủ.
- Ungrounded revision giữ original correction và có thể unverified.

**Suspected cause:**

- Missing ErrorCode làm metadata retrieval thiếu taxonomy lock.
- `REVISION_WITHOUT_GROUNDED_EVIDENCE`.

**Confidence:** Confirmed mechanics / Live outcome Not Reproduced

### LIVE-05 — Contextual Classification

**Observed:** `eatted`, `forgetted`, `homewrok` corrections correct and verified.

**Confirmed mechanics:**

- Consolidation có spelling-first tie-break.
- Cross-category candidate retrieval tồn tại.
- Verification có thể revise category và reconcile references.
- Test suite xác nhận revised `spelling -> grammar` cho `eatted`.

**UI finding:**

- `FeedbackList` không render `references`.

**Confidence:** Suspected / Medium

## 16. Architecture Complexity and Performance

### Logical LLM calls

- Detection: 1 logical call.
- Verification: 1 logical call nếu có candidate hoặc recovery enabled.
- Upper logical flow: 2 calls.

### Physical provider attempts

- Detection và verification có thể retry và fallback.
- `AI_MAX_RETRIES=1` cho tối đa 2 attempt per provider.
- Cross-model verification yêu cầu provider khác detection provider.

### Retrieval và database

- Pre-detection retrieval có thể dùng metadata, keyword, vector và embeddings.
- Targeted retrieval chạy theo batch candidate và có cache.
- MongoDB query count runtime chưa được đo.
- Exact runtime query counts cần development logs/live DB diagnostics.

### Complexity

- 44 source files
- Một số module orchestration lớn
- Compact/deduplicated payloads is justified by payload bounds
- Independent normalization, evidence, scope và atomic guards tạo validation cost

## 17. Regression Test Results

### Commands

| Command | Result |
|---|---|
| `git status --short` | Existing dirty workspace captured |
| `npm run typecheck -- --pretty false` | Passed |
| `npm run test:writing` | 200/200 passed |
| `git diff --check` | Passed |

### Coverage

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

## 18. Consolidated Findings Register

### UWI01-F001 — Consolidation can replace alternative hypotheses

- **Severity:** High
- **Status:** Confirmed mechanism / Live replay Not Reproduced
- **File:** `lib/writing/feedback-processing.ts`
- **Function:** `preference`, `consolidateFeedback`
- **Source evidence:** Spelling candidate được ưu tiên trước grammar cho cùng edit.
- **Technical impact:** Alternative hypothesis có thể mất trước verification.
- **Affected stages:** Normalization, consolidation, retrieval, verification.
- **Related tests:** KGV07, contextual revision tests.
- **Confidence:** High for mechanism, Medium for LIVE-05 cause.

### UWI01-F002 — Revised outcomes require strict grounded evidence

- **Severity:** High
- **Status:** Confirmed
- **File:** `lib/writing/verify-feedback.ts`
- **Function:** `applyVerificationResponse`
- **Source evidence:** `revised` chỉ thành verified nếu evidence/revision/context checks pass.
- **Technical impact:** Legitimate revision có thể bị suppress hoặc giữ unverified.
- **Affected stages:** Verification, revision, final feedback.
- **Related tests:** repeated anchor, revision conflict, revision without evidence.
- **Confidence:** High.

### UWI01-F003 — Missing ErrorCode biases metadata retrieval

- **Severity:** Medium
- **Status:** Confirmed mechanism
- **File:** `lib/writing/pipeline/candidate-lifecycle.ts`
- **Function:** `retrieveCandidates`
- **Source evidence:** `errorCode` chỉ được truyền khi candidate có field này.
- **Technical impact:** Targeted metadata retrieval loses taxonomy lock.
- **Affected stages:** Targeted retrieval, verification references.
- **Confidence:** High.

### UWI01-F004 — Recovery is not independently verified

- **Severity:** High
- **Status:** Confirmed
- **File:** `lib/writing/pipeline/recovery-stage.ts`
- **Function:** `runRecoveryStage`
- **Source evidence:** Recovery feedback được marked `unverified`.
- **Technical impact:** Secondary detection phụ thuộc deterministic structural validation.
- **Affected stages:** Secondary detection, recovery, final feedback.
- **Related tests:** secondary detection và recovery group tests.
- **Confidence:** High.

### UWI01-F005 — Reference data is not exposed in UI

- **Severity:** Medium
- **Status:** Confirmed
- **File:** `components/skills/WritingWorkspace.tsx`
- **Function:** `FeedbackList`
- **Source evidence:** UI renders category, status, anchor, explanation và suggestion nhưng không render `item.references`.
- **Technical impact:** Backend references không visible.
- **Affected stages:** Frontend feedback rendering.
- **Confidence:** High.

### UWI01-F006 — Verification module concentrates too many responsibilities

- **Severity:** Medium
- **Status:** Confirmed
- **File:** `lib/writing/verify-feedback.ts`
- **Evidence:** 1.206 dòng; scope, contract, revision, evidence, references và instructions cùng tồn tại.
- **Technical impact:** Complexity cao và trách nhiệm chồng lấn.
- **Affected stages:** Verification/revision/reference reconciliation.
- **Confidence:** High.

### UWI01-F007 — Provider failure falls back safely but loses confidence

- **Severity:** Medium
- **Status:** Confirmed
- **File:** `lib/writing/assess.ts`
- **Function:** `assessWriting`
- **Evidence:** Verification failure retains existing candidates as unverified hoặc unsafe.
- **Technical impact:** Feedback vẫn visible nhưng confidence degraded.
- **Affected stages:** Verification, persistence, UI.
- **Related tests:** provider failure tests.
- **Confidence:** High.

## 19. Architectural Assessment

**Conclusion: B — Current architecture is viable but requires responsibility and data-flow consolidation.**

Lý do:

- End-to-end orchestration rõ ràng.
- Immutable assessment context tồn tại xuyên suốt stage.
- Anchor và atomic edit guards khá đầy đủ.
- Cross-model verification và recovery đã được tách.
- Major issues chủ yếu là consolidation preference, revision evidence, reference reconciliation và oversized responsibility modules.
- Chưa đủ bằng chứng để thay thế toàn bộ architecture.

## 20. Unresolved Questions and Required Evidence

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

## Final Summary

- **Total confirmed findings:** 7
- **Suspected findings:** 3
- **Critical findings:** 0
- **High-severity findings:** 3
- **Regression test results:** 200 Writing tests passed; typecheck passed; diff check passed
- **Audit limitations:** No live LLM, MongoDB, embeddings hoặc original runtime logs
- **Production source files modified by this audit:** **ZERO**
