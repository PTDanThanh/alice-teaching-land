# UWI-01C — Unified Writing Intelligence Architecture Design

## 1. Executive Summary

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

## 2. Architecture Options Evaluation

### Option A — New Unified State Plus Minimal Orchestration Changes

Advantages:

- Eliminates most distributed candidate representations.
- Preserves existing public DTO and prompt/provider routing.
- Reuses existing stage implementations.
- Limits migration risk.

Costs:

- `verify-feedback.ts` and `assess.ts` still require responsibility cleanup.
- Revision and recovery must adopt the same candidate state.

Verdict: **Preferred**.

### Option B — New End-to-end UWI Module

Advantages:

- A single conceptual implementation.
- Strong ownership boundaries.

Costs:

- Violates preferred incremental direction.
- Adds parallel logic and migration risk.
- Would duplicate existing RAG, parsing and guards.

Verdict: **Rejected**.

### Option C — Keep Current Architecture and Add More Heuristics

Advantages:

- Lowest immediate implementation change.

Costs:

- Fixed consolidation preference remains.
- Alternative hypotheses remain lossy.
- Distributed state remains.
- The same inconsistency patterns remain likely.

Verdict: **Rejected**.

## 3. Selected Architecture and Rationale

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

## 4. Proposed Candidate State Model

### 4.1 Interfaces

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

### 4.2 State invariants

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

## 5. Unified Decision Contract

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

## 6. Hypothesis Management

### Merge rule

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

### Hypothesis record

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

### LIVE-05 merge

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

### Bounds

- Maximum hypotheses per candidate: 4.
- Maximum competing replacements: 3.
- Maximum candidates: existing 20 feedback limit.
- If bounds are exceeded, preserve the smallest set of materially distinct category/replacement hypotheses and archive rejected excess hypotheses with provenance.

Student output remains one feedback item for the accepted candidate.

## 7. Correction Resolution

The existing revision and recovery logic should be coordinated in one correction resolver conceptually split by two inputs:

1. Verification revisions for existing candidates.
2. Secondary findings for missing corrections.

### Candidate resolution rules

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

### Dependent corrections

All members of a dependency group must:

- Have exact original anchors.
- Have non-overlap ranges.
- Pass structural atomic simulation.
- Share one dependency group ID.
- Be accepted or suppressed together.

If one member is unsafe, rejected, missing or budget-capped, the whole group is suppressed.

Structural simulation remains structural only. It is never used to label grammatical correctness.

### Two logical LLM calls

Call 1: Detection.

Call 2: Verification and secondary detection in one existing `generateJSON` call.

Call 2 output should carry:

- `verifications[]`
- `additionalFeedback[]`
- optional `dependentCorrections[]`

No extra logical verification call is added for recovery.

## 8. Knowledge Lifecycle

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

## 9. Responsibility Ownership Matrix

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

## 10. Target Architecture Diagrams

### Target architecture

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

### End-to-end sequence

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

### Candidate lifecycle state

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

### Data transformation matrix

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

## 11. Existing File Migration Matrix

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

## 12. Logic Removal and Reuse Plan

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

## 13. Complexity and Performance Budget

### Logical LLM calls

- Detection: 1.
- Verification + secondary detection: 1.
- Maximum: 2.

No additional verification call for recovery findings.

### Retrieval

- Pre-detection retrieval: at most existing configured retrieval budget.
- Targeted retrieval: maximum 2 candidates per existing batch pattern.
- Cache by effective edit and classification alternatives.
- Reference dictionary remains deduplicated by entryId/version.

### Embeddings

- No new embedding call in candidate registry design.
- Existing targeted/pre-detection feature flags remain.
- Vector retrieval budgets remain request-scoped.

### MongoDB

- No added persistence queries.
- Existing candidate retrieval and reference retrieval queries remain.
- Verification payload must stay compact.

### Payload

- Candidate registry is not serialized wholesale.
- Verification sends a compact candidate projection:
  - ID
  - sentence ID
  - original anchor
  - hypotheses
  - accepted candidate context
  - reference IDs
- Shared knowledge is deduplicated through the reference dictionary.

### File/complexity

- Source file count should remain similar or decrease slightly.
- `assess.ts` should become simpler.
- `verify-feedback.ts` is a primary simplification target.
- `candidate-lifecycle.ts` should own hypothesis merging.
- `recovery-stage.ts` should register candidates, not maintain a parallel result system.

## 14. Scenario Walkthroughs

These traces describe proposed behavior, not reproduced runtime results.

### LIVE-01 — Coordinated verbs

For `wake up` and `go`:

- Both findings become hypotheses/candidates.
- Verification may accept a shared revision or two independent candidates.
- The correction resolver registers both edit anchors.
- Structural guard verifies both exact edits.
- If only `wake up` is accepted, `go` remains recovery candidate or is suppressed by evidence.
- Partial groups are suppressed.

### LIVE-02 — Cross-sentence temporal

For `cook` and `tell`:

- Each candidate is independent with an original anchor.
- Shared revision is decomposed into two replacements.
- Both accepted members become verified.
- If one member is grounded rejected, it cannot be resurrected.
- Final feedback includes only accepted independent members.

### LIVE-03 — Parallel structure

For `studying` and `improving`:

- Existing `deciding studying` revision becomes an incomplete correction candidate if it does not cover companion.
- Correction resolver can derive a dependent pair.
- A missing `to improve` or `improve` companion is a recovery member.
- One unsafe/missing member suppresses both.

### LIVE-04 — Repeated clear

For the second `clear`:

- Candidate identity stores exact original anchor and evidence context.
- Missing ErrorCode does not block correction resolution.
- Evidence must uniquely cover the selected anchor.
- Revision/evidence is grounded or remains uncertain/unsafe.
- Metadata retrieval may be less constrained but candidate remains preserved.

### LIVE-05 — Contextual classification

For `eatted`:

- Spelling and grammar hypotheses remain in one candidate.
- Effective edit is the same.
- Verification can revise classification to grammar/`GRAM_VERB_FORM`.
- References are reconciled against the accepted grammar correction.
- Only one student-facing feedback item is emitted.

## 15. Implementation Roadmap

### Phase 1 — Registry extraction

Create candidate registry interfaces and use them inside existing orchestration. Replace winner-only consolidation with hypothesis-preserving merge.

Acceptance:

- One candidate per effective edit.
- Alternative hypotheses retained.
- Existing public DTO unchanged.
- No fixed category score.

### Phase 2 — Unified decision contract

Normalize verification output before applying candidate changes.

Acceptance:

- No `revision` can conflict with verdict.
- Error rejection and correction rejection are distinct.
- Evidence insufficient never returns verified.

### Phase 3 — Correction resolver

Coordinate revision and recovery resolution.

Acceptance:

- Revisions preserve candidate identity.
- Recovery cannot resurrect grounded rejected candidates.
- Dependent groups are atomic.

### Phase 4 — Reference reconciler

Attach references only to accepted final correction.

Acceptance:

- EntryId/version validated.
- Revision references are re-evaluated.
- No reference for unsafe/rejected candidates.

### Phase 5 — Final simplification

Make `assess.ts` and `final-feedback-builder.ts` consume registry state instead of rebuilding local maps.

Acceptance:

- Fewer parallel candidate representations.
- Diagnostics preserve trace history.
- Existing tests pass.

## 16. Acceptance Criteria

### Alternative classification preservation

- A candidate with spelling and grammar hypotheses retains both until verification.
- Final output contains no duplicate feedback for one effective edit.
- No fixed category score is used.

### Identical edit consolidation

- Identical effective edit + replacement merges.
- Hypothesis provenance is retained.
- Competing replacement IDs remain distinct.

### Incorrect correction versus nonexistent error

- `correction_incorrect` preserves confirmed error eligibility.
- `text_correct` removes groundlessly detected candidate.
- Grounded rejection sets a tombstone.

### Grounded rejection

- Rejected candidate has no replacement or references.
- Ungrounded rejection remains uncertain, not rejected.

### Safe correction replacement

- Replacement revision must pass evidence, exact anchor and scope.
- Candidate ID remains stable.
- References are re-evaluated.

### Coordinated verbs

- Independent candidates or one dependent group must cover both verbs.
- Partial group cannot reach final output.

### Cross-sentence temporal context

- Shared revision can decompose by exact anchors.
- Independently rejected members are not resurrected.

### Parallel structure

- Companion correction is a distinct or group member.
- Partial correction cannot remain actionable.

### Exact repeated anchors

- Evidence and context identify one occurrence.
- Wrong occurrence remains uncertain/unactionable.

### Reference reconciliation

- Only entryId/version exact matches can be attached.
- Revised category/ErrorCode must match reference metadata.
- No reference for provider unavailable.

### Provider failure

- Existing scope-safe candidates remain unverified.
- Unsafe candidates remain unsafe.
- No rejection/recovery claim is inferred.

### Clean English and French

- Clean text remains free of forced language errors in deterministic tests.

### Long-context writing

- Chunk focus ranges do not become independent candidate evidence.
- Candidate anchors remain inside exact sentence/source offsets.

### Live benchmark

Deterministic tests validate state transitions and structures.

Live benchmark validates:

- Linguistic correctness
- Provider stability
- Retrieval applicability
- Reference usefulness
- Cross-sentence and dependent corrections

Live benchmark must include an exact response replay format and not be inferred from passing mocks.

## 17. Risks and Remaining Evidence Gaps

### Risks

- Registry complexity can become oversized if every diagnostic is stored as candidate state.
- Hypothesis preservation can increase payload size.
- Early verification can lose new recovery dependencies.
- Reference reconciliation can reject valid but legacy unclassified rules.
- Recovery remains second-call output not independently verified.

### Mitigations

- Keep only candidate, hypothesis and transition fields required by resolution.
- Bound hypotheses and recovery findings.
- Use compact verification projections.
- Keep recovery as unverified.
- Preserve final DTO and persistence compatibility.

### Remaining evidence gaps

- Exact live provider responses.
- Real retrieval applicability.
- Runtime effective feature flags.
- Real embedding/vector ranking.
- Browser reference rendering.
- Exact KGV-10 response replay.

## Final Architecture Decision

The selected design is **consolidated responsibility and data flow**, not a rewrite.

`AssessmentContext` remains immutable input context.

One request-scoped candidate registry becomes the bounded authoritative lifecycle state.

At most two logical LLM calls remain.

Existing public API, feedback DTO and Hybrid RAG are preserved.

Production source modifications: **ZERO**.
