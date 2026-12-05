# KF-02C — Final Operational Acceptance

Ngày: 2026-12-05

Phạm vi: hoàn tất execution của KF-02C trên database được chỉ định. Không implement KF-03, không thay đổi `assessWriting`, Detection hoặc Verification.

## 1. Kết quả backfill thực tế

Database được xác nhận:

- host: Atlas shard configured in `MONGODB_URI`
- database: `test`
- collection: `knowledge_entries`

Read-only pre-backfill snapshot:

- approved Writing rules: 8
- English: 8
- French: 0
- ready embeddings: 8
- keyword metadata coverage: 0/8
- existing regular indexes: `_id_` only

Apply command executed:

```bash
node --conditions=react-server \
  --env-file-if-exists=.env \
  --env-file-if-exists=.env.local \
  --import tsx \
  scripts/backfill-writing-keywords.ts \
  --apply \
  --batch=100
```

Actual result:

```text
processed: 8
unchanged: 0
updated: 8
skipped: 0
conflicted: 0
failed: 0
```

Không có record conflict hoặc failure.

## 2. Before/after keyword coverage

### Before

- keywordTokens coverage: 0/8
- keywordPhrases coverage: 0/8

### After

- approved Writing rules: 8
- English: 8
- French: 0
- keywordTokens coverage: 8/8
- keywordPhrases coverage: 8/8

## 3. Content và embedding preservation evidence

Pre-backfill preservation hash:

```text
025d045cd9e0403f6f967ffb79664471548ebce14f18439078cb2dec79f3f375
```

Post-backfill preservation hash:

```text
025d045cd9e0403f6f967ffb79664471548ebce14f18439078cb2dec79f3f375
```

The hash covers:

- `_id`
- content version
- ISO approval timestamp
- `data`
- embedding status
- embedding key
- embedding model
- embedding version
- embedding vector dimension
- stable vector length checksum

Mô hình embedding:

- key: `writing-v1`
- model: `gemini-embedding-001`
- all 8 rules: 3072 dimensions
- hash before/after unchanged

Vector values and credentials were not printed.

Read-only snapshot also confirmed:

- 7 rules at version 1
- present/has rule at version 3
- approval timestamps unchanged
- all embedding statuses remain `ready`

## 4. Idempotency verification

Dry-run rerun:

```text
processed: 8
unchanged: 8
updated: 0
skipped: 0
conflicted: 0
failed: 0
```

Keyword metadata is stable and idempotent.

## 5. Index creation

Final regular index inventory:

| Name | Key |
|---|---|
| `_id_` | `{ _id: 1 }` |
| `writing_kind_language_approved` | `{ kind: 1, language: 1, approvedAt: -1, _id: 1 }` |
| `writing_kind_language_keyword` | `{ kind: 1, language: 1, keywordTokens: 1, approvedAt: -1 }` |

Creation result:

```text
writing_kind_language_approved: created
writing_kind_language_keyword: created
```

No existing index was dropped.

No phrase index was created.

No Atlas Vector Search index or vector field was modified.

## 6. Actual retrieval pipeline execution plans

The plans below match the pipeline shape used in `retrieveWritingKnowledgeContext`.

### Broad metadata pipeline

Actual shape:

```text
$match:
  kind = writing_rule
  language = en
  approvedAt is Date
$sort:
  approvedAt = -1
  _id = 1
$limit: 20
$project:
  identity, version, language, level, category,
  errorCode, conceptKey, approval, title, ruleVi, examples
```

Explain result:

```text
winningPlan: LIMIT
indexName: writing_kind_language_approved
stage: LIMIT
docsExamined: 8
keysExamined: 8
nReturned: 8
executionTimeMillis: 2
isMultiKey: false
```

Nested stages:

```text
LIMIT
  -> PROJECTION_DEFAULT
    -> FETCH
      -> IXSCAN writing_kind_language_approved
```

### Keyword pipeline

Actual shape:

```text
$match:
  kind = writing_rule
  language = en
  approvedAt is Date
  keywordTokens $in [i, has, a, book]
$set:
  keywordRelevance =
    size(setIntersection($keywordTokens, [i, has, a, book]))
$sort:
  keywordRelevance = -1
  approvedAt = -1
  _id = 1
$limit: 20
$project:
  identity, version, language, level, category,
  errorCode, conceptKey, approval, title, ruleVi, examples
```

Explain result:

```text
winningPlan: PROJECTION_DEFAULT
indexName: writing_kind_language_keyword
docsExamined: 1
keysExamined: 6
nReturned: 1
executionTimeMillis: 0
isMultiKey: true
```

Nested stages:

```text
PROJECTION_DEFAULT
  -> FETCH
    -> IXSCAN writing_kind_language_keyword
```

Index bounds used:

- kind = `writing_rule`
- language = `en`
- keywordTokens = `a`, `book`, `has`, `i`
- approvedAt range

### Cost assessment

Broad query:

- used approved compound index
- bounded by 20
- current dataset examined exactly 8 documents

Keyword query:

- used multikey compound index
- 6 keys examined
- 1 document fetched
- 1 returned

Small-dataset benchmark limitation:

- IXSCAN plus low examined counts do not prove scalability
- cache and warm-up effects make milliseconds unreliable
- only one 4-token sample was explained
- index maintenance and multikey key growth remain unmeasured
- 8-rule collection cannot benchmark candidate overflow or sort pressure

## 7. Controlled live retrieval test

Gate status:

- enabled only in the controlled test process
- not permanently modified in `.env`
- not enabled in application/production configuration

`globalThis.fetch` was overridden to fail if called.

`fetchCalls: 0`.

No LLM request or embedding request occurred.

### English controlled tests

All English requests returned `status: found`:

- `I has a book.`
- `She enjoys to swim.`
- `He wants playing football.`
- `I like eatted apples.`
- `She can sings very well.`
- `I am interested in learn English.`
- `I like to eat apples.`

Typical bounded diagnostics:

- candidateCount: 8
- returnedRuleCount: 8
- payloadChars: 4454
- metadataQueryCount: 2
- vectorQueryCount: 0
- examples per returned rule: 1

Returned English candidate IDs across test output:

| Rule ID | Title | Version |
|---|---|---:|
| `writing:en:present-have-agreement` | Cách dùng have và has ở hiện tại đơn | 3 |
| `writing:en:auto-2591e21237f1dd0c417f66eca544e45a98601a415264a01e04d1dd6f9505ab5c` | Định dạng động từ | 1 |
| `writing:en:auto-f54b4e4aac92504573d83d580e693a0cafdee9cddd93d181925ca369d36bdfb5` | Động từ đi kèm V-ing | 1 |
| `writing:en:auto-927fefd0e66bc025af2d45f4dcac518c8f7085d63714e7c1b0fa502596bdb390` | Định dạng động từ sau giới từ | 1 |
| `writing:en:auto-483e3d4fe71fb69124bb67d6518495b0f48ae9b1ff706a3b82137e6e54a23b8b` | Cách dùng 'stop' với V-ing và to-infinitive | 1 |

The exact long hash IDs in this table are selected from live output and should be treated as evidence snapshots, not correction authorities.

Valid sentences such as `I like to eat apples.` returned candidates, confirming retrieval does not classify text as an error.

Invalid/valid candidates may both appear in a retrieval context. This API only returns knowledge candidates; it does not determine grammatical applicability.

### French controlled test

Request:

```text
Hier, elle est allé au marché.
```

Result:

```text
status: empty
rules: 0
candidateCount: 0
```

No English rule was returned.

### Bounds

Observed:

- max returned rules: 8
- payload: 4454 chars
- default payload limit: 8000 chars
- max examples per rule: 2
- vector query count: 0
- fetch calls: 0

No student writing was persisted.

## 8. Final validation

Commands:

```bash
npx tsc --noEmit
npm run test:writing
git diff --check
```

Results:

- `npx tsc --noEmit`: PASS
- `npm run test:writing`: 105/105 PASS
- `git diff --check`: PASS

LC-01, LC-02 and LC-03 remain covered.

## 9. Remaining limitations

- Live benchmark is small: 8 approved rules.
- French Knowledge Base coverage is empty.
- English candidate set may include 8 broad/keyword candidates even for valid sentences.
- Retrieval candidates are not grammatical applicability decisions.
- Database-side token intersection ranking is not identical to application weighted phrase ranking.
- Common function-word tokens can still affect candidate intersection.
- Candidate limit occurs before final weighted application ranking in the current implementation.
- The controlled gate was run temporarily and remains not enabled permanently.
- No resume/retry hardening was added.
- No pre-detection integration was added.
- No Vector Retrieval was added.

## 10. Readiness decision for KF-03

KF-02C operational work is complete.

Backend readiness:

- backfill applied successfully
- metadata coverage complete
- idempotent
- content/embedding preservation hash unchanged
- broad index created
- keyword multikey index created
- IXSCAN observed in actual-shaped explain
- controlled retrieval test completed
- regression suite remains 105/105

Remaining architecture readiness:

- vector retrieval is not implemented
- pre-detection integration is not implemented
- application ranking consistency should be handled in KF-04
- production gate remains disabled

Readiness decision:

- **Approved to proceed to the next independently scoped architecture phase only after a separate implementation approval.**
- **KF-03 is not implemented by this execution.**
