# WIA-04 Implementation Report

## Acceptance Status

**PASS — WIA-04 Technical Acceptance**

WIA-04 đã hoàn thành ở mức mocked/contracts technical acceptance. Không triển khai live AI, không ghi MongoDB, không claim linguistic live acceptance.

## 1. Executive Summary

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

## 2. Baseline Test Results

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

## 3. Existing AI Contract Analysis

AS-IS trước WIA-04:

- Detection đã có exact quote and occurrence normalization.
- Verification response dùng một envelope với `verifications`, mỗi record dùng `correction.verdict`.
- `correction` có `analysis`, `evidenceQuote`, `reasonVi`, `reasonCode`, `revision`, và per-candidate `references`.
- Verification processing đã có grounded evidence, repeated quote guards và WIA-03 atomic revision/decomposition.
- Payload lặp rule details trong từng candidate/reference.
- Provider đã có WIA-01 finishReason/responseChars/parseOffset, nhưng invalid/truncated terminal behavior chỉ được normalize ở một số tầng.

## 4. AS-IS và TO-BE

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

## 5. Detection Contract V2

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

## 6. Verification Contract V2

Discriminated contract:

- `confirmed`: không có revision; yêu cầu evidence/analysis hợp lệ.
- `revised`: yêu cầu revision object hợp lệ.
- `rejected`: yêu cầu reasonCode và grounded evidence.
- `uncertain`: không tự verified.

Existing internal parser được giữ backward-compatible. WIA-04 thêm application-side `parseVerificationRecordV2` để validate record identity và verdict shape; existing `applyVerificationResponse` tiếp tục là consumer behavior authority.

Contradictory confirmed/revision hoặc failed analysis không được verify.

## 7. Atomic Correction Integration

WIA-04 không thay đổi WIA-03 engine.

Reuse:

- `simulateAtomicEdits`
- `decomposeRevision`
- `guardFinalCorrections`
- Existing `revalidateRevision`

WIA-04 chỉ chuẩn hóa AI instructions để AI ưu tiên revision trên candidate quote thay vì full-sentence replacement.

## 8. English/French Language Propagation

Source of truth vẫn là `AssessmentContext.prompt.language`.

Đã thêm `buildVerificationContractInstructions(language)` để truyền:

- `en`: English rule set.
- `fr`: French conjugation/agreement/accent/apostrophe rules.

Tiếng Pháp không phụ thuộc Knowledge Base rule. Payload vẫn chứa `language` ở detection và verification.

## 9. Shared Reference Dictionary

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

## 10. Payload Optimization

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

## 11. Evidence and Verdict Consistency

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

## 12. JSON Reliability

Provider behavior đã phân biệt:

- `AI_INVALID_JSON`: malformed JSON parse.
- `AI_OUTPUT_TRUNCATED`: provider finish reason `length`/`MAX_TOKENS`.
- `AI_CONTENT_BLOCKED`: safety/content filter.
- `AI_INVALID_RESPONSE`: empty/invalid response shape.
- `AI_HTTP_429`, `AI_HTTP_503`, `AI_DEADLINE_EXCEEDED`, `AI_ALL_PROVIDERS_FAILED`: existing gateway taxonomy.

WIA-04 giữ JSON mode/provider-native settings hiện tại. Không thêm JSON repair, regex closing, eval hoặc repair LLM call.

Mocked test xác nhận Groq malformed JSON vs finishReason length produce distinct terminal outcomes.

## 13. Provider Compatibility

- Groq JSON mode unchanged.
- Gemini JSON responseMimeType unchanged.
- Cross-model routing unchanged.
- Retry/fallback policy unchanged.
- Free-tier policy unchanged.
- Terminal provider error code được preserve khi no successful provider remains, giúp `AI_INVALID_JSON` và `AI_OUTPUT_TRUNCATED` không bị lost thành generic all-providers-only.

No provider maxOutputTokens, timeout or retry count changed.

## 14. File Change Inventory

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

## 15. Payload Diagnostics

Development-only existing verification payload logs now include:

- `verificationPayloadCharsBefore`
- `verificationPayloadCharsAfter`
- `referenceDictionaryCount`
- `candidateReferenceCount`
- `duplicateReferenceCount`
- `payloadReductionPercent`

No raw student text or raw provider response is logged by default.

## 16. Backward Compatibility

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

## 17. Regression Results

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

## 18. Known Issues

- Shared Reference Dictionary is fully built and compact payload uses `referenceIds`; non-compact payload remains backward-compatible and may retain existing repeated candidate reference fields.
- Provider terminal code preservation is limited to final provider outcome; retry/fallback behavior remains unchanged.
- Mocked tests do not prove provider real-life JSON reliability.
- Language propagation is implemented in instructions/payload; actual provider correctness remains live-testing scope.

## 19. Deferred Changes

Deferred:

- WIA-05 Candidate Recovery Engine.
- WIA-06 Final Consistency Engine.
- WIA-07 Live Benchmark.
- Additional provider JSON schema.
- Output budget increase.
- MongoDB or public schema changes.
- Frontend changes.

## 20. Rollback Instructions

Rollback WIA-04 only:

1. Remove `lib/writing/contracts/`.
2. Restore `verification-stage.ts` to WIA-03 payload behavior.
3. Restore `buildVerificationInstructions(language)` call/signature to WIA-03.
4. Restore provider terminal error handling to WIA-03 behavior.
5. Remove WIA-04 test additions.
6. Re-run TypeScript, Writing suite and `git diff --check`.

Do not rollback WIA-01, WIA-02 or WIA-03 changes.

## 21. Final Acceptance Decision

**PASS — WIA-04 Technical Acceptance**

All local technical acceptance criteria met. This is not a live linguistic acceptance or live provider compatibility claim.

---

# WIA-04 Post-Implementation Integration Audit

## Audit scope

Audit thực tế không dừng ở exported parser. Kết quả dựa trên call path [assess.ts](../lib/writing/assess.ts), [detection-stage.ts](../lib/writing/pipeline/detection-stage.ts), [verification-stage.ts](../lib/writing/pipeline/verification-stage.ts), và response processing [applyVerificationResponse](../lib/writing/verify-feedback.ts).

Không chạy live AI, không ghi MongoDB, không sửa WIA-05.

## WIA04-AUDIT-01 — Detection Parser Integration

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

## WIA04-AUDIT-02 — Verification Parser Integration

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

## WIA04-AUDIT-03 — Reference Dictionary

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

## WIA04-AUDIT-04 — Contract Complexity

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

## WIA04-AUDIT-05 — Provider Error Compatibility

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

## Files modified during post-audit

| File | Change |
|---|---|
| [detection-contract.ts](../lib/writing/detection-contract.ts) | Integrated V2 detection parser in `readDetectionResponse`. |
| [detection-stage.ts](../lib/writing/pipeline/detection-stage.ts) | Pass valid sentence IDs to parser. |
| [reference-dictionary.ts](../lib/writing/contracts/reference-dictionary.ts) | Added response normalization for `referenceId` and legacy entryId/version. |
| [verification-stage.ts](../lib/writing/pipeline/verification-stage.ts) | Integrated V2 record filtering, normalized reference IDs, reduced candidate rule content. |
| [writing-feedback-assessment.test.ts](../tests/writing-feedback-assessment.test.ts) | Added production parser and reference mapping tests. |

No source in RAG, database, frontend, Knowledge Base, WIA-05 or correction engine changed.

## Audit findings

| Audit ID | Status | Severity | Finding |
|---|---|---|---|
| WIA04-AUDIT-01 | PASS | High | Previous parser isolation defect fixed in real Detection call path. |
| WIA04-AUDIT-02 | PASS | High | Previous parser isolation defect fixed; existing evidence/atomic processor remains authority. |
| WIA04-AUDIT-03 | PASS | High | Dictionary now enters payload and response IDs map to public references. 2-candidate may grow, 10/20 shrink. |
| WIA04-AUDIT-04 | PARTIAL PASS | Medium | Payload contract remains measurable and evidence-rich; compact mode still carries redundant candidate fields. |
| WIA04-AUDIT-05 | PASS | Medium | Provider error distinctions remain separate and terminal state does not alter fallback policy. |

## Regression results

- `npx tsc --noEmit`: PASS.
- `npm run test:writing`: 161/161 PASS.
- `git diff --check`: PASS.
- `git status --short`: inspected.
- New untracked files: contract/pipeline/correction/docs and existing untracked scripts; no database or live provider execution.

## Remaining limitations

- 2-candidate dictionary payload can be larger by 69 chars.
- Non-compact 10-candidate payload still can carry candidate sentence/simulation fields.
- No live provider schema compatibility test.
- No live token or latency measurement.
- WIA-05 recovery engine remains deferred.

## Final acceptance decision

**PASS — WIA-04 Post-Implementation Integration Audit**

The isolated-parser defect was confirmed and fixed. WIA-04 contract V2 now participates in both production Detection and Verification paths, while existing normalization, grounded evidence, atomic correction and final guard remain the behavior authority.
