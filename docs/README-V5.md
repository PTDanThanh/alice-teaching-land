# Alice AI Core V5 — Phase 4: Reading Revision & Annotations

Start here. This archive extends V4; previous README files are historical. Phase 4 is a standalone integration patch, not a complete Next.js repository. See [full technical documentation](docs/ai-core/Phase_04_Reading_Revision_Annotations.md).

## What changed
- New server-owned `ReadingMaterial.draftVocabulary` sidecar. Explicit admin attachment after vocabulary approval; GET reloads saved bindings, POST attaches/removes/clears and increments the draft `__v`.
- Server resolves actual saved chapter occurrences through the existing normalizer and approved knowledge, not client-provided meaning. Stale text/language/context excluded on read and publish.
- Existing revision snapshot and public detail now include chapter annotations. Old revision stays unchanged until republish.
- Admin editor updates version after attach. New `AnnotatedDictionaryWord` adapter is ready for student renderer wiring, which remains a required integration step.
- Unified AI provider and previous V4 functionality unchanged. No new env or dependency.

## Install
1. Create `feature/reading-revision-annotations` on your actual Alice repository. Merge files listed in section 4 of the Phase 4 documentation. Do not overwrite unrelated recent code. Check paths: the ZIP original publish filename differed from the client URL; this package uses `/api/admin/skills/reading/[id]/publish`. `published-types.ts` path also needs confirmation.
2. **Before deployment, inspect `/api/admin/skills/reading` GET/PUT.** It must preserve the sidecar, prevent client writes to it, validate content, compare/increment the same `__v`, and return actual version. See section 7.1. The source for that route is not supplied; it is not replaced here.
3. Keep the project's normalizer; no mock tokenizer is installed as production code. Keep existing `.env.local`.
4. Run tests below, then `npx tsc --noEmit` and `npm run build` in the actual project. Test on a development DB.
5. Admin: save draft → analyze vocabulary → approve → attach → publish. Test public detail and verify version increments. On conflict reopen draft. On text/language change old annotations are excluded. Previous public revision stays until publishing.
6. Wire adapter into actual student token renderer; keep blanks hidden. Integration example and test checklist in full docs.

```bash
bash tests/run.sh
bash tests/run-analysis.sh
bash tests/run-annotations.sh
bash tests/run-annotation-routes.sh
```

39/39 offline tests passed (14 AI, 5 analysis, 10 annotation helpers, 10 mocked route tests). Full Next.js build, real MongoDB/Mongoose validation, real tokenizer, real student render and actual APIs not tested. The actual save route, tokenizer, student component, package.json and tsconfig.json remain missing. Pending suggestions still local state, and Phase 5 persistent jobs/quota are not implemented.
