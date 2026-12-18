# Writing AI Feedback — Audit

## 1. Executive Summary

- **[CONFIRMED] Frontend can erase a successful feedback result without a text change.** `ActivityEditor` calls `editor.setEditable(!readOnly)` without disabling Tiptap's default `emitUpdate`. Tiptap emits an `update` event when `setEditable` is called; the editor forwards it to `onChange`. When `busy` becomes false, `WritingWorkspace` handles that event as an edit and calls `setRevision(null)`. The same can happen when the editor first mounts.
- **[CONFIRMED] Any editor update clears the revision, not just a change to the assessed text.** The current handler resets `requestId` and `revision` without comparing the next plain text with the previous text. Formatting-only changes therefore invalidate feedback even though assessment uses plain text.
- **[CONFIRMED] The submission route writes the same feedback twice.** It calls `revision.set()` and `attempt.save()` twice after assessment. The second pass is redundant and creates an unnecessary persistence/error path. This is a confirmed code issue, but it does not by itself prove why the separate HTTP response in the report had an empty array.
- **[NOT TESTED] The supplied non-empty assessment logs and empty HTTP response use different revision IDs.** They cannot establish where feedback was lost for either request. A same-request trace is needed to diagnose the empty HTTP response.
- Diagnostic logging was added with development-only guards and metadata only. No assessment, persistence, idempotency, or rendering business behavior was changed.

## 2. Current Architecture

1. The student page at `app/(main)/skills/writing/[id]/page.tsx` renders `WritingWorkspace`.
2. `WritingWorkspace` loads the prompt, latest attempt revision, and saved draft; it uses `ActivityEditor` for editing.
3. Submit calls `POST /api/skills/writing/[id]/submissions` through `writingRequest`.
4. The route creates or reuses an idempotent `WritingAttempt`, invokes `assessWriting`, stores the result in its revision subdocument, and returns `{ revision }`.
5. Client state receives the response and conditionally mounts `FeedbackList`.

## 3. End-to-End Data Flow

1. **AI Detection:** `assessWriting(text, prompt, requestId)` calls `generateJSON`; `readFeedback` requires a `feedback` array and limits it to 20 items.
2. **Validation:** `validateFeedback` checks kind-specific fields, exact quote anchors, replacements, categories, and prompt criteria. Invalid items are dropped.
3. **Hybrid RAG / Semantic Verification:** `addReferences` retrieves references for eligible language/style feedback. When candidates exist, a second AI call may reject an item; otherwise the original validated feedback is retained.
4. **Persistence:** the route sets `feedback` and `assessmentStatus: "completed"` on `attempt.revisions[0]`, then saves.
5. **API serialization:** the route returns the Mongoose revision subdocument through `Response.json`.
6. **Client API:** `writingRequest` returns Axios `response.data`; it does not map or strip the `revision` fields.
7. **React state:** `setRevision(result.revision)` stores the result.
8. **Rendering:** completed revisions mount `FeedbackList`; processing and failed states have separate status UI.

## 4. Frontend Audit

- **[PASS] Feedback kinds render:** `FeedbackList` handles `language_error`, `style_suggestion`, and `prompt_requirement`. It renders category/label, anchor quote, replacement, `explanationVi`, and `suggestionVi`.
- **[PASS] No hiding CSS found:** the feedback section is rendered below the editor in the student column. The inspected layout has no `hidden` or clipping rule that would hide the list.
- **[CONFIRMED] References are represented only by a generic source label:** the UI shows “Tham chiếu kho Writing” when `references` is non-empty; it does not render individual reference IDs or versions.
- **[CONFIRMED] Empty feedback is ambiguous:** a completed revision with `feedback: []` displays “AI chưa ghi nhận lỗi hoặc điểm cần cải thiện.” The UI cannot distinguish a valid no-issue result from an empty result caused by detection/validation/verification.
- **[PASS] `writingRequest` does not transform successful responses:** it returns `apiClient`'s `data`. The shared Axios interceptor only retries a 401 after token refresh; there is no success response mapper or cache.
- **[PASS] `ActivityEditor` prop synchronization suppresses update events:** `setContent(value, { emitUpdate: false })` is used when syncing a changed `value`.
- **[CONFIRMED] `readOnly` changes do emit editor updates:** `ActivityEditor` calls `setEditable(!readOnly)` with Tiptap's default `emitUpdate = true`. Tiptap 3.32.2 emits an `update` from `setEditable`, and `useEditor` forwards it to the component's `onUpdate`. This invokes Writing's `onChange` even when editor content is unchanged.

## 5. Backend Audit

- **[PASS] Validation is not silently bypassed:** `validateFeedback` rejects invalid items; the current runtime evidence reports 6 raw, 5 valid, and 1 rejected for one request.
- **[PASS] Semantic verification does not remove items when no RAG candidate exists:** `addReferences` returns the input feedback unchanged when it has no candidates. With candidates, only an explicit `rejected` verdict removes a candidate; uncertain/unmatched results preserve it.
- **[NOT TESTED] The reported `beforeCount: 5, afterCount: 5` belongs to a different revision ID from the empty response.** It says nothing about verification for that empty response.
- **[CONFIRMED] An empty assessment can still be marked completed:** if `assessWriting` returns `[]`, the route persists an empty feedback array with `assessmentStatus: "completed"` and returns HTTP 200.
- **[CONFIRMED] A completed idempotent replay returns the stored revision before calling AI again.** The route uses a deterministic attempt ID derived from user, prompt, and `requestId`; matching completed revisions are returned as-is, including an empty feedback array.

## 6. MongoDB Persistence Audit

- **[PASS] The revision schema declares `feedback` as an array of `writingFeedbackSchema`, defaulting to `[]`.** The nested schema declares the feedback fields used by the union, including anchor, replacement, suggestion, error code, and references. No schema transform, `toJSON`/`toObject` transform, or save middleware that strips feedback was found in the inspected model/schema.
- **[PASS] The model's `pre("validate")` hook checks duplicate revision/feedback IDs, matching `revisionId`, criteria, and anchor text.** It does not clear feedback.
- **[CONFIRMED] The submission route sets and saves the completed feedback twice.** This is redundant. A `VersionError` on the second save returns 409; a different error enters the failure branch, which sets feedback to `[]` and status to `failed`, then returns 503. It is a persistence risk but is not direct proof of a 200 response with an empty completed revision.
- **[NOT TESTED] No database read-back or persistence integration test was run for the same `requestId`.** The current unit tests do not cover the submission route.

## 7. React State Lifecycle Audit

- **[CONFIRMED] `setRevision(result.revision)` is followed by `setBusy(false)` in the same submission lifecycle.** When `readOnly` changes back to false, `ActivityEditor`'s `setEditable(true)` emits `onUpdate`; the Writing handler sees `busy === false`, calls `setRevision(null)`, and hides the just-received feedback. The handler also clears `requestId`.
- **[CONFIRMED] Initial editor mount can trigger the same reset:** the `setEditable` effect runs when the editor instance becomes available, even if it is already editable. If a latest completed revision has just been restored, this update can clear it.
- **[CONFIRMED] Formatting-only document updates clear feedback:** Tiptap's `onUpdate` covers document updates, while Writing compares no plain-text value before resetting state. Formatting can change HTML while leaving the text used for assessment unchanged.
- **[PASS] `setContent(..., { emitUpdate: false })` does not itself call the Writing `onChange` callback.**
- **[PASS] Changing `busy` alone does not directly call `setRevision(null)`; the indirect `setEditable` → `onUpdate` callback is the trigger.**
- **[SUSPECTED] A completed revision from the previous prompt could remain briefly if the same `WritingWorkspace` instance is reused for a different `id`: the load effect does not immediately clear `revision`, and an early return occurs when a newer draft differs from latest text. This route-transition case has not been tested.**
- **[PASS] `useWritingDraft.restore` updates draft content and refs but does not mutate the revision. Autosave runs separately and does not directly clear feedback.

## 8. Root Cause Analysis

### UI feedback disappearing despite a non-empty API response

**[CONFIRMED code path]** `ActivityEditor`'s editable-state effect calls Tiptap `setEditable` with its default `emitUpdate = true`. Tiptap emits `update`; the React editor bridge calls the supplied `onUpdate`; Writing's `onChange` handler then clears `revision` and `requestId` without checking whether the assessed plain text changed. The read-only transition back to editable after submit is sufficient to trigger this. This is the strongest code-level explanation for feedback disappearing after a successful response.

### HTTP 200 response containing `feedback: []`

**[NOT TESTED / unresolved for the supplied response]** That response itself proves the payload was empty before the browser rendered it. The supplied non-empty AI logs have a different revision ID, so they cannot localize this request. Plausible source paths in code are:

1. `assessWriting` returned no valid/final feedback for that request.
2. A completed idempotent replay returned a previously stored empty result.
3. A persistence/serialization issue occurred for that request.

The schema and direct response code do not show evidence of a transform stripping feedback. New same-`requestId` development logs are needed to distinguish these paths.

## 9. Evidence

| Finding | Evidence |
|---|---|
| Workspace clears revision on editor change | `components/skills/WritingWorkspace.tsx:163-178` |
| Response is stored, then busy is cleared | `components/skills/WritingWorkspace.tsx:113-132` |
| Completed feedback list render condition | `components/skills/WritingWorkspace.tsx:200-201` |
| Editor forwards Tiptap updates | `components/admin/activities/activity-editor.tsx:42` |
| Editable toggle emits update by default | `components/admin/activities/activity-editor.tsx:47-49`; `node_modules/@tiptap/core/src/Editor.ts:310-314`; `node_modules/@tiptap/react/src/useEditor.ts:132` |
| External content sync suppresses update | `components/admin/activities/activity-editor.tsx:52-54` |
| Replayed completed result returns as stored | `app/api/skills/writing/[id]/submissions/route.ts:92-100` |
| Duplicate completed set/save | `app/api/skills/writing/[id]/submissions/route.ts:119-174` |
| Failure path clears feedback | `app/api/skills/writing/[id]/submissions/route.ts:177-194` |
| Validation and verification | `lib/writing/assess.ts:46-84`, `86-137`, `145-218` |
| Feedback schema and checks | `src/models/WritingAttempt.ts:12-27,62-101`; `src/models/writing/schemas.ts:61-108` |
| Latest revision and draft restore | `app/api/skills/writing/[id]/route.ts:36-41`; `components/skills/WritingWorkspace.tsx:85-101`; `src/models/writing/use-draft.ts:22-31` |
| Client API response pass-through | `lib/writing/client-api.ts:5-17`; shared interceptor in `lib/http.ts:48-91` |

## 10. Proposed Fix

Do not remove `setRevision(null)` unconditionally or leave old feedback visible after real text edits. After approval:

1. Call `editor.setEditable(!readOnly, false)` so changing the busy/read-only state does not masquerade as an editor content update.
2. In Writing's `onChange`, compute `nextText` once. Continue updating/saving `contentHtml`, but only clear `revision` and `requestId` when `nextText !== text`. This preserves feedback for formatting-only changes while invalidating it for actual assessment-text edits.
3. Clear prompt/revision/request state when the `id` changes, preventing state from one prompt leaking during a route transition.
4. Remove the duplicate completed `revision.set`/`attempt.save` pair and keep one explicit persistence operation. Preserve optimistic concurrency, failure state, and idempotent replay behavior.
5. Use neutral copy for a completed revision with an empty feedback array, so it is not presented as proof that the AI found no errors.
6. Keep an explicit response DTO or verify Mongoose JSON serialization in a focused test; do not introduce a mapper that drops fields.

## 11. Files Required to Change After Approval

- `components/admin/activities/activity-editor.tsx` — suppress synthetic update on editable-state changes.
- `components/skills/WritingWorkspace.tsx` — reset feedback only when assessed plain text changes; reset state on prompt ID change; refine empty-result copy.
- `app/api/skills/writing/[id]/submissions/route.ts` — consolidate duplicate persistence and preserve idempotency.
- `lib/writing/assess.ts` — no business change currently proposed; retain validation/RAG behavior.
- Add focused tests for the submission route and the editor/workspace state lifecycle; avoid new dependencies unless the existing test setup cannot cover the UI behavior.

## 12. Regression Risks

- Retaining feedback for formatting-only changes is correct only while assessment depends on plain text; if assessment later uses HTML, the invalidation key must change.
- Consolidating saves must preserve `processing` recovery, `VersionError` handling, and deterministic idempotency.
- Any explicit DTO must preserve all three feedback variants and optional nested fields.
- Diagnostic output must remain development-only and metadata-only; never log article text, raw AI payloads, tokens, or user identifiers.
- Tiptap `setEditable` semantics are version-specific; the regression test should cover the installed Tiptap version.

## 13. Testing Plan

Use the supplied deterministic text:

```text
I gets up at six every morning. I has breakfast with my mother. I goes to school by bus. After school, I do my homewrok. I likes playing football with my freinds.
```

Mock AI output for the six expected corrections (`gets → get`, `has → have`, `goes → go`, `homewrok → homework`, `likes → like`, `freinds → friends`) and test:

1. Validation keeps all six fixture items and verification preserves them when no candidate rejects them.
2. A mocked submission route persists six items and its HTTP JSON contains the same six items for the same `requestId`.
3. Replaying that `requestId` returns the same completed revision without creating another attempt.
4. A save/read-back test confirms nested feedback, anchors, replacement, explanation, suggestions, and references survive Mongoose serialization.
5. Editor tests verify initial mount, `setEditable` toggles, and external `setContent` do not clear state; formatting-only edits preserve it; changed plain text clears it.
6. Client tests verify the response and React state keep the feedback after `busy` becomes false and after reload.
7. Empty completed feedback is distinct from `failed` and visibly reported as an empty result, not an assessment failure.
8. Run the exact sample through a browser with a test account and verify Network response, console correlation IDs, React render, and reload restoration.

Current validation after diagnostic-only changes: `npm run typecheck` passed; targeted ESLint passed; `npm run test:writing` passed 9/9. No submission-route mocked-AI or React lifecycle regression tests exist yet.

## 14. Unverified Items

- **[NOT TESTED]** The actual `requestId`/`revisionId` of the non-empty runtime log versus the empty HTTP response; the supplied IDs differ.
- **[NOT TESTED]** The current MongoDB record for the empty completed revision and whether it is an idempotent replay.
- **[NOT TESTED]** A live browser run observing the Tiptap `setEditable` event and feedback unmount.
- **[NOT TESTED]** End-to-end persistence and serialization with a real MongoDB document.
- **[NOT TESTED]** The supplied six-error text against a deterministic mocked AI fixture through the entire route.
- **[NOT TESTED]** Prompt-to-prompt navigation state reuse.

The current audit therefore confirms the frontend invalidation bug and identifies a separate empty-API-result investigation, but does not claim the unrelated runtime IDs share one failure cause.
