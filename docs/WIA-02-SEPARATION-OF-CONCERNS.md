# WIA-02 — Separation of Concerns

## 1. Executive Summary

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

## 2. Baseline Test Results

Trước thay đổi:

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 140/140 PASS.
- `git diff --check`: PASS.
- Worktree đã có thay đổi WIA-01 trên `assess.ts`, `detection-contract.ts`, `verify-feedback.ts`, `provider.ts` và assessment test. WIA-02 giữ nguyên thay đổi hiện có và không hoàn tác chúng.

Sau thay đổi:

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 143/143 PASS.
- `git diff --check`: PASS.

## 3. AS-IS Architecture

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

## 4. TO-BE Architecture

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

## 5. Assessment Sequence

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

## 6. Module Responsibilities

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

## 7. Stage Input/Output Contracts

### Assessment Context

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

### Detection Stage

Input: `AssessmentContext`.

Output:

- detection envelope
- provider/model/usage
- knowledge rules
- payload/instruction/duration sizes

### Candidate Lifecycle

Input: context và Detection result.

Output:

- valid candidates
- consolidated candidates
- targeted candidates
- retrieval diagnostics
- trace map
- normalization/validation counts and rejection reasons

### Verification Stage

Input: context, candidates, detection provider, knowledge rules, recovery gate.

Output:

- existing `VerificationResult`
- provider/model/usage
- cross-model flag
- compact/payload/duration metadata
- secondary findings

### Recovery Stage

Input: context, secondary findings, primary candidates, final verification feedback.

Output:

- recovered feedback
- accepted/rejected counts

### Final Feedback Builder

Input: context, consolidated/final/recovered candidates, traces, retrieval and verification summaries.

Output:

- public `WritingFeedback[]`
- completed/terminal/final logs

## 8. Candidate Lifecycle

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

## 9. File Change Inventory

### Change IDs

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

## 10. Behavior Preservation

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

## 11. Diagnostics Preservation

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

## 12. Regression Test Results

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

## 13. Known Issues

- `assess.ts` còn khoảng 393 dòng vì vẫn xử lý pre-verification scope, provider unavailable logging, verification result mapping và completed orchestration. Đây không còn là God Module logic nhưng còn có thể được rút gọn thêm ở WIA-03.
- `verify-feedback.ts` vẫn 1171 dòng. WIA-02 intentionally chưa tách verification responsibilities sang nhiều module để tránh behavioral drift.
- Candidate lifecycle trace remains in memory only; no persisted trace.
- Recovered candidates remain `unverified`.
- False positive `I have eaten breakfast` policy không thay đổi.
- Contextual tense and coordinated corrections policy không thay đổi.

## 14. Deferred Changes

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

## 15. Rollback Instructions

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

## 16. Circular Dependency and Public API Check

No circular dependency introduced:

- pipeline modules depend on existing Writing contracts/modules.
- `verify-feedback.ts` does not depend on pipeline modules.
- pipeline modules do not import `assess.ts`.
- public `assessWriting()` remains exported from `assess.ts`.
- public exports in `verify-feedback.ts` remain unchanged.

## 17. Final Acceptance Decision

**PASS — WIA-02 Technical Acceptance**

Structural refactor has completed with existing behavior preserved in mocked/unit regression tests and no AI contract/provider/RAG/schema changes.

Not claimed: linguistic live-AI acceptance. Live testing remains for the user.
