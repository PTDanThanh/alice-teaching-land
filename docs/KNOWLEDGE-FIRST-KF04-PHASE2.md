# KF-04 Phase 2 — candidate patch

- P2-01: configurable weighted RRF, metadata lexical ranks, default weights 0.5/1/1, K=60; invalid values fall back.
- P2-02: deadline-bounded waits for connection, metadata, vector and embedding. Promise race bounds caller waiting, not driver cancellation. No new retrieval after deadline; underlying connection/driver work may continue. Existing shared connection helper is unchanged (it may attempt legacy index cleanup on cold connect).
- P2-03: lexical focus evidence from validated original chunk offsets, capped at 240; coverage is lexical evidence, not grammatical applicability. Vector query provenance remains separate by prefix.
- P2-04: lexical evidence or stronger vector-only score (0.70 minimum), metadata fallback on partial failures. Threshold is provisional and requires recall benchmark.
- P2-05: optional knowledgeRules compact array without ranking metadata, actual JSON length capped at 8000; existing rules contract retained. Empty/unavailable responses may omit optional compact fields.
- P2-06: compactPayloadChars, coveredFocusIds, filteredCandidateCount on successful retrieval path.
- P2-07: three additional tests, existing assertions unchanged. Syntax transpilation passed; full test command blocked by missing tsx/dependencies. Full typecheck and live benchmark not verified. Expected total 117 tests.

No assess integration, provider changes, new indexes, worker changes, or live API calls. This is a candidate patch, not final acceptance. Deadline cancellation, multi-query ranking quality and threshold calibration remain open.
