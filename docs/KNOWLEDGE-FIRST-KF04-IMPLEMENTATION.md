# KF-04 — Partial implementation / review patch

Not production accepted. Only rule-search.ts, embedding.ts and writing-rule-search.test.ts changed.

- KF-04.01: optional embedding timeout bounded by remaining deadline; denied Mongo reservations no longer launch queries; vector reservation counts one Mongo operation and one concurrency slot. Driver connection/selection/retries are not cancellable here; strict end-to-end deadline not established.
- KF-04.02: same-version source union, best vector score and query IDs; newer version replaces old evidence.
- KF-04.03: bounded regional lexical queries and phrase-weighted Mongo ranking. Candidate window and common-word noise remain; stored keyword normalization unchanged to avoid migration.
- KF-04.04: initial equal-weight RRF k=60, lexical relevance and CEFR tie-break. Configurable weights and empirical calibration remain.
- KF-04.05: vector query provenance and coverage preference; not a complete region-aware ranking model.
- KF-04.06: lexical evidence threshold, vector threshold inherited, conservative identical-concept/rule deduplication; not applicability. Thresholds experimental; fallback may retain broad candidates on failures.
- KF-04.07: example relevance ordering and exact serialized rule-array size. Separate compact LLM-facing contract remains for completion.
- KF-04.08: skip vector when successful approved-language broad query is empty. No extra database call. No inference from keyword miss.
- KF-04.09: three regression tests added. Full tests blocked by missing tsx/dependencies and missing app routes and lib/mongodb in supplied archive. Typecheck attempted, blocked by missing modules/types. Syntax transpilation checked. No Atlas/Gemini calls, no database writes, no index changes. No benchmark. Existing 111 tests not verified; some broad fallback expectations may need review against new relevance policy.

Next: run full tests in original project, review any failures, validate deadline and provenance with mocks, then controlled live benchmark before KF-05. No changes to assessWriting, detection, verification, ingestion or gates.
