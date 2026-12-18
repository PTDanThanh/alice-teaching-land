# KF-03 — Adaptive Vector Retrieval

Ngày: 2026-12-05

Phạm vi: implement adaptive pre-detection vector retrieval foundation, shared retrieval budget, and hybrid candidate merge. Không tích hợp `assessWriting`, không thay đổi Detection/Verification, không implement KF-04–KF-08.

## Tổng quan

Đã thêm:

- shared request-scoped retrieval budget
- runtime operation reservation
- adaptive document/middle/tail query planning
- document-first vector retrieval
- category-independent `writing_rules_vector` query
- stale embedding rejection
- metadata + keyword + vector candidate merge
- disabled-by-default `WRITING_PRE_VECTOR_ENABLED`
- rich bounded retrieval diagnostics
- controlled live retrieval testing

Production assessment remains unchanged.

---

## KF-03.01 — Shared retrieval budget

**Files:**

- [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts)

**Types/functions:**

- `WritingRetrievalBudget`
- `DEFAULT_WRITING_PRE_DETECTION_BUDGET`
- `WritingRetrievalBudgetState`
- `createWritingRetrievalBudgetState`
- `reserveWritingRetrievalOperation`
- `releaseWritingRetrievalOperation`

### Default budget

| Resource | Default |
|---|---:|
| max Mongo retrieval queries | 6 |
| max concurrent operations | 2 |
| total retrieval deadline | 8000 ms |
| max final rules | 8 |
| serialized payload | 8000 chars |
| max examples/rule | 2 |
| metadata candidates | 20 |
| keyword candidates | 20 |
| vector candidates/query | 8 |
| vector queries | 4 |
| embedding requests | 4 |

### Runtime enforcement

Before an asynchronous operation, code reserves:

- Mongo query quota
- embedding request quota
- vector query quota
- concurrent operation quota
- shared absolute deadline

Budget exhaustion reasons include:

- `TOTAL_RETRIEVAL_DEADLINE`
- `CONCURRENT_OPERATION_LIMIT`
- `MONGO_QUERY_LIMIT`
- `EMBEDDING_REQUEST_LIMIT`
- `VECTOR_QUERY_LIMIT`

The existing embedding implementation cannot receive a request-local remaining-time override. It still uses `AbortSignal.timeout(12_000)`, so the shared deadline is a best-effort outer limit for operations and not a cancellable deadline for the embedding HTTP request.

Mongo aggregate calls receive bounded `maxTimeMS` values derived from remaining budget time where supported.

---

## KF-03.02 — Adaptive query planning

**Function:** `planWritingAdaptiveQueries`

Word limits:

| Word count | Maximum embedding requests |
|---|---:|
| 1–25 | 1 |
| 26–100 | 2 |
| 101–250 | 3 |
| above 250 | 4 |

Planning behavior:

- short document: one document query
- medium/long document: document plus middle focus range
- very long document: document plus middle and tail focus ranges
- LC-03 chunk/sentence offsets are only used to select text slices
- original text and offsets are not modified
- equivalent text queries are deduplicated exactly
- query text is capped at 2.000 chars

The planner does not interpret candidate count as grammatical applicability.

---

## KF-03.03 — Pre-detection embedding

**Existing implementation reused:** [lib/writing/embedding.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/embedding.ts)

Validated configuration:

- model: `gemini-embedding-001`
- profile: `writing-v1`
- dimensions: `3072`
- existing API key env convention preserved
- no provider/model change
- no embedding regeneration
- no student embedding persistence

At runtime:

- profile/model/dimension compatibility is checked
- embedding vectors are validated as finite 3072-dimensional vectors
- all-zero vectors are rejected
- query vectors are held in memory only

The embedding implementation remains Gemini-compatible and preserves existing free-tier gateway restrictions.

---

## KF-03.04 — Category-independent vector retrieval

**Function:** `retrievePreDetectionVectorCandidates`

Vector search does not require:

- detector category
- errorCode
- quote
- replacement
- explanation

Actual `$vectorSearch` pipeline:

```text
$vectorSearch
  index: writing_rules_vector
  path: embedding.vector
  queryVector: temporary query embedding
  numCandidates: 160
  limit: maxVectorCandidates
  filter:
    kind = writing_rule
    language = query.language
    embeddingStatus = ready
    embedding.key = writing-v1
    embedding.model = gemini-embedding-001
$match
  kind = writing_rule
  language = query.language
  approvedAt is Date
  embeddingStatus = ready
  embedding.key = writing-v1
  embedding.model = gemini-embedding-001
  $expr: embedding.version == rule version
$project
  identity, version, language, level, category,
  errorCode, conceptKey, title, ruleVi, examples,
  vectorSearchScore
```

Category and CEFR are not hard filters.

Stale embeddings are rejected by the `embedding.version == version` `$expr`.

Existing `WRITING_VECTOR_MIN_SCORE` remains the default threshold with default 0.55.

### Atlas index compatibility

Read-only index definition confirmed:

- index: `writing_rules_vector`
- status: `READY`
- queryable: all 3 shards
- vector path: `embedding.vector`
- dimensions: `3072`
- similarity: cosine
- filter fields:
  - `kind`
  - `language`
  - `category`
  - `embeddingStatus`
  - `embedding.key`
  - `embedding.model`

Supported prefilters used:

- `kind`
- `language`
- `embeddingStatus`
- `embedding.key`
- `embedding.model`

No index was modified or recreated.

---


## KF-03.05 — Hybrid merge

The merge foundation deduplicates by `entryId` and keeps the newest valid version.

Candidate channels:

- metadata
- keyword
- vector

Vector candidates preserve:

- entry ID
- version
- vector similarity score
- source=`vector`
- `sources=["vector"]`

Metadata candidates preserve metadata provenance.

Raw vector similarity is not combined with weighted keyword or CEFR scores.

The final rule list remains bounded and duplicate candidates do not consume extra payload capacity.

### Existing ranking inconsistency

Mongo-side keyword candidate ranking currently uses token intersection count and approvedAt.

Application-side ranking additionally uses:

- exact phrase matches
- exact token matches
- title/rule/example relevance
- CEFR tie-break

Mongo-side limit can still exclude a highly relevant phrase match. This remains intentionally unaddressed until KF-04.

Vector similarity is retrieval relevance only, not grammatical applicability.

---

## KF-03.06 — Failure and deadline handling

Handled states:

- missing embedding config
- disabled vector gate
- embedding timeout/provider failure
- invalid model/profile/dimension
- invalid vector value or all-zero vector
- Mongo vector query failure
- missing index
- empty vector result
- shared deadline exhaustion
- metadata/keyword/vector partial success

If vector retrieval fails, metadata/keyword candidates remain valid.

Distinction:

- no candidates: `empty`
- retrieval failure: `unavailable`
- partial: context status may be `found` or `empty` with `partialFailures`

No additional operation starts after deadline or quota exhaustion.

### Feature gate

New gate:

```text
WRITING_PRE_VECTOR_ENABLED=true
```

Default: disabled.

It was enabled only inside controlled test processes.

---

## KF-03.07 — Observability

`WritingKnowledgeContext.diagnostics` includes:

- returned/total candidate counts
- metadata query count
- keyword query count
- vector query count
- embedding request count
- total Mongo query count
- planned query count
- actual query count
- sentence count
- chunk count
- candidate count by channel
- deduplicated candidate count
- payload size
- duration
- deadline/exhaustion reason
- vector skip reason
- partial failures

Development logs only include request ID, language, level and bounded counts/duration. Student text, API keys and vectors are not logged.

---

## KF-03.08 — Tests

New unit tests cover:

- short/long adaptive plans
- middle/tail focus ranges
- query deduplication
- runtime budget reservation
- deadline/concurrency enforcement
- disabled vector gate
- exact profile/model/dimension
- invalid dimension fallback
- metadata/keyword/vector hybrid merge

Existing Writing suite result:

```text
111/111 PASS
```

Existing 105 tests remain covered.

LC-01, LC-02 and LC-03 remain unchanged.

---

## Controlled live retrieval

Environment:

- Atlas database: `test`
- profile: `writing-v1`
- model: `gemini-embedding-001`
- dimensions: `3072`
- vector gate: enabled only in test process
- embedding requests: 8 total
- maxEmbeddingRequests per context: 1

### Test cases

1. `I has a book.`
2. `I like eatted apples.`
3. `She enjoys to swim.`
4. `He wants playing football.`
5. `I am interested in learn English.`
6. `I like to eat apples.`
7. One 193-character document containing multiple structures
8. `Hier, elle est allé au marché.`

### Live result summary

English:

- status: `found`
- returned: 8 rules per English case
- payload: approximately 4819–4822 chars
- vector query: 1
- embedding request: 1
- total Mongo queries: 3
- partial failures: none

French:

- status: `empty`
- 0 English/French rules
- 1 embedding request
- 1 vector query
- 0 returned candidates

Repeated candidate sources were all `vector` for live merged contexts. `I has a book.` vector scores ranged approximately 0.745–0.824.

Valid sentence `I like to eat apples.` also returned candidates. This does not indicate an error or grammatical applicability.

### Resource usage

- total embedding requests: 8
- total LLM calls: 0
- persistent student embedding writes: 0
- no API key or student text was logged

---

## Remaining limitations

- Adaptive live long-document planner was unit-tested; live vector pass used one embedding per context.
- Vector query timeout cancellation is delegated to existing embedding/Mongo implementations.
- Metadata/keyword Mongo operations do not fully share actual retry accounting for every external retry.
- Concurrent operations are reserved and released, but metadata/keyword/vector execution is not fully concurrent.
- Database-side token ranking differs from application weighted phrase ranking.
- Candidate limit can occur before final weighted ranking.
- A full 250–6000-character live quality benchmark is not included.
- Production gate remains disabled.
- No `assessWriting`, Detection or Verification integration.
- No vector call is currently made from the production assessment pipeline.

---

## Readiness for KF-04

KF-04 should implement complete ranking across the merged channel foundation and should address:

- unified exact phrase/token relevance
- title/example weighting
- database candidate window expansion
- candidate limit after merged ranking
- vector score kept separate
- applicability remains outside ranking

KF-03 implementation is complete and stops before KF-04.
