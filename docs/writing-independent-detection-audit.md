# Writing AI: Independent Error Detection & Hybrid RAG Fallback Audit (CHECK)

**Audit date:** 2026-12-04  
**Scope:** Current workspace source and deterministic local test trace. No business logic was changed.

## Executive summary

The assessment pipeline already asks the LLM to produce feedback before any Knowledge Base lookup. Therefore, retrieval is not a prerequisite for creating feedback. If the detector returns only “I has” for the reported three-sentence submission, the current code does not perform another independent detection pass to discover “She go” or “eatting”.

There are two distinct potential loss points:

1. **Detection omission:** validation only validates items returned by the detector; it does not scan the remaining text for further errors.
2. **Over-strict validation / verification removal:** valid model output can be dropped if required fields or exact category/quote/occurrence rules do not match. Later, semantic verification may remove an item on `rejected` even when its candidate has no Knowledge Base references.

Source code establishes these mechanisms, but the incident cannot be assigned to Detection, Validation, or Verification without the raw AI response and stage logs for that submission's actual `requestId`. No production/runtime logs or incident request ID were supplied or available in this audit.

## Pipeline trace

The submission route uses the submitted `requestId` as the revision ID, passes it to `assessWriting`, and uses it again when persisting and serializing the result ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L42-L68), [assessment call and persistence](../app/api/skills/writing/[id]/submissions/route.ts#L118-L144)).

### Detection

- `assessWriting` makes an initial `generateJSON("writing-assessment", ...)` call with the assignment, title, language, level, criteria, complete text, and taxonomy ([assess.ts](../lib/writing/assess.ts#L140-L160)).
- The prompt requests up to 20 items and supports grammar, spelling, sentence structure, vocabulary, style suggestions, and assignment criteria. It does **not** make a separate detector pass or require an explicit coverage checklist confirming every sentence was inspected ([assess.ts](../lib/writing/assess.ts#L11-L21)).
- The detector's output is the sole candidate list. If the model returns only one error, code has no independent mechanism to infer the other two.
- `generateJSON` uses provider JSON mode for Groq and Gemini, then parses JSON and applies the module validator. Provider routing is constrained by free-tier configuration, confirmed providers, and excludes OpenAI ([provider.ts](../lib/ai/provider.ts#L292-L315), [provider.ts](../lib/ai/provider.ts#L375-L391), [config.ts](../lib/ai/config.ts#L14-L27)). JSON mode does not enforce the Writing-specific object schema itself.

### Validation

- Each model item is independently passed to `validateFeedback`; invalid items are filtered out before retrieval ([assess.ts](../lib/writing/assess.ts#L166-L194)).
- Language errors require nonempty `explanationVi`, a nonempty exact quote found in the submission, a recognized exact category, and a string replacement different from the quote ([assess.ts](../lib/writing/assess.ts#L46-L77)).
- Categories are exact enum members (`spelling`, `grammar`, `sentence_structure`, `vocabulary`) ([types.ts](../lib/writing/types.ts#L1-L5)). No aliases/case normalization currently occurs.
- If `occurrence` is absent, a repeated quote is rejected as ambiguous; an out-of-range occurrence also fails. The anchor is then computed from the exact matched quote. This is strict and avoids fabricated anchors, but can reject otherwise repairable AI output.
- An invalid `errorCode` is omitted rather than rejecting the item; valid codes are checked against the taxonomy ([error-taxonomy.ts](../lib/writing/error-taxonomy.ts#L1-L9)).
- The development-only Validation log reports aggregate accepted/rejected counts and the index/kind of invalid items, but does not log safe rejection reasons or the AI fields. Consequently, it cannot identify which field was incompatible ([assess.ts](../lib/writing/assess.ts#L170-L195)).

For the reported sample, `She go` → `She goes` and `eatting` → `eating` would pass current validation **if** the model returned them with valid categories, exact quotes/occurrences, nonempty explanations, and non-identical string replacements. The source cannot establish whether the model actually returned those items.

### Retrieval

- Retrieval runs only for already-valid anchored language errors/style suggestions, capped at six items. The loop performs up to two lookups concurrently and caches identical lookup keys ([assess.ts](../lib/writing/assess.ts#L86-L109)).
- Metadata lookup is exact on `errorCode`; semantic vector search filters on language/category and keeps results meeting the existing `WRITING_VECTOR_MIN_SCORE` default of `0.55` ([rule-search.ts](../lib/writing/rule-search.ts#L151-L202)).
- A score below threshold removes that **reference**, not the feedback item. If the embedding/vector operation fails, `addReferences` converts the lookup failure to an empty reference list ([assess.ts](../lib/writing/assess.ts#L95-L106)).
- The embedding client has a 12-second request timeout and validates response dimensions ([embedding.ts](../lib/writing/embedding.ts#L4-L40)). Vector aggregation has an 8-second `maxTimeMS` ([rule-search.ts](../lib/writing/rule-search.ts#L177-L192)).
- No matching metadata/vector rule returns an empty list. There is no direct `if references empty then remove feedback` branch.

### Semantic verification

- Current code creates a verification candidate for each valid item even when `references` is `[]`. If there are anchored candidates, it calls `generateJSON` with the full text and candidates; it does not skip the verifier when the Knowledge Base is empty ([assess.ts](../lib/writing/assess.ts#L86-L118)).
- A `rejected` verdict removes the item whenever it has a candidate, without requiring supporting references. This is the key RAG/verification coupling risk: empty retrieval is not itself a rejection, but a verifier's ungrounded `rejected` verdict can still remove feedback ([assess.ts](../lib/writing/assess.ts#L119-L130)).
- `uncertain`, missing/malformed notes, or a verification provider failure retain the original item. `confirmed` only updates the explanation/attaches citations when the output cites valid references; without usable citations the original feedback is retained ([assess.ts](../lib/writing/assess.ts#L124-L137)).
- Thus the current behavior is not “no KB candidate automatically means reject.” It is “no KB candidate still invokes verification, and the verifier is allowed to reject without KB evidence.” This distinction must be preserved in the fix.

### Final feedback and UI source label

The assessment returns the filtered feedback. The route stores it as completed and logs count snapshots in development; the UI labels items with references as “Tham chiếu kho Writing” and items without references as “AI đề xuất” ([submissions route](../app/api/skills/writing/[id]/submissions/route.ts#L119-L144), [WritingWorkspace.tsx](../components/skills/WritingWorkspace.tsx#L55-L61)).

## Findings against the requested questions

| Question | Audit finding |
|---|---|
| Did AI detection produce all three errors? | **Unverified for the incident.** The detector is the only discovery stage; current source does not independently enumerate missed errors. |
| Did validation remove two? | **Possible, not evidenced for the incident.** Exact quote/category/explanation/replacement/occurrence mismatches reject items, and current logs only provide aggregate counts and item index/kind. |
| Can a low vector score affect keeping feedback? | **Not directly.** It removes a reference. Verification can still remove a candidate later if it returns `rejected`. |
| Does no Knowledge Base candidate remove feedback? | **Not directly.** Empty references alone do not remove it. However, the verifier still runs, and its `rejected` result removes the item without reference evidence. |
| Is missing reference confused with invalid feedback? | **Not as an explicit branch, but the contract is unsafe.** Empty references are passed to verification; a `rejected` verdict is accepted without requiring evidence separate from retrieval. |
| Is LLM fallback active? | **Provider fallback is implemented** for configured free-tier providers on provider/validation failures. It does not retry detection for omitted errors. The second verification LLM call usually runs for anchored feedback even with empty references; it is not a fallback detection pass. |

## Runtime trace and evidence limits

### Available deterministic trace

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

### Incident trace unavailable

The requested same-`requestId` runtime comparison cannot be completed from the available evidence:

- The reported submission's `requestId` and raw detection response were not supplied.
- Assessment stage logs are development-only; the generic AI provider logs task/provider/model/outcome, not a correlation `requestId` ([assess.ts](../lib/writing/assess.ts#L28-L39), [provider.ts](../lib/ai/provider.ts#L595-L661)).
- The local deterministic test is mocked and uses a different input.

To settle the incident stage, correlate one real `requestId` across `Detection AI Response`, `Validation Summary`, `Verification Summary`, and route `Before set` / `After save` / `Serialized` logs. The current logs can establish raw vs valid counts and final count, but not the raw rejected field values; if validation count is lower, add privacy-safe reason codes and item indexes in a follow-up implementation, not full submission text or unredacted model payloads.

## Root cause (confidence-qualified)

**Primary architectural root cause, high confidence:** detection coverage depends on a single unconstrained LLM response. Nothing scans for omitted errors after generation. This directly explains how a partial model answer could contain only `I has` and leave `She go` and `eatting` undiscovered.

**Additional loss path, high confidence:** strict validation rejects incompatible output without normalization, and currently emits insufficient reason detail to identify the exact rejected field from logs.

**Additional verification risk, high confidence:** `rejected` removes valid feedback even when retrieval yielded no references. That is not proof this caused the incident; the exact verifier output for the incident is unavailable.

## Proposed architecture (approval required before implementation)

1. **Independent detection, still one bounded assessment call.** Revise the detection contract to explicitly inspect every sentence and independently cover grammar, spelling, vocabulary, sentence structure, context/coherence, and stated assignment criteria. Ask for a structured list with required `kind`, category, exact `quote`, `occurrence`, replacement/suggestion, explanation, severity, and optional taxonomy code. Keep the 20-item cap and avoid a second full detection call.
2. **Provider-compatible structured output.** Continue provider-specific JSON mode (Groq `json_object`, Gemini `application/json`) and enforce a shared strict local schema. Only add provider JSON-schema mode if the actual configured free-tier providers support it; keep fallback providers and do not weaken validation.
3. **Safe feedback normalization before strict validation.** Normalize known category aliases and enum casing, trim/type-check supported fields, ignore unknown error codes rather than discarding an otherwise sound item, and resolve anchors only from exact text matches. Infer an omitted occurrence only when the quote occurs exactly once; reject ambiguous repeated matches. Do not invent quotes, replacements, or unsupported corrections. Retain strict rejection for unresolvable/unsafe records.
4. **Separate assessment from evidence enrichment.** Valid AI feedback is the canonical result. Keep current metadata search, vector search, embedding model/index, and threshold. Attach only approved references with verified identity/version. Empty results, low scores, embedding errors, and vector unavailability must leave feedback unchanged and produce the “AI đề xuất” UI label.
5. **Evidence-aware verification.** Keep verdicts `confirmed`, `rejected`, `uncertain`. Empty retrieval is not a verdict. Allow removal only when the verifier identifies a concrete invalidity grounded in the submission/correction (not merely absent KB evidence); uncertainty/provider failure retains the feedback. Consider running verification only when there are actual candidates to verify, or keep the current single batched verification call if it also checks corrections. Never issue one verification call per item.
6. **Keep request correlation and safe observability.** Preserve requestId across route, detection, validation, retrieval, verification, persistence and serialization. Add per-item stage outcome/reason codes and counts without logging essay text, keys, or full AI responses.

## Files likely to change after approval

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

## Regression test plan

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

## Token and latency estimate

These are request-count/upper-bound estimates from source, not measured production metrics:

- **Current LLM stages:** one detector call plus one batched verification call for anchored feedback, normally at most two logical `generateJSON` operations. Provider retries/fallback attempts are additional HTTP requests but share each operation's configured total deadline.
- **Proposed LLM stages:** keep one detector call and at most one batched verifier call; normalization/retrieval add no LLM calls. Do not add a per-error verifier.
- Provider config defaults `AI_MAX_OUTPUT_TOKENS` to 2,048 per call and `AI_TOTAL_REQUEST_TIMEOUT_MS` to 25,000 ms; configured values may differ. The theoretical default output ceiling is therefore up to 4,096 generated tokens across two calls, not expected consumption.
- Embedding retrieval can make up to six unique requests (three waves of two, due to the six-item shortlist and pairwise concurrency); each embedding request times out at 12 seconds. Each vector aggregate has an 8-second DB `maxTimeMS`. Actual p50/p95 latency and token consumption are unknown.
- `generateJSON` returns token usage but `assessWriting` currently discards it. Logs do not capture token totals, so a defensible actual token/cost estimate requires non-content metrics in a later approved change.
- Provider configuration enforces free-tier-only mode and excludes the paid OpenAI route ([config.ts](../lib/ai/config.ts#L14-L27)). Expected provider charges are $0 only while selected providers' free quotas/terms are honored; embedding quota and provider free-tier changes remain external constraints.

## Unverified items

- Actual detection output/count for the reported submission.
- Whether Validation rejected the two items and, if so, which fields failed.
- Actual verifier verdicts and candidate references for that request.
- Production provider/model selected, retry/fallback count, token usage, embedding availability, vector scores, and latency.
- Whether the issue is reproducible with the exact submission under current provider configuration.

No business logic, tests, provider settings, embedding configuration, vector threshold/index, frontend, persistence, or idempotency code was changed for this audit.
