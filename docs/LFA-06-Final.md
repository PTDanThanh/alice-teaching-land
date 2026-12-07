# LFA-06 Final — Architecture Consolidation

- LFA06D: unconditional LFA dispatch; existing context and word limit retained.
- LFA06E: remove 16 legacy modules (5,390 physical lines); retire two legacy-specific suites (162 top-level test declarations); retain three preprocessing tests and add two context tests. Keep all other suites and persisted DTO fields.
- LFA06F: benchmark accepts only lfa; legacy comparison requires pre-migration tag. Obsolete flags in supplied TypeScript: WRITING_LFA_ENABLED, WRITING_UNIFIED_RESOLVER_ENABLED, WRITING_SECONDARY_DETECTION_ENABLED, AI_WRITING_CROSS_MODEL_ENABLED, WRITING_AI_DEBUG_CONTENT. Remove from local/deployment config only after checking other consumers. Keep WRITING_LFA_PRIMARY, WRITING_KNOWLEDGE_FIRST_ENABLED, retrieval flags and free-provider policy.

Apply on top of 06A and 06B. Commit a clean checkpoint and tag writing-pre-lfa06-final first. Apply git patch with git apply --check, then git apply. Full typecheck, test:writing and live smoke required locally. Rollback by reverting migration commit or redeploying checkpoint; old flag no longer selects legacy. No database migration.

Validation: 30 isolated tests passed using TypeScript compilation and a server-only stub for the context test. Full suite/build/live not executed: supplied source is partial and dependencies unavailable. Known quality issues BUG-LFA-01 through 07 deferred to LFA-07; no correction logic changes. Style suggestions, per-feedback references and detailed error codes are not emitted by LFA; old schema retained. Legacy tests remain recoverable from checkpoint. Audit limited to supplied source; check whole repository for remaining imports/config consumers.
