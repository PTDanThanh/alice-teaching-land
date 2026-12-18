# Alice AI Core V4 — Automatic Reading Analysis Pilot

V4 extends V3; the unified provider/config/types are unchanged. Copy only the four production changes listed below if V3 is already installed. For a fresh install, use the V3 README plus this file.

## Changes
- `lib/reading/vocabulary-analysis.ts`: groups exact marked-context targets using the existing tokenizer output, retains wordIndex positions and case, caps each batch at 30.
- `components/admin/skills/reading/VocabularyPanel.tsx`: chapter analysis button, sequential requests, progress, stop, resume, filters, manual entry, individual approval, AI reanalysis.
- `lib/ai/modules/reading-dictionary/suggest.ts`: a single dictionary candidate goes to teacher review without LLM; zero or multiple candidates use unified provider. Single candidate is not guaranteed correct; POS can be source code, lemma defaults to surface word, admin must check. No generated IPA/audio.
- `app/api/admin/skills/reading/vocabulary/suggest/route.ts`: optional forceAI flag bypasses approved lookup and single-sense shortcut for explicit reanalysis. Existing admin auth and approval route preserved.

## Install/test
1. Create a branch and merge the four files. Keep the existing `reading-admin.tsx` V3 panel integration and project normalizer. No env changes relative to V3.
2. `bash tests/run.sh` and `bash tests/run-analysis.sh`; then `npx tsc --noEmit`, `npm run dev` in the actual project.
3. In Admin Reading > Từ vựng AI, choose a chapter, click Phân tích tự động / tiếp tục. Review each item before approval. Repeat for each chapter. If an error occurs, resume or select the failed item for manual input/skip. Reanalysis may replace an unsaved suggestion. Test English May/may, bank in different contexts, French accented text, 429, cancel, and reload.

## Deliberate limits
This is interactive batch processing, not a persistent worker or a trigger on upload. Unapproved results live only in mounted panel state and are lost on reload/change of chapter/text; approved results persist in MongoDB. Stop aborts the browser request but cannot guarantee an already-started provider call stops. One request per distinct marked context, sequential; batch limit is client-side, not a server quota or global rate limiter. No guaranteed zero billing; account Free Tier must be checked. Exact-context matching is not semantic matching. No phrase recognition, lemmatizer or Wiktionary fallback added. No automatic approval, no student-facing changes, no revision annotations. Full project normalizer, draft save API, student renderer and package configuration are still missing. Core tests use mocked network; analysis tests use synthetic tokenizer output, not the real normalizer. No live APIs/database or full Next.js build performed.
