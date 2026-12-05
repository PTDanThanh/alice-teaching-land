# KF-02C — Operational Acceptance

Ngày: 2026-12-05

Phạm vi: read-only acceptance của KF-02C. Không chạy `--apply`, không tạo hoặc xóa index, không kích hoạt `WRITING_PRE_KEYWORD_ENABLED`, không tích hợp retrieval vào `assessWriting`.

## Trạng thái tổng quan

| Check | Kết quả |
|---|---|
| TypeScript | PASS |
| Writing regression baseline | 105/105 PASS |
| Git diff check | PASS |
| Dry-run backfill | PASS — 8 rules processed, 0 writes |
| Backfill apply | Chưa chạy |
| Index creation | Chưa chạy |
| Keyword feature gate | Đang disabled |
| Vector retrieval | Chưa implement |
| Production assessment integration | Chưa implement |

---

## Task 1 — Backfill Safety Validation

### 1.1. Dry-run

Lệnh chạy:

```bash
node --conditions=react-server \
  --env-file-if-exists=.env \
  --env-file-if-exists=.env.local \
  --import tsx \
  scripts/backfill-writing-keywords.ts \
  --batch=100
```

Kết quả thực tế:

```text
mode: dry-run
processed: 8
unchanged: 0
updated: 0
skipped: 8
conflicted: 0
failed: 0
```

Các bản ghi đều bị count là `skipped` trong dry-run vì implementation hiện tại chưa có trường keyword. Đây là behavior của script hiện tại, không phải kết quả update.

Không phát sinh MongoDB write.

### 1.2. So sánh keyword generation

`approveWritingRule` tạo:

- `keywordTokens` từ language, category, errorCode, conceptKey, title, ruleVi và examples.
- `keywordPhrases` từ title, ruleVi và examples.

Backfill [scripts/backfill-writing-keywords.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/backfill-writing-keywords.ts) gọi đúng hai exported functions:

- `buildWritingKeywordTokens`
- `buildWritingKeywordPhrases`

Từ cùng:

- [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts)

Vì vậy:

- `approveWritingRule` và backfill dùng cùng implementation generator.
- Không có generation khác nhau.
- Không có hardcoded student sentence/correction.

### 1.3. Approval filtering

Script filter:

```ts
{
  kind: "writing_rule",
  approvedAt: { $type: "date" }
}
```

Chỉ approved Writing rules được query.

### 1.4. Preserved fields

Apply mode chỉ dùng `$set` cho:

- `keywordTokens`
- `keywordPhrases`

Không thay:

- `_id`
- `version`
- `approvedAt`
- `approvedBy`
- `data`
- `embeddingStatus`
- `embedding`

Content, version, approval and embedding fields không nằm trong update set.

### 1.5. Concurrent update protection

Update filter là:

```ts
{
  _id,
  kind: "writing_rule",
  version,
  approvedAt,
  data
}
```

Nếu rule content/version/approval bị concurrent update:

- `matchedCount = 0`
- script count `conflicted`
- không ghi keyword metadata lên record mới

### 1.6. Retry behavior

**Đã kiểm tra**

- dry-run có thể rerun idempotently
- apply có optimistic guard
- conflict count có thể được report
- rerun không có `--resume` hoặc `--cursor` sẽ quét lại approved rules

**Remaining hardening blocker**

Nếu chạy với `--resume=<file>`, script vẫn advances checkpoint sau mỗi record, kể cả conflict hoặc failed record. `resume` rerun sẽ tiếp tục sau cursor và có thể bỏ qua conflict/failed record.

Operationally safe retry nên:

- không advance resume cursor cho conflict/failed
- hoặc lưu conflict/failed `_id` trong checkpoint/retry list
- hoặc yêu cầu rerun without resume để scan lại toàn batch

Trạng thái hiện tại: conflict/failure can be retried safely only by rerunning the full query without resume/cursor. It is not fully safe to assume a resume checkpoint retries those records.

### 1.7. LLM and embedding calls

- không gọi `generateJSON`
- không import embedding API
- không gọi `createWritingEmbedding`
- chỉ đọc rule content và ghi hai keyword arrays trong apply mode

---

## Task 2 — MongoDB Index Review

### Baseline database

Read-only audit xác nhận:

- approved Writing rules: 8
- English: 8
- French: 0
- keyword metadata: 0/8
- ready embeddings: 8/8
- existing collection indexes: `_id_` only

Không có production index được tạo.

### Candidate broad metadata index

```text
{ kind: 1, language: 1, approvedAt: -1, _id: 1 }
```

Đánh giá:

- `kind/language` là equality predicates.
- `approvedAt` là range phía sau equality; sort descending matches index.
- `_id` support deterministic tie-break.
- không phải multikey.
- selectivity tốt nếu Writing và Reading entries trộn trong cùng collection.
- phù hợp broad metadata query.
- mức maintenance overhead thấp–trung bình.

Read-only explain hiện tại:

```text
winningPlan: PROJECTION_SIMPLE
totalDocsExamined: 119
totalKeysExamined: 0
nReturned: 8
executionMillis: 0
```

Sau backfill, index này vẫn hữu ích nếu broad query tiếp tục sort by approval.

### Candidate keyword index

```text
{ kind: 1, language: 1, keywordTokens: 1, approvedAt: -1 }
```

Đánh giá:

- `kind/language` equality trước multikey field.
- `keywordTokens` là multikey array index.
- `$in` can use the multikey key and may avoid full collection scan.
- `approvedAt` là secondary sort inside each token match.
- có thể support compound filter and limited sort.
- storage and maintenance overhead cao hơn broad index.
- vẫn phải chạy database-side relevance intersection/sort.

This index is not equivalent to a phrase index.

### Previously proposed index

```text
{ kind: 1, language: 1, approvedAt: -1, keywordTokens: 1 }
```

Order này kém phù hợp cho `$in` keyword query hơn candidate index vì:

- range/sort field `approvedAt` đứng trước multikey field
- Mongo cannot efficiently select arbitrary token values from that ordering
- candidate index places equality values and `$in` matching field earlier
- keyword index should separate equality and multikey predicates from sort.

### Multikey behavior

`keywordTokens` array:

- tạo multikey compound index
- mỗi array element uses separate index key
- `$in` can match any normalized token
- index keys potentially increase storage for rules with long keyword arrays
- keyword token cap bounds this growth

### Reading Dictionary compatibility

Existing reading vocabulary entries:

- không share `keywordTokens`
- có `kind=reading_vocabulary`
- broad/writing compound prefix includes `kind`, nên Writing index không thay Reading Dictionary query behavior
- không modify Atlas vector index
- không drop existing reading indexes

### Ranking sorting cost

Keyword candidate pipeline:

1. `$match`
2. `$set` intersection count
3. `$sort` relevance/approvedAt
4. `$limit`

Sort is database-side memory-bounded by 20 candidate limit but candidate set before limit can be larger than 20; Mongo sorting needs bounded candidate pipeline resources.

Application-side weighted ranking is currently applied after the database pipeline. This can reshape candidate order but cannot restore candidates excluded by `$limit`.

### Minimum necessary indexes

Recommended after data/backfill:

1. Broad metadata index:
   ```text
   { kind: 1, language: 1, approvedAt: -1, _id: 1 }
   ```

2. Keyword index:
   ```text
   { kind: 1, language: 1, keywordTokens: 1, approvedAt: -1 }
   ```

Minimum first-stage operational recommendation:

- create broad index only if broad EXPLAIN proves IXSCAN improvement
- create keyword index after keyword backfill and if keyword explain proves IXSCAN and bounded docs examined

Given current 8-rule dataset, adding an index is not justified solely by current small collection size. Index approval should wait for real data growth or measured latency.

---

## Task 3 — Ranking Consistency

### Database-side ranking

Database pipeline ranks candidates by:

```text
keyword intersection count descending
approvedAt descending
_id ascending
```

It does not rank phrases.

### Application-side ranking

Application ranking currently:

1. normalized exact token score
2. normalized exact 2–3 word phrase score
3. CEFR tie-break
4. version
5. `_id`

Token weight 2, phrase weight 6, common function words 0.25.

### Exclusion limitation

Database pipeline can exclude a highly relevant phrase match if:

- phrase candidate has fewer exact token intersections
- more than 20 candidates share the same token intersection count
- database sort recency wins a tie
- candidate is outside 20-key limit

A candidate with a strong exact phrase but no extra token intersections can be dropped behind a common-token-heavy candidate. Common-token intersection count also overweights noise even though application ranking lowers common function words.

This is a real ranking inconsistency:

```text
database ranking != application weighted ranking
```

### Required KF-04 solution

Proposed solution:

1. Retrieve bounded keyword token pool and bounded phrase pool separately.
2. Merge with broad metadata fallback.
3. Deduplicate `entryId/version`.
4. Apply a single application ranking function across the merged pool.
5. Relevance scores must use:
   - exact phrase matches
   - exact token matches
   - title/example weighting
   - CEFR secondary only
6. Candidate pools must each stay bounded.
7. Final `$limit` must be after merged relevance ranking, not before.

If Mongo-side sorting remains, it should only determine candidate retrieval order and must not be described as final relevance.

No unrelated architecture change is required.

---

## Task 4 — Operational Acceptance Plan

### 1. Dry-run backfill

```bash
node --conditions=react-server \
  --env-file-if-exists=.env \
  --env-file-if-exists=.env.local \
  --import tsx \
  scripts/backfill-writing-keywords.ts \
  --batch=100
```

Expected:

- no writes
- processed count printed
- unchanged/updated/conflicted/failed counters printed

### 2. Approved backfill execution

Chỉ chạy sau explicit approval:

```bash
node --conditions=react-server \
  --env-file-if-exists=.env \
  --env-file-if-exists=.env.local \
  --import tsx \
  scripts/backfill-writing-keywords.ts \
  --apply \
  --batch=100
```

### 3. Post-backfill coverage audit

Read-only:

```bash
node --env-file-if-exists=.env --env-file-if-exists=.env.local --input-type=module -e '
import mongoose from "mongoose";
await mongoose.connect(process.env.MONGODB_URI,{bufferCommands:false});
const c=mongoose.connection.db.collection("knowledge_entries");
const base={kind:"writing_rule",approvedAt:{$type:"date"}};
console.log(JSON.stringify({
  approved:await c.countDocuments(base),
  en:await c.countDocuments({...base,language:"en"}),
  fr:await c.countDocuments({...base,language:"fr"}),
  tokenReady:await c.countDocuments({...base,keywordTokens:{$exists:true,$type:"array",$gt:[]}}),
  phraseReady:await c.countDocuments({...base,keywordPhrases:{$exists:true,$type:"array",$gt:[]}})
}));
await mongoose.disconnect();'
```

Acceptance expectation:

- approved English rules have keyword metadata
- no content/version/embedding changes
- missing metadata count should be zero after successful backfill

### 4. Idempotency verification

Chạy lại cùng dry-run hoặc apply:

```bash
node --conditions=react-server \
  --env-file-if-exists=.env \
  --env-file-if-exists=.env.local \
  --import tsx \
  scripts/backfill-writing-keywords.ts \
  --apply \
  --batch=100
```

Expected second run:

- updated: 0
- unchanged: approved rule count
- conflicted: 0
- failed: 0

Until resume/checkpoint conflict handling is hardened, don't use `--resume` for conflict acceptance; rerun from the start.

### 5. Approved index creation

Chỉ sau explicit approval:

Broad index:

```javascript
db.knowledge_entries.createIndex(
  { kind: 1, language: 1, approvedAt: -1, _id: 1 },
  { name: "writing_kind_language_approved" },
);
```

Keyword index:

```javascript
db.knowledge_entries.createIndex(
  { kind: 1, language: 1, keywordTokens: 1, approvedAt: -1 },
  { name: "writing_kind_language_keyword" },
);
```

Do not create an index outside explicit approval.

### 6. Execution-plan verification

Read-only explain:

```javascript
db.knowledge_entries
  .aggregate([
    { $match: { kind: "writing_rule", language: "en", approvedAt: { $type: "date" } } },
    { $sort: { approvedAt: -1, _id: 1 } },
    { $limit: 20 },
  ])
  .explain("executionStats");
```

Keyword:

```javascript
db.knowledge_entries
  .aggregate([
    { $match: {
      kind: "writing_rule",
      language: "en",
      approvedAt: { $type: "date" },
      keywordTokens: { $in: ["subject", "verb", "agreement"] },
    } },
    { $sort: { approvedAt: -1, _id: 1 } },
    { $limit: 20 },
  ])
  .explain("executionStats");
```

Acceptance:

- IXSCAN preferred
- no full collection scan
- keys/doc examined bounded
- nReturned plausible
- execution time recorded

### 7. Keyword feature gate activation

Chỉ sau database readiness:

```bash
WRITING_PRE_KEYWORD_ENABLED=true
```

The gate must remain off if:

- backfill missing records
- index not approved
- explain plan shows COLLSCAN
- docs examined is disproportionate
- no live retrieval benchmark

### 8. Live retrieval testing

Do not call `assessWriting` integration yet.

Invoke only `retrieveWritingKnowledgeContext` from a controlled server/test harness with:

- English document
- French document
- A1–C2 levels
- empty KB equivalent/mock
- database timeout
- relevant older rule
- common-token document
- exact phrase match
- apostrophe/accent case

Verify:

- no extra LLM calls
- no embedding calls
- no student embedding persistence
- strict language isolation
- final payload ≤ 8.000 chars
- max 8 rules
- max 2 examples/rule
- existing issue-based API unchanged

---

## Hard Acceptance Conditions

KF-02C operational acceptance is **conditionally accepted only for read-only validation**.

Database writes and index creation require explicit approval.

Do not enable keyword production retrieval until:

- backfill resume behavior is fixed or no-resume operation is accepted
- keyword coverage audit passes
- at least broad index decision is based on explain
- keyword index or feature gate blocker is resolved
- ranking consistency limitation is accepted for KF-04
- 105 tests remain passing

## Regression Preservation

No source behavior was changed during operational acceptance.

Validated baseline:

- existing 105 tests pass
- LC-01, LC-02 and LC-03 remain covered
- issue-based retrieval remains unchanged
- no student writing embedding persistence
- no LLM or embedding call introduced

## Remaining Recommended Fix Before Apply

Hardening `--resume` is recommended before apply:

- maintain cursor only for successful or unchanged records
- record conflicts/failures in a retry file
- add `--retry=<file>` support or rerun full batch
- do not advance checkpoint past conflicted/failed records

This is a robustness issue in operational tooling, not an ask to modify production assessment behavior.
