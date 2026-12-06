# KGV-02 — Chẩn đoán Retrieval và Contextual Verification

Ngày: 2026-12-06

## Executive summary

- **CONFIRMED — source:** pre-detection retrieval chạy document-first, trước detection; nó không lọc theo category/errorCode do detector trả về.
- **CONFIRMED — source:** targeted retrieval sau detection nhận category/errorCode của candidate. Metadata search yêu cầu khớp chính xác category + errorCode; vector search lọc category. Vì vậy candidate bị detector gán `spelling` không thể lấy rule `grammar` ở bước targeted retrieval.
- **CONFIRMED — source:** Knowledge rules được chuyển vào detection payload nếu được retrieval và vượt giới hạn payload. Candidate references được chuyển vào verification payload qua reference dictionary.
- **CONFIRMED — source:** reference dictionary chỉ giữ entryId/version/title/ruleVi/examples, không giữ category/errorCode của rule. Candidate category trong payload là category đang được đánh giá, không phải metadata category của từng reference.
- **CONFIRMED — source:** pre-detection `knowledgeRules` chỉ được thêm vào verification payload khi recovery mode bật.
- **CONFIRMED — source:** verifier có thể revise category, errorCode, replacement và explanation trong cùng lần verification. Tuy nhiên revised path hiện xóa references cũ và không gắn lại references sau revision.
- **MOCKED — tests:** 6 câu được chạy qua retrieval với metadata, keyword và vector Mongo mocks; embedding `fetch` được mock và không truy cập mạng. Tests xác nhận có candidates từ cả ba channels và chẩn đoán quyết định được phát ra.
- **NOT VERIFIED — live:** không có runtime Mongo/Atlas/embedding result nào được tạo trong phiên này. Không kết luận live retrieval thành công hoặc rules cụ thể đã tới Gemini.
- **NOT VERIFIED — export:** thông tin 20 rules (19 grammar, 1 spelling; approved/ready/profile/version) là do developer cung cấp; audit không đọc lại Mongo.

## Call graph thực tế

```text
POST /api/skills/writing/[id]/submissions
  -> assessWriting()
     -> runDetectionStage()
        -> retrieveWritingKnowledgeContext() [WRITING_KNOWLEDGE_FIRST_ENABLED]
           -> approved-language metadata
           -> keyword search [WRITING_PRE_KEYWORD_ENABLED]
           -> vector search [WRITING_PRE_VECTOR_ENABLED]
           -> lexical/semantic relevance + RRF + payload selection
        -> detection LLM payload: optional knowledgeRules
     -> runCandidateLifecycle()
        -> normalize/validate/consolidate detected candidates
        -> retrieveWritingReferences(category/errorCode từ candidate)
           -> metadata search
           -> vector search
     -> runVerificationStage()
        -> build reference dictionary và candidateReferenceIds
        -> optional pre-detection knowledgeRules nếu recoveryEnabled
        -> cross-model verification
     -> recovery + final consistency + persistence
```

Nguồn: [assessment route](../app/api/skills/writing/%5Bid%5D/submissions/route.ts#L23), [assess.ts](../lib/writing/assess.ts#L95), [detection-stage.ts](../lib/writing/pipeline/detection-stage.ts#L25), [rule-search.ts](../lib/writing/rule-search.ts#L1934), [candidate-lifecycle.ts](../lib/writing/pipeline/candidate-lifecycle.ts#L66), [verification-stage.ts](../lib/writing/pipeline/verification-stage.ts#L35).

## Rule fixture đã nêu

| Rule | Category/code | Context từ developer export | Audit status |
|---|---|---|---|
| A — `writing:en:auto-7c92c2e756cfe9c507b6b7f14c45663a5d461392e5bcc76e0b53db1b00898749` | grammar / `GRAM_VERB_FORM` | like/love/hate/prefer + V-ing hoặc to-infinitive; example eatted → eating | ID và mô tả do developer cung cấp; chưa đọc lại database |
| B — `writing:en:auto-2591e21237f1dd0c417f66eca544e45a98601a415264a01e04d1dd6f9505ab5c` | grammar / `GRAM_VERB_FORM` | perfect tense cần past participle; example eatted → eaten | ID và mô tả do developer cung cấp; chưa đọc lại database |
| C — `writing:en:auto-cda46b3f796a2f5eea0f4e9a1d0df9415c066cb58e0d7cf734eeced9d99ca745` | grammar / `GRAM_TENSE` | irregular past tense | ID và mô tả do developer cung cấp; chưa đọc lại database |

Hai rule A và B cùng dùng chuỗi sai `eatted`, nhưng có ngữ cảnh cú pháp khác nhau và các correction khác nhau. Khớp token/example không đủ để chọn correction; verifier/detector phải xét câu gốc. Source retrieval có lexical/phrase evidence và vector score, nhưng không có rule-based grammar parser để tự xác định applicability.

## KGV02-02 — Mocked retrieval matrix

Test mới trong [writing-rule-search.test.ts](../tests/writing-rule-search.test.ts) dùng bốn fixture: A, B, C và một rule spelling `homewrok`. Với mỗi câu, nó gọi **thật hàm retrieval** nhưng thay database/embedding bằng mocks:

- broad metadata fixture trả bốn rules trong từng scenario;
- keyword fixture được chọn theo scenario;
- vector fixture trả bốn rules với score cố định `0.60`;
- mọi embedding `fetch` được mock; không có request ra ngoài;
- `0.60` là test input, không phải similarity thực tế của Atlas.

| Input | Keyword mock candidates | Metadata/vector mock candidates | Ngữ cảnh cần phân biệt | Live retrieval |
|---|---|---|---|---|
| `I like eatted apples.` | A, B | A, B, C, spelling | A là rule context thích hợp; B là đối chứng cùng token | NOT VERIFIED |
| `I have eatted apples.` | A, B | A, B, C, spelling | B là rule context thích hợp; A là đối chứng cùng token | NOT VERIFIED |
| `Yesterday, she forgetted her homework.` | C | A, B, C, spelling | C là rule context dự kiến; cần rule example/keyword và vector runtime để xác nhận retrieval | NOT VERIFIED |
| `I like eating apples.` | A | A, B, C, spelling | Câu đúng; rule retrieval không phải bằng chứng cần tạo correction | NOT VERIFIED |
| `I have eaten apples.` | B | A, B, C, spelling | Câu đúng; rule retrieval không phải bằng chứng cần tạo correction | NOT VERIFIED |
| Câu ghép có `eatted`, `forgetted`, `homewrok` | A, B, C, spelling | A, B, C, spelling | Candidate context A/B/C và typo spelling có thể cùng liên quan | NOT VERIFIED |

**Giới hạn của test:** test xác nhận metadata/keyword/vector channels chạy, output rules giới hạn về English, và log chứa rule IDs/rank/source/inclusion hoặc exclusion reason. Keyword result là fixture định sẵn; vector score được bơm vào. Test không xác nhận Mongo keyword index, Atlas vector index hay actual vector ranking; cũng không coi rule được retrieve là grammatical verdict.

Pre-retrieval trong source:

1. Broad metadata tìm rules approved theo language, giới hạn candidate budget.
2. Keyword search theo `keywordTokens`/`keywordPhrases` nếu flag bật.
3. Vector queries có budget/deadline và lọc embedding ready/profile/version.
4. Candidate merge/dedupe theo entryId/version; relevance và RRF xếp hạng; rule bị loại theo relevance, payload budget, duplicate concept hoặc max-rule limit.
5. Tối đa 8 rules và 8.000 compact payload characters được đưa qua detection stage.

Nguồn: [rule-search.ts](../lib/writing/rule-search.ts#L1989), [pre-retrieval setup](../lib/writing/rule-search.ts#L1934), [fusion/ranking](../lib/writing/rule-search.ts#L2140), [payload cap](../lib/writing/rule-search.ts#L2240), [detection payload](../lib/writing/pipeline/detection-stage.ts#L25).

## KGV02-03 — Contextual applicability và exact examples

- **CONFIRMED — source:** retrieval ranking dùng token/phrase evidence, rule content, concept, vector score và focus relevance; không có production branch “exact incorrect string ⇒ chọn correction tương ứng”.
- **CONFIRMED — source:** detection và verification instructions yêu cầu xét toàn câu/ngữ cảnh, không sao chép correction từ example khi context/meaning khác, và không coi KB rule là bằng chứng tự thân.
- **CONFIRMED — source:** verification có thể `revised` với category/errorCode/replacement mới, nhưng phải qua grounded evidence, correction scope và analysis checks.
- **NOT VERIFIED — live:** chưa biết Rules A/B/C được trả về cho từng câu, thứ tự/RRF score, hoặc Gemini chọn rule nào.
- **NOT VERIFIED — quality:** chỉ có metadata tóm tắt Rule C, chưa có full `title`, `ruleVi`, examples và keywordTokens trong export được cung cấp ở prompt.

Hướng diễn giải mong đợi, không phải kết quả runtime:

- `like + eatted`: rule A candidate; B có cùng erroneous token nhưng context `have` không khớp.
- `have + eatted`: rule B candidate; A không phù hợp complement context.
- `Yesterday + forgetted`: rule C candidate; cần xác nhận example và contextual evidence thực tế.
- `like eating` và `have eaten`: rule có thể được retrieve vì overlap, nhưng retrieval không được buộc model phát hiện lỗi.

## KGV02-04 — Category locking

Targeted metadata query:

- nếu `errorCode` không normalize thành code hợp lệ cho category, metadata retrieval bỏ qua;
- nếu hợp lệ, `$match` dùng `kind + language + category + errorCode + approvedAt`.

Targeted vector query dùng `kind + language + category + embeddingStatus + embedding key/model`; query không giới hạn `errorCode`, nhưng vẫn giới hạn category.

Do đó:

- **CONFIRMED — source:** spelling + `SPELL_TYPO` hoặc `SPELL_OTHER` không thể trả rules A/B/C từ metadata; vector grammar cũng bị loại bởi `category: spelling`.
- **MOCKED:** test xác nhận pipeline `$match` của metadata và `$vectorSearch.filter` giữ `category: spelling` cho cả hai spelling codes.
- **CONFIRMED — source:** pre-detection chạy trước phân loại, nên có thể đưa rules grammar vào detection payload dù category ban đầu về sau là spelling.
- **NOT VERIFIED — live:** không biết rule A/B/C có được pre-detection chọn và đưa vào payload của request cụ thể hay không.

Nguồn: [metadata category/errorCode filter](../lib/writing/rule-search.ts#L658), [vector filter](../lib/writing/rule-search.ts#L757), [pre-detection stage](../lib/writing/pipeline/detection-stage.ts#L25).

## KGV02-05 — Verification payload và đủ thông tin KB

### Detection

`detectionData.knowledgeRules` chứa `entryId`, `version`, `language`, `level`, `category`, optional `errorCode`, `title`, `ruleVi` và tối đa 2 examples. Chỉ rules thực sự được pre-retrieval trả về, giữ đúng language và lọt payload limit mới được gửi.

### Verification

- Candidate-targeted refs được đưa vào reference dictionary. Compact mode giữ referenceIds và identity references; non-compact mode cũng thay full reference objects bằng IDs.
- Reference dictionary giữ `entryId`, `version`, `title`, `ruleVi`, tối đa 1 example; **không giữ rule category/errorCode**.
- Candidate giữ category/errorCode ban đầu của detector.
- Pre-detection compact `knowledgeRules` chỉ được thêm trực tiếp vào `actualProviderData` khi `recoveryEnabled=true`. Khi recovery false, verifier vẫn nhận candidate refs qua dictionary nhưng dictionary thiếu category/errorCode.
- Vì vậy nếu detection category sai, verification không luôn nhận trực tiếp metadata category của rule; đây là hạn chế context payload, không phải bằng chứng verifier đã chọn sai.

Nguồn: [reference dictionary type/build](../lib/writing/contracts/reference-dictionary.ts#L1), [compact/non-compact payload](../lib/writing/pipeline/verification-stage.ts#L58), [recovery-only knowledge injection](../lib/writing/pipeline/verification-stage.ts#L95).

## KGV02-06 — Diagnostic logging đã thêm

Các log mới chỉ chạy khi `NODE_ENV=development`; không thêm raw student text, prompt hoặc credentials:

- `[Writing Pre-Retrieval] Summary`: rule ID/version/category/errorCode, source channels, vector score, per-channel ranks, overall rank, payload inclusion và reason khi candidate bị loại khỏi context.
- `[Writing Pre-detection Knowledge]`: IDs/rule metadata được retrieval chọn và IDs thực sự compact-included vào detection payload.
- `[Writing Feedback Retrieval]`: request/candidate IDs, initial category/code, returned rule IDs, source, score/rank nếu reference có; category fallback phản ánh category filter. Targeted `searchVector()` hiện không giữ similarity sau khi map kết quả, nên score ở log này có thể là `null`.
- `[Writing Verification Payload]`: candidate references, dictionary reference IDs và direct pre-detection rule IDs nếu có.
- Các log WIA-01 sẵn có tiếp tục ghi verdict, revision, reference decision codes, verification failure code và final status.

Một số loại excluded candidates không thể biết từ kết quả truy vấn hiện tại: rule bị Atlas loại trước khi trả top-k, rule bị query filter loại, hoặc rule không nằm trong broad/keyword candidate set. Không thêm cross-category query chỉ để ghi log.

Nguồn: [pre-retrieval diagnostics](../lib/writing/rule-search.ts#L2285), [detection diagnostics](../lib/writing/pipeline/detection-stage.ts#L25), [candidate retrieval diagnostics](../lib/writing/pipeline/candidate-lifecycle.ts#L66), [verification payload diagnostics](../lib/writing/pipeline/verification-stage.ts#L95), [existing verification outcomes](../lib/writing/assess.ts#L240).

## KGV02-07 — `unverified` và reference lifecycle

`unverified` có thể được tạo khi verifier không có verdict hợp lệ, evidence không grounded, revision không hợp lệ, confirmation thiếu analysis, provider call lỗi/malformed/truncated, hoặc recovery candidate không qua independent verification. `unverified` tự nó không chứng minh retrieval hoặc KB thất bại.

Với revision:

- verifier có thể revise category/errorCode/replacement trong cùng call;
- revision được grounded + scope/analysis hợp lệ có thể verified;
- `revalidateRevision()` bỏ references cũ; revised branch hiện không gắn lại candidate references;
- do đó correction có thể verified nhưng final feedback không có reference, dù verifier từng nhận candidate refs.

Nguồn: [revision validation/application](../lib/writing/verify-feedback.ts#L830), [revision clears references](../lib/writing/verify-feedback.ts#L588), [unavailable path](../lib/writing/assess.ts#L285), [recovery status](../lib/writing/pipeline/recovery-stage.ts#L140).

## Chất lượng knowledge và các giả thuyết

| Chủ đề | Kết quả |
|---|---|
| Missing errorCode ở Rules A/B/C | Không thiếu theo mô tả developer: A/B `GRAM_VERB_FORM`, C `GRAM_TENSE`. Chưa independently inspect full export. |
| Overgeneralized rules | Không thể kết luận chỉ từ metadata summary. Rule A/B mô tả hai context khác nhau; overlap trên `eatted` là lexical ambiguity, không tự nó chứng minh rule sai. |
| Context-dependent examples | **CONFIRMED từ prompt:** A/B là context-dependent; exact erroneous token giống nhau nhưng correction khác. |
| Multiple valid corrections | **CONFIRMED từ prompt:** rule A nêu V-ing hoặc to-infinitive; detector/verifier phải dựa cấu trúc và nghĩa đầy đủ. |
| Conflicting corrections | A/B cho correction khác nhau trong context khác nhau; chưa chứng minh có conflict nếu phân biệt điều kiện. |
| Quality of C | **NOT VERIFIED:** chưa có full example/rule text. |
| Runtime retrieval success | **NOT VERIFIED:** không có DB hoặc Atlas result. |

## Read-only runtime diagnostics

Không có lệnh nào dưới đây được chạy. Cần developer approval trước khi mở MongoDB hoặc gửi request tới embedding provider.

### A. MongoDB: xác nhận 3 target rules và trạng thái

```javascript
const ids = [
  "writing:en:auto-7c92c2e756cfe9c507b6b7f14c45663a5d461392e5bcc76e0b53db1b00898749",
  "writing:en:auto-2591e21237f1dd0c417f66eca544e45a98601a415264a01e04d1dd6f9505ab5c",
  "writing:en:auto-cda46b3f796a2f5eea0f4e9a1d0df9415c066cb58e0d7cf734eeced9d99ca745"
];

db.getCollection("knowledge_entries").find(
  { _id: { $in: ids }, kind: "writing_rule" },
  {
    _id: 1, language: 1, level: 1, category: 1, errorCode: 1,
    version: 1, approvedAt: 1, embeddingStatus: 1,
    "embedding.model": 1, "embedding.key": 1, "embedding.version": 1,
    "data.title": 1, "data.ruleVi": 1, "data.examples": 1,
    "keywordTokens": 1, "keywordPhrases": 1,
    "embedding.vector": 0
  }
).toArray()
```

### B. MongoDB: category lock và keyword candidates

```javascript
db.getCollection("knowledge_entries").find(
  {
    kind: "writing_rule",
    language: "en",
    approvedAt: { $type: "date" },
    category: "grammar",
    errorCode: { $in: ["GRAM_VERB_FORM", "GRAM_TENSE"] },
    $or: [
      { "data.examples.incorrect": /eatted|forgetted/i },
      { "data.examples.corrected": /eating|eaten|forgot/i }
    ]
  },
  { _id: 1, category: 1, errorCode: 1, version: 1, "data.title": 1, "data.examples": 1 }
).limit(20).toArray()

db.getCollection("knowledge_entries").find(
  {
    kind: "writing_rule",
    language: "en",
    approvedAt: { $type: "date" },
    category: "spelling",
    errorCode: { $in: ["SPELL_TYPO", "SPELL_OTHER"] },
    keywordTokens: { $in: ["eatted", "forgetted", "homewrok", "homework"] }
  },
  { _id: 1, category: 1, errorCode: 1, keywordTokens: 1, "data.examples": 1 }
).limit(20).toArray()
```

Hai query minh họa metadata constraints; không thay thế production keyword tokenizer hoặc vector search.

### C. Atlas Vector Search index metadata

```javascript
db.getCollection("knowledge_entries").aggregate([
  { $listSearchIndexes: { name: "writing_rules_vector" } }
]).toArray()
```

Kiểm tra index name, path `embedding.vector`, dimensions và filter fields theo cấu hình. Đây chỉ là đọc cấu hình index, không tạo/chỉnh sửa index.

### D. Targeted embedding + vector retrieval qua admin endpoint

Endpoint POST `/api/admin/knowledge/writing-rules` chạy metadata/vector retrieval, không ghi database; vector branch có thể gửi embedding request ra provider. Chỉ dùng sau khi developer duyệt request/provider/rate/cost:

```bash
curl --fail-with-body \
  --cookie "<admin-session-cookie>" \
  -H "Content-Type: application/json" \
  --data '{"language":"en","level":"A1","category":"grammar","sentence":"I like eatted apples.","quote":"eatted"}' \
  http://localhost:3002/api/admin/knowledge/writing-rules
```

Lặp lại có chủ đích cho câu `I have eatted apples.` và `Yesterday, she forgetted her homework.` với category `grammar`; dùng category `spelling` cho kiểm tra lock. Mỗi request có thể tạo embedding request; không tự động loop toàn bộ bài. Thu log `[Writing RAG] Summary` và `[Writing Feedback Retrieval]` trong môi trường development. Endpoint retrieval dùng category truyền vào, nên request spelling là chẩn đoán category lock chứ không phải cross-category search.

## Khuyến nghị nhỏ nhất

1. Chạy B/C để xác nhận dữ liệu target, keyword state và index metadata.
2. Sau khi được duyệt, chạy tối đa một request admin retrieval cho mỗi context cần kiểm chứng; ghi IDs, score, rank và category filter.
3. Chạy student assessment repro riêng chỉ trong môi trường được duyệt, vì submission route có AI calls và persist attempt.
4. Nếu evidence xác nhận category lock làm mất rule, tái sử dụng rule pre-detection đã có hoặc thực hiện một bounded retrieval sau khi verifier revises category; không thêm LLM call hoặc query cross-category không giới hạn.
5. Nếu retrieval có rule nhưng verification thiếu category/errorCode, xem xét payload enrichment có kiểm soát ở lần sửa behavioral tiếp theo. Chưa thực hiện thay đổi payload/prompt trong diagnostic task này.

## Validation và giới hạn

- `npm run typecheck`: PASS.
- `npm run test:writing`: PASS, 193 tests / 193 passed. Hai KGV-02 tests mới cover sáu input bằng Mongo/embedding mocks và targeted spelling category filter.
- `git diff --check`: **chưa chạy**; terminal validation call bị từ chối, không thử lại.
- Không gọi live AI, embedding provider hoặc MongoDB.
- Không ghi database, sửa ENV, regenerate embedding, thay vector index, đổi prompt hoặc correction behavior.
- Không commit/push.
