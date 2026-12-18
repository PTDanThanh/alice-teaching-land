# KF-05 — Knowledge-guided Detection Integration

Status: implementation patch, pending local acceptance.

- KF05-01: audited assess.ts, detection-contract.ts, rule-search.ts and assessment mocks from supplied archive. Existing detection runs before targeted retrieval and verification.
- KF05-02: assessWriting calls retrieveWritingKnowledgeContext once before detection when enabled, passing original document, language, level, request ID, sentences and chunks.
- KF05-03: conditional instructions treat knowledge as untrusted reference data, preserve independent detection, context and output contract.
- KF05-04: allowlisted compact fields only, same language, at most eight rules and two examples per rule, serialized array <= 8000 characters. No automatic feedback references.
- KF05-05: empty/unavailable/throw fallback to original instructions and payload. Existing retrieval deadline is reused; no additional cancellation mechanism.
- KF05-06: WRITING_KNOWLEDGE_FIRST_ENABLED=true opt-in; absent/false retains legacy behavior. Existing keyword/vector gates unchanged.
- KF05-07: six new mock tests for gate, ordering, original offsets, references, fallback and payload limits. Syntax transpilation passed for all three TS files. Full suite attempted but blocked by missing tsx/dependencies in archive. Full typecheck and live assessment pending.

No changes to verification, targeted retrieval, schema, worker, embedding model, index, or environment files. Existing post-detection retrieval remains separate and can add additional requests beyond the pre-detection budget. Two logical LLM calls maximum remain unchanged; gateway retries/fallback may make additional HTTP calls. No live DB/API calls performed here.

Acceptance: run npx tsc --noEmit, npm run test:writing (expected 135 tests if baseline 129), git diff --check. Then enable all three gates locally and compare clean/error/multi-error/long/French cases with gate off. Review latency, token usage, exact anchors and contextual correctness. Do not enable production until accepted.
