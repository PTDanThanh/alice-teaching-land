# Triển khai Knowledge-first KF-02B — Keyword Retrieval Capability

Ngày triển khai: 2026-12-05

Phạm vi: chỉ triển khai KF-02B. Không tích hợp retrieval vào `assessWriting`, không thay đổi Detection/Verification, không triển khai KF-03–KF-08.

## Tóm tắt thực thi

Đã thực hiện:

- sửa candidate selection bias bằng keyword pipeline trước final relevance ranking
- giữ broad metadata retrieval làm fallback
- thêm deterministic Unicode-aware keyword normalization cho English và French
- hỗ trợ exact token, 2–3 word phrase, apostrophe/contraction
- thêm optional `keywordTokens` và `keywordPhrases` cho rule mới được approve
- giữ existing rules không có keyword fields qua broad metadata fallback
- merge keyword và broad candidates, deduplicate theo entryId/version
- CEFR chỉ làm secondary tie-break
- cập nhật default payload budget thành 8.000 chars; tối đa 12.000 chars
- giới hạn 2 examples trên mỗi rule
- không gọi LLM hoặc embedding
- không thay đổi student feedback schema hoặc assessment pipeline

---

## KF-02B.01 — Candidate selection bias

**Thay đổi:** document-first retrieval giờ chạy hai metadata pipelines song song:

1. keyword candidates bằng optional `keywordTokens`
2. broad metadata candidates bằng approved/language query

Không áp dụng approval recency trước relevance.

Broad metadata sort vẫn sort `approvedAt` descending vì fallback candidate retrieval, nhưng final ranking tính relevance trước rồi mới CEFR. Keyword candidates có thể vượt older broad 20-candidate window.

Implementation: [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts)

- document-first API: gần [rule-search.ts:1070](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts:1070)
- `Promise.allSettled` broad/keyword: gần [rule-search.ts:1180](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts:1180)

---

## KF-02B.02 — Keyword normalization

**Exported functions:**

- `normalizeWritingKeywords`
- `buildWritingKeywordTokens`
- `buildWritingKeywordPhrases`

Implementation nằm trong [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts).

### Algorithm

1. `NFKC` normalization.
2. Convert curly apostrophe `’`/`‘` về ASCII `'`.
3. Unicode regex `\p{L}`, `\p{N}` cho English/French Unicode letters.
4. Lowercase case-insensitive.
5. Tokenize contractions and hyphenated terms.
6. Splitting apostrophe/hyphen để thêm cả:
   - contraction/component như `l'élève`
   - components như `élève`
7. Deduplicate tokens.
8. Generate 2–3 word phrases từ normalized token stream.
9. Cap 40 tokens/phrases per normalization operation.

Không remove meaningful grammatical function words.

Không replace or normalize `document` gốc. `document.slice(0, 6000)` chỉ là retrieval copy; offsets/sentences không bị thay đổi.

### Exact matching

Ranking dùng normalized rule content:

- exact token intersection
- exact 2–3 phrase intersection
- không dùng `includes()` trên raw substring

Token matches được cộng 2 điểm.

Exact phrase matches được cộng 6 điểm.

---

## KF-02B.03 — Optional keyword fields and ingestion compatibility

**WritingRule optional fields:**

```ts
keywordTokens?: string[];
keywordPhrases?: string[];
```

Được khai báo trong [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts).

### Approval compatibility

`approveWritingRule` tạo deterministic fields khi approve/update:

- từ `language`
- `category`
- `errorCode`
- `conceptKey`
- title
- ruleVi
- incorrect/corrected examples

Không thêm LLM call.

Không thay đổi embedding text hoặc embedding request. Existing vector behavior remains unchanged.

Existing rules không có fields vẫn được broad retrieval tìm thấy. Keyword pipeline chỉ match optional fields và không làm existing rules disappear.

### Backfill

Chưa chạy backfill/migration.

Recommended approved-only backfill sau approval:

1. read approved `writing_rule` records
2. generate fields bằng exported deterministic functions
3. update matching `_id/version/approvedAt`
4. verify version unchanged
5. batch bounded
6. retry failed documents

Backfill không cần LLM hoặc embedding.

No production index, migration or backfill was executed.

---

## KF-02B.04 — MongoDB query strategy

### Broad fallback query

Pipeline:

```text
$match:
  kind = writing_rule
  language = query.language
  approvedAt is Date
$sort approvedAt descending, _id ascending
$limit maxCandidates
$project candidate fields
```

### Keyword query

Pipeline:

```text
$match:
  kind = writing_rule
  language = query.language
  approvedAt is Date
  keywordTokens $in normalizedDocumentTokens
$limit maxKeywordCandidates
$project candidate fields
```

### Boundaries

- approved rules only
- strict language filter
- no CEFR filter
- no detector category/errorCode/quote/replacement/explanation dependency
- no regex in Mongo
- no full application-side collection loading
- max 20 broad candidates
- max 20 keyword candidates
- metadata timeout 3.000 ms by default

### Existing rules

Rules không có `keywordTokens` still matched by broad metadata fallback.

### Index requirements

Không tạo production index.

If production benchmark shows keyword pipeline requires index support, proposed index:

```javascript
db.knowledge_entries.createIndex(
  {
    kind: 1,
    language: 1,
    approvedAt: -1,
    keywordTokens: 1,
  },
  { name: "writing_kind_language_approved_keyword" },
);
```

This is a proposed index only.

Potential additional phrase index may be useful only after benchmark:

```javascript
db.knowledge_entries.createIndex(
  {
    kind: 1,
    language: 1,
    approvedAt: -1,
    keywordPhrases: 1,
  },
  { name: "writing_kind_language_approved_phrase" },
);
```

Do not create either index without approval.

### Execution plan

Không có suitable Atlas execution environment trong audit session. Vì vậy không có `explain("executionStats")` evidence.

The feature remains enabled with bounded `$in` and fallback in unit-tested code. If real production collection/environment benchmark shows collection scan or timeout for `keywordTokens`, the keyword phase should be feature-gated until an approved index is created.

---

## KF-02B.05 — Ranking and deduplication

### Merge

Candidates from:

- keyword pipeline
- broad metadata pipeline

are merged in a map keyed by `entryId`.

Nếu cùng entryId có nhiều versions:

- keep highest valid version
- malformed/lower version candidates không replace valid candidate

### Final ranking

1. candidate đã approved và đúng language
2. exact phrase/token relevance
3. relevance across title/ruleVi/examples/errorCode/conceptKey
4. CEFR distance tie-break
5. newer version tie-break
6. lexicographic `_id` tie-break

CEFR không hard-filter.

Một A1 rule có thể rank trên C2 rule nếu it is more relevant.

Keyword/high metadata relevance is not proof of grammatical applicability.

---

## KF-02B.06 — Payload and resources

### Budget

**Default:**

| Resource | Default |
|---|---:|
| broad metadata candidates | 20 |
| keyword candidates | 20 |
| final rules | 8 |
| payload | 8.000 chars |
| maximum payload | 12.000 chars |
| examples per returned rule | 2 |
| metadata timeout | 3.000 ms |

`WritingRetrievalBudget` clamps:

- maxCandidates: 1–50
- maxKeywordCandidates: 1–50
- maxRules: 1–12
- maxPayloadChars: 1.000–12.000
- metadataMaxTimeMs: 100–5.000
- maxExamplesPerRule: 0–2

### Serialized payload

Payload size is measured after:

- limiting examples
- constructing the actual `WritingRuleReference`
- `JSON.stringify(item).length`

Actual JSON overhead is included.

Rule text is never partially truncated. Payload builder skips an item that would exceed budget instead of truncating title/ruleVi meaning.

### Future shared resources

KF-03 or later integration must share:

- same request budget object
- Mongo query deadline
- embedding deadline
- vector query deadline
- payload budget
- concurrency limit
- total retrieval deadline
- metadata/keyword/vector candidate caps

Embedding and vector retrieval must remain adaptive. They must not be unconditional document-wide operations.

---

## Error handling

### Keyword failure

Nếu keyword pipeline reject nhưng broad pipeline:

- success: fallback candidates returned
- success but empty and broad success: `empty`
- reject: if no keyword candidates and broad reject: `unavailable`

### Broad failure

Nếu broad reject nhưng keyword success có candidate: keyword result is preserved.

Nếu both reject: `unavailable`.

Retrieval failures không block future assessment.

Trong development-only logs chỉ ghi counts/status/duration/requestId/language/level. Không log student text or API keys.

---

## Tests đã thêm hoặc cập nhật

**File:** [tests/writing-rule-search.test.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/tests/writing-rule-search.test.ts)

Các regression KF-02B:

1. Relevant older rule outside latest candidate window.
2. Exact token no substring false match.
3. English and French normalization.
4. French accents and apostrophes.
5. Lower CEFR relevance.
6. Language and approval isolation.
7. Existing rules without normalized metadata via broad fallback.
8. Keyword failure with broad fallback.
9. Empty KB.
10. Deterministic ranking and version dedup.
11. Payload and examples bounded.
12. Issue-based retrieval compatibility.
13. zero LLM/embedding calls.
14. bounded keyword pipeline construction.

Mock harness was updated to distinguish:

- metadata pipeline
- keyword pipeline
- vector pipeline
- document pipeline

Issue-based `retrieveWritingReferences` behavior remains on its existing code path.

---

## Validation results

Đã chạy:

```text
npx tsc --noEmit
PASS

npm run test:writing
96/96 PASS

git diff --check
PASS
```

Existing baseline retained:

- 89/89 previous suite
- plus 7 KF-02B tests
- total 96/96

LC-01, LC-02, LC-03 remain covered by existing tests.

---

## Remaining limitations

1. Existing rules without optional keyword fields do not receive keyword candidate selection until a backfill or future re-approval.
2. Broad metadata fallback remains recency-sorted and limited before local ranking.
3. No phrase index is created.
4. No production `explain("executionStats")`.
5. Keyword matching does not prove grammatical applicability.
6. Pre-detection retrieval is not called in `assessWriting`.
7. No total retrieval deadline or vector budget yet.
8. No automatic index migration.

---

## Requirements for KF-03

KF-03 should add vector retrieval only after approval and should preserve:

- adaptive retrieval budgets
- no unconditional per-document embedding
- shared request budget with metadata/keyword/targeted retrieval
- 1 document-level embedding maximum for baseline pre-detection
- no student embedding persistence
- no additional LLM calls
- existing Groq/Gemini free-tier policy
- broad/keyword candidates merged with vector candidates
- vector similarity never treated as applicability proof
- stale embedding/version/key/model exclusion
- existing vector threshold and version validation
- payload caps including JSON overhead

---

## Kết luận

KF-02B đã triển khai keyword capability trong cùng module `rule-search.ts`, không tạo module không cần thiết.

Tầng hiện tại:

- metadata-first
- keyword-enhanced
- deterministic
- bounded
- fallback-safe
- existing-rules-compatible
- no LLM/embedding calls
- no production database change
- no assessment pipeline integration

---

# Phần tiếp nối — KF-02C Retrieval Hardening

Ngày kiểm tra: 2026-12-05

Phạm vi: hardening keyword retrieval, read-only Knowledge Base audit, reusable deterministic backfill script và regression tests. Không triển khai KF-03–KF-08.

## KF-02C.01 — Knowledge Metadata Coverage Audit

**Xác nhận bằng read-only MongoDB operations**

Môi trường database phù hợp đã khả dụng qua `MONGODB_URI`.

Chỉ thực hiện count, aggregate và `indexes()`; không đọc/snapshot student content, không tạo hoặc xóa index.

Kết quả audit:

| Metric | Count |
|---|---:|
| Approved Writing rules | 8 |
| English rules | 8 |
| French rules | 0 |
| Rules with non-empty keywordTokens | 0 |
| Rules with non-empty keywordPhrases | 0 |
| Rules missing/empty keyword metadata | 8 |
| Rules with ready embeddings | 8 |

Existing indexes for `knowledge_entries`:

- `_id_` only

Không phát hiện compound index cho `kind/language/approvedAt/keywordTokens/keywordPhrases`.

## KF-02C.02 — Deterministic backfill

**File added:** [scripts/backfill-writing-keywords.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/backfill-writing-keywords.ts)

### Reusable functions

- `parseBackfillOptions`
- `buildBackfillKeywords`
- `runWritingKeywordBackfill`

Script reuse exact exported keyword generators:

- `buildWritingKeywordTokens`
- `buildWritingKeywordPhrases`

from [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts).

### Safety behavior

- dry-run mặc định
- chỉ `--apply` bật database update
- candidate filter only `kind=writing_rule` và approvedAt Date
- batch size bounded and default 100
- ID sort and cursor resume
- optional `--resume=<file>` checkpoint
- optional `--cursor=<id>` start cursor
- optimistic update guards `_id`, `kind`, `version`, `approvedAt` và `data`
- preserve embedding fields and content version
- no embedding/LLM call
- no production database write executed

### Commands

Dry-run:

```bash
npx tsx --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/backfill-writing-keywords.ts --batch=100
```

Apply only after explicit approval:

```bash
npx tsx --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/backfill-writing-keywords.ts --apply --batch=100
```

Resume:

```bash
npx tsx --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/backfill-writing-keywords.ts --apply --batch=100 --resume=.writing-keyword-backfill.cursor
```

### Reported counters

- `processed`
- `unchanged`
- `updated`
- `skipped`
- `conflicted`
- `failed`

No apply mode was executed.

## KF-02C.03 — Candidate selection hardening

**Exact files:** [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts)

Current keyword query has been hardened:

1. `$match` strict kind/language/approvedAt/keyword `$in`.
2. database-side exact token intersection is calculated with `$setIntersection`.
3. candidates sort by:
   - keyword intersection size descending
   - approvedAt descending
   - `_id` ascending
4. only then `$limit=20`.

This avoids limit-before-relevance selection when the feature gate is enabled.

Broad metadata retrieval remains separate and is merged with keyword candidates application-side. Candidate map keeps the newest valid version for duplicate IDs.

Because no suitable keyword index exists, the production gate is disabled by default:

```text
WRITING_PRE_KEYWORD_ENABLED=true
```

is required to enable the keyword pipeline. No index is created and no unbounded fallback is allowed.

## KF-02C.04 — Ranking improvements

`normalizeWritingKeywords` was hardened to:

- retain Unicode letters and accents
- normalize NFKC
- normalize curly apostrophes
- preserve exact apostrophe/contraction components
- preserve hyphenated components
- add 2–3 word phrase candidates
- preserve meaningful function words
- reduce, not discard, common-token noise by score weight
- preserve tail terms from documents longer than 80 raw tokens

Tail coverage selects the final 40 tokens plus the first 40 tokens before token cap/deduplication, preventing only the first 40 words from governing context.

Exact phrase match weight: 6.

Exact meaningful token match weight: 2.

Common function-word match weight: 0.25.

CEFR remains a secondary deterministic tie-break.

## KF-02C.05 — MongoDB index and explain audit

Read-only explain plan results:

### Broad metadata plan

```text
winningPlan: PROJECTION_SIMPLE
totalDocsExamined: 119
totalKeysExamined: 0
nReturned: 8
executionTimeMillis: 0
```

The broad explain found no relevant index for the match and examined 119 collection documents.

### Keyword plan

```text
totalDocsExamined: 119
totalKeysExamined: 0
nReturned: 0
executionTimeMillis: 0
```

No keyword field exists in current records, but the plan confirms the `$match` path currently has no keyword index.

### Proposed index

Do not create without approval:

```javascript
db.knowledge_entries.createIndex(
  {
    kind: 1,
    language: 1,
    approvedAt: -1,
    keywordTokens: 1,
  },
  { name: "writing_kind_language_approved_keyword" },
);
```

A phrase index is not yet justified:

```javascript
db.knowledge_entries.createIndex(
  {
    kind: 1,
    language: 1,
    approvedAt: -1,
    keywordPhrases: 1,
  },
  { name: "writing_kind_language_approved_phrase" },
);
```

No index was created or dropped.

## KF-02C.06 — Regression tests

New KF-02C tests cover:

- backfill dry-run no writes
- idempotent backfill
- version/approval/embedding preservation
- concurrent update conflict
- malformed and unapproved filtering
- important terms at document tail
- common function-word weighting
- French accents and apostrophes
- phrase integrity
- disabled keyword feature gate

Backfill result counters are unit-testable through `runWritingKeywordBackfill`.

## Validation

Validated:

```text
npx tsc --noEmit
PASS

npm run test:writing
105/105 PASS

git diff --check
PASS
```

The 96-test baseline remains fully preserved; 9 KF-02C regression tests were added.

## Remaining blockers

- All 8 approved rules lack normalized keyword metadata.
- French approved Writing-rule coverage is 0.
- No keyword compound/multikey index exists.
- Execution plan evidence confirms no keyword index and a collection-wide/document scan.
- Dry-run apply cannot be considered complete until approval for backfill.

## Readiness for KF-03

KF-03 remains blocked until:

1. keyword backfill is approved and applied
2. keyword index is approved and created
3. explain plan shows bounded IXSCAN behavior
4. adaptive retrieval budget is approved
5. pre-detection integration is explicitly approved

Vector retrieval must remain disabled because it is outside KF-02C scope.
