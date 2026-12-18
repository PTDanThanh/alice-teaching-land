# UWI-01B — Deep Data-flow and Decision Lifecycle Audit

## 1. Executive Summary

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

## 2. AssessmentContext Structure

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

## 3. State Ownership Map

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

## 4. Candidate Information Loss Matrix

### Raw detection to normalized

Source: `normalizeFeedback`

- Exact lines: `lib/writing/feedback-processing.ts:137-306`
- Identity: none; lifecycle assigns UUID later.
- Preserved: category, ErrorCode, quote, replacement, explanation, severity.
- Discarded: unknown fields.
- Overwritten: category aliases normalized, kind canonicalized, ErrorCode normalized.
- Lost: original raw representation after return.

### Normalized to validated

Source: `validateNormalizedFeedback`

- Exact lines: `lib/writing/feedback-processing.ts:308-391`
- Identity: UUID assigned by lifecycle.
- Preserved: anchor exact offsets, replacement, category, ErrorCode, explanation, severity.
- Discarded: raw occurrence/context fields except anchor context and normalized fields.
- Overwritten: feedback `status=open`, `revisionId`, `id`.

### Validated to consolidated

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

### Consolidated to candidate

Source: `runCandidateLifecycle`

- Exact lines: `lib/writing/pipeline/candidate-lifecycle.ts:197-379`
- Preserved: winner feedback ID, sentence ID, references.
- Discarded: `consolidatedAll` can differ from capped list, but alternatives already removed.
- Independent IDs for losing duplicates do not survive.

### Candidate to verification

Source: `applyVerificationResponse`

- Exact lines: `lib/writing/verify-feedback.ts:686-1032`
- Preserved: candidate ID and revision ID for revised candidate.
- Discarded: old references on revision; revised object clears `references`.
- Overwritten: replacement, category, ErrorCode, explanation, verification status.

### Candidate to recovery

Source: `runRecoveryStage`

- Exact lines: `lib/writing/pipeline/recovery-stage.ts:25-168`
- Identity: recovery UUID new, not tied to rejected candidate.
- Preserved: exact anchor, replacement, category, ErrorCode, explanation.
- Discarded: knowledge references.
- Verification status forced to `unverified`.

### LIVE-05 exact consolidation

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

## 5. Decision Ownership Matrix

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

## 6. Verdict Semantics Matrix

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

## 7. Revision Evidence Branch Analysis

### `evidenceIsGrounded`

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

### `revalidateRevision`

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

### Conflict and unsafe branches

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

## 8. Revision–Recovery Interaction Analysis

### Scenario A — Coordinated verb agreement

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

### Scenario B — Cross-sentence temporal context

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

### Scenario C — Parallel structure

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

## 9. Knowledge Decision Lifecycle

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

## 10. Guard Responsibility Analysis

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

## 11. Function-level Dependency Graph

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

### Independent state containers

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

### Repeated transformations

- Raw normalize → validate in initial lifecycle.
- Recovery normalize → validate.
- Revision normalize → validate.
- Scope validation in lifecycle, verification and recovery.
- Reference resolution in retrieval and verification.
- Combined anchor validation in verification and final consistency.
- Taxonomy normalization in validation and final consistency.

## 12. Test Gap Matrix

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

## 13. Consolidated Root Causes

### UWI01B-F001 — Alternative hypothesis destruction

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

### UWI01B-F002 — Candidate state is distributed across maps and arrays

- **Finding ID:** UWI01B-F002
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/assess.ts`
- **Function:** `assessWriting`
- **Line range:** 71-410
- **Minimal source excerpt:** independent `coverage`, `retrievalById`, `candidateDataById`, `final`, `counts`, `recovered`, `recoveryMetadata`.
- **Impact:** Multiple representations can diverge; no centralized authoritative transition history.
- **Confidence:** High.

### UWI01B-F003 — Revision evidence and revision validity are separate gates

- **Finding ID:** UWI01B-F003
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/verify-feedback.ts`
- **Function:** `applyVerificationResponse`, `revalidateRevision`
- **Line range:** 360-600 and 763-982
- **Impact:** A valid revision can be rejected by evidence, and evidence can ground a revision span without full independent linguistic proof.
- **Related test:** repeated anchors, revision conflicts, unsafe revisions.
- **Confidence:** High.

### UWI01B-F004 — Recovery cannot independently verify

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

### UWI01B-F005 — Rejected candidates become tombstones

- **Finding ID:** UWI01B-F005
- **Severity:** High
- **Status:** Confirmed
- **Exact file:** `lib/writing/pipeline/recovery-stage.ts`
- **Function:** `runRecoveryStage`
- **Line range:** 36-38, 97-106
- **Impact:** A rejected candidate blocks same-anchor recovery even though original error may remain.
- **Related test:** `WIA05 recovery respects remaining budget and original rejected anchors`.
- **Confidence:** High.

### UWI01B-F006 — Final guard can neutralize after verification

- **Finding ID:** UWI01B-F006
- **Severity:** Medium
- **Status:** Confirmed
- **Exact file:** `lib/writing/correction/final-consistency.ts`
- **Function:** `analyzeFinalCorrections`, `runFinalConsistency`
- **Line range:** 14-63, 108-220
- **Impact:** Verified feedback can become unsafe in final combined simulation or incomplete group.
- **Related test:** final guard and recovery group tests.
- **Confidence:** High.

### UWI01B-F007 — Reference reconciliation uses both retrieval hypotheses and final correction

- **Finding ID:** UWI01B-F007
- **Severity:** Medium
- **Status:** Confirmed
- **Exact file:** `lib/writing/verify-feedback.ts`
- **Function:** `applyVerificationResponse`
- **Line range:** 965-982
- **Impact:** Reference attachment may change after revision, but diagnostics can retain both retrieval and disposition signals.
- **Related test:** KGV07 and KGV03.
- **Confidence:** High.

## 14. Remaining Evidence Gaps

1. Exact live provider responses for KGV-10 scenarios.
2. Runtime effective environment flag values.
3. Live MongoDB retrieval and embedding behavior.
4. Multi-candidate shared revision provider response.
5. Which provider performs verification in cross-model mode.
6. Real performance of compact payload reference dictionary.
7. Full browser network response for UI references.
8. Exact observed `REVISION_WITHOUT_GROUNDED_EVIDENCE`, `SEMANTIC_MISMATCH` branch under live provider.

## 15. Architecture Decision Readiness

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

## Final Audit Status

- Production source modifications: **ZERO**
- Live LLM providers called: **ZERO**
- Embedding services called: **ZERO**
- MongoDB writes/reads: **ZERO**
- Typecheck: **Passed**
- Writing regression suite: **200/200 passed**
- `git diff --check`: **Passed**
