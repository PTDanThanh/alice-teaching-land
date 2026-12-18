# Kiểm toán Knowledge Base và Trạng thái Xác minh Writing

Ngày: 2026-12-06
Phạm vi: AI Writing Assessment, luồng nạp tài liệu, retrieval, payload, verification, references và trạng thái `unverified`.

## 1. Tóm tắt điều hành

- **NGHI NGỜ MẠNH/CONFIRMED ở tầng mã:** các quy tắc post-detection được truy xuất có khóa theo `category` và, nếu có, `errorCode` do detector/candidate ban đầu cung cấp. Metadata chỉ khớp chính xác `category + errorCode`; vector cũng lọc `category` nhưng không lọc `errorCode` ([rule-search.ts:658-704](../lib/writing/rule-search.ts#L658-L704), [rule-search.ts:757-852](../lib/writing/rule-search.ts#L757-L852)).
- **CONFIRMED:** pre-detection retrieval là document-first và không bị khóa bởi category/errorCode của detector ([rule-search.ts:1932-1948](../lib/writing/rule-search.ts#L1932-L1948), [detection-stage.ts:25-69](../lib/writing/pipeline/detection-stage.ts#L25-L69)).
- **CONFIRMED:** việc khóa category ban đầu có thể làm metadata post-detection chỉ tìm spelling rules; trường hợp này là chain nguy cơ nhưng chưa đủ để kết luận nó xảy ra ở repro case nếu chưa có log runtime.
- **CONFIRMED:** verifier hỗ trợ verdict `revised` và có thể đồng thời sửa category, errorCode, replacement, explanation ([verify-feedback.ts:830-859](../lib/writing/verify-feedback.ts#L830-L859), [verify-feedback.ts:1079-1087](../lib/writing/verify-feedback.ts#L1079-L1087)).
- **CONFIRMED:** revised candidate hiện không triển lại reference sau revision: `revalidateRevision()` đặt `references: []` ([verify-feedback.ts:588-596](../lib/writing/verify-feedback.ts#L588-L596)); nhánh `verdict === "revised"` không gán `attachReferences = true` ([verify-feedback.ts:830-859](../lib/writing/verify-feedback.ts#L830-L859)).
- **CONFIRMED:** provider failure hoặc output không hoàn chỉnh làm candidate giữ `unverified` khi correction scope an toàn, hoặc `unsafe` khi scope không an toàn ([assess.ts:285-355](../lib/writing/assess.ts#L285-L355)).
- **CONFIRMED:** recovery candidates chưa được independently verified luôn có `unverified` ([recovery-stage.ts:140-145](../lib/writing/pipeline/recovery-stage.ts#L140-L145)).
- **NOT VERIFIED:** liệu database đang có rule phù hợp cho `eatted`, `forgetted`, `homewrok` hay không; không có runtime/DB evidence trong phiên audit này.
- **NOT VERIFIED:** liệu rule phù hợp thực sự được retrieve, lọc ranking, hoặc loại khỏi payload ở repro case; cần log development và/hoặc replay bằng browser.
- **NOT VERIFIED:** effective environment value của Next.js process đang chạy; `.env.local` chứa tất cả flag ở true theo đọc file, nhưng file config không chứng minh process đang chạy đã nhận giá trị đó.

## 2. Call graph production thực tế

1. `WritingWorkspace` gọi `POST /api/skills/writing/[id]/submissions`.
2. Route xác thực, tạo/reopen revision, gọi `assessWriting()` ([route.ts:23-139](../app/api/skills/writing/[id]/submissions/route.ts#L23-L139)).
3. `assessWriting()` chạy detection → candidate lifecycle → verification/recovery → final consistency ([assess.ts:95-416](../lib/writing/assess.ts#L95-L416)).
4. Detection stage có thể chạy pre-detection retrieval trước khi gọi Groq/Gemini ([detection-stage.ts:25-107](../lib/writing/pipeline/detection-stage.ts#L25-L107)).
5. Candidate lifecycle chuẩn hóa và hợp nhất candidate, sau đó targeted retrieval từng candidate ([candidate-lifecycle.ts:66-152](../lib/writing/pipeline/candidate-lifecycle.ts#L66-L152), [candidate-lifecycle.ts:161-334](../lib/writing/pipeline/candidate-lifecycle.ts#L161-L334)).
6. Verification stage có thể gọi cross-model, build reference dictionary, apply verdict và revision ([verification-stage.ts:35-155](../lib/writing/pipeline/verification-stage.ts#L35-L155)).
7. Recovery stage chỉ thêm candidate chưa verify nếu tìm thấy bằng secondary detection ([recovery-stage.ts:25-144](../lib/writing/pipeline/recovery-stage.ts#L25-L144)).
8. Final consistency có thể neutralize unsafe, kiểm tra taxonomy, overlap và budget ([final-consistency.ts:60-184](../lib/writing/correction/final-consistency.ts#L60-L184)).
9. Route lưu revision và trả API; Mongoose persistence giữ `references` và `verificationStatus` ([schemas.ts:69-100](../src/models/writing/schemas.ts#L69-L100)).

## 3. KGV01-01 — Document ingestion

### Tìm thấy

- **CONFIRMED:** import DOCX đọc tối đa 384 KB và yêu cầu heading A1/C1 kiểu `A1 — tên`, sau đó parse các section Writing training ([route.ts:18-34](../app/api/admin/skills/writing/import/route.ts#L18-L34), [parse-training.ts:1-79](../lib/writing/parse-training.ts#L1-L79)).
- **CONFIRMED:** mỗi `note` được chuyển thành đề xuất rule bằng LLM; sau đó có independent verifier chấp nhận hoặc quarantine ([ingestion.ts:10-34](../lib/writing/ingestion.ts#L10-L34)).
- **CONFIRMED:** rule được chuẩn hóa thành `id`, language, level, category, errorCode, examples và version; quy tắc được bảo toàn dưới dạng approvedAt ([rule-search.ts:462-610](../lib/writing/rule-search.ts#L462-L610)).
- **CONFIRMED:** worker tạo outcome theo từng note: `skipped`, `quarantined`, `embedding_pending`, `duplicate`, `saved`, đồng thời job có cursor/outcome để theo dõi ([import-jobs.ts:14-51](../lib/writing/import-jobs.ts#L14-L51), [worker.ts:1-12](../scripts/writing-worker.ts#L1-L12)).
- **CONFIRMED:** worker retry embedding cho rule pending ([import-jobs.ts:40-51](../lib/writing/import-jobs.ts#L40-L51)).
- **SUSPECTED:** parser có thể quaratine một số note nếu category không hợp lệ, thiếu corrected, hoặc độ dài >500; đây không chứng minh document upload thất bại ([parse-training.ts:46-79](../lib/writing/parse-training.ts#L46-L79), [ingestion.ts:10-34](../lib/writing/ingestion.ts#L10-L34)).
- **NOT VERIFIED:** document nào đã upload, job nào completed, rule nào approved, số record quarantined/failed, duplicate có hợp lệ hay không.

## 4. KGV01-02 — Embedding và vector index

- **CONFIRMED:** rule approval lưu keywordTokens/keywordPhrases và đặt `embeddingStatus: pending`; embedding immediate hoặc worker tạo sau ([rule-search.ts:554-610](../lib/writing/rule-search.ts#L554-L610)).
- **CONFIRMED:** vector retrieval yêu cầu `embeddingStatus=ready`, model, key, dimension, approvedAt và `embedding.version === rule.version` ([rule-search.ts:787-851](../lib/writing/rule-search.ts#L787-L851), [rule-search.ts:1644-1687](../lib/writing/rule-search.ts#L1644-L1687)).
- **CONFIRMED:** index/path cấu hình là `writing_rules_vector` / `embedding.vector` ([rule-search.ts:805-807](../lib/writing/rule-search.ts#L805-L807), [rule-search.ts:1645-1647](../lib/writing/rule-search.ts#L1645-L1647)).
- **CONFIRMED:** embedding profile dùng model/key/dimension và reject vector không khớp ([embedding.ts:12-41](../lib/writing/embedding.ts#L12-L41)).
- **NOT VERIFIED:** embedding/profile thực tế, index tồn tại hay không, dimensions có khớp cấu hình, và có rule nào đã ready hay không.
- **NOT APPLICABLE:** không phát sinh DB write, embedding regeneration hoặc vector-index modification trong audit.

## 5. KGV01-03 — Knowledge-first retrieval

- **CONFIRMED:** gate pre-detection là `WRITING_KNOWLEDGE_FIRST_ENABLED === "true"` ([detection-stage.ts:27-69](../lib/writing/pipeline/detection-stage.ts#L27-L69)).
- **CONFIRMED:** keyword/vector gate mặc định bị disabled trừ khi flag bằng `"true"` ([rule-search.ts:200-206](../lib/writing/rule-search.ts#L200-L206)).
- **CONFIRMED:** file `.env.local` hiện tại có `WRITING_KNOWLEDGE_FIRST_ENABLED=true`, `WRITING_PRE_KEYWORD_ENABLED=true`, `WRITING_PRE_VECTOR_ENABLED=true`, nhưng effective running process vẫn chưa được xác nhận bằng log `/process`.
- **CONFIRMED:** budget mặc định giới hạn 20 broad candidates, 20 keyword, 8 vector, 8 rules, 8.000 chars, deadline 8 giây và tối đa 4 embedding requests ([rule-search.ts:187-198](../lib/writing/rule-search.ts#L187-L198)).
- **CONFIRMED:** pre-detection ngôn ngữ + CEFR; rule relevance/filtering sử dụng lexical, semantic và RRF, sau đó dedupe theo entryId/version ([rule-search.ts:2140-2244](../lib/writing/rule-search.ts#L2140-L2244)).
- **CONFIRMED:** pre-detection rules compact được limit 8 rule, tối đa 2 ví dụ/rule và 8.000 chars ([detection-stage.ts:38-49](../lib/writing/pipeline/detection-stage.ts#L38-L49)).
- **NOT VERIFIED:** rule nào được retrieve cho câu repro. Nếu chạy trong development, log `[Writing Pre-Retrieval] Summary` cung cấp candidate counts/channel/returned counts/skip reason.

## 6. KGV01-04 — Category locking và targeted retrieval

- **CONFIRMED:** candidate lifecycle gọi `retrieveWritingReferences()` với `category`, `errorCode`, quote, sentence, replacement và explanation ([candidate-lifecycle.ts:114-130](../lib/writing/pipeline/candidate-lifecycle.ts#L114-L130)).
- **CONFIRMED:** metadata post-detection bỏ qua category nếu `errorCode` không hợp lệ; với errorCode hợp lệ, tìm đúng `language + category + errorCode` ([rule-search.ts:658-704](../lib/writing/rule-search.ts#L658-L704)).
- **CONFIRMED:** vector post-detection luôn lọc `language + category`, model/key/status; không có cross-category vector fallback ([rule-search.ts:757-852](../lib/writing/rule-search.ts#L757-L852)).
- **CONFIRMED:** chain “Groq spelling → spelling-only metadata/vector” có thể xảy ra trong source.
- **NOT VERIFIED:** repro candidate thực tế được Groq classify spelling hay grammar, và chain này đã xảy ra hay chưa.
- **CONFIRMED:** pre-detection retrieval chạy trước detector và không nhận candidate category; do đó nó không phụ thuộc category lock của Groq ([detection-stage.ts:25-69](../lib/writing/pipeline/detection-stage.ts#L25-L69)).
- **BOUND nhỏ nhưng chưa implement:** sau một verdict `revised`, chỉ tái truy xuất candidate bằng category/errorCode mới, có giới hạn budget và không gọi LLM mới.

## 7. KGV01-05 — Knowledge context injection

### Detection payload

- **CONFIRMED:** compact rules được đưa vào `detectionData.knowledgeRules` nếu pre-detection tìm thấy rule ([detection-stage.ts:38-69](../lib/writing/pipeline/detection-stage.ts#L38-L69)).
- **CONFIRMED:** mỗi rule compact giữ entryId, version, language, level, category, errorCode, title, ruleVi và tối đa 2 examples ([detection-stage.ts:39-48](../lib/writing/pipeline/detection-stage.ts#L39-L48)).

### Verification payload

- **CONFIRMED:** candidate references được đưa vào reference dictionary và candidate `referenceIds` ([verification-stage.ts:44-94](../lib/writing/pipeline/verification-stage.ts#L44-L94)).
- **CONFIRMED:** compact mode vẫn giữ text, sentenceRanges, referenceDictionary và candidate referenceIds; bỏ sentence/originalSentence/correctedSentence và chỉ giữ reference entryId/version ([verification-stage.ts:68-94](../lib/writing/pipeline/verification-stage.ts#L68-L94)).
- **CONFIRMED:** pre-detection `knowledgeRules` chỉ được thêm vào `actualProviderData` khi `recoveryEnabled=true`; nếu recovery disabled, verifier không nhận pre-detection knowledgeRules trực tiếp ([verification-stage.ts:96-109](../lib/writing/pipeline/verification-stage.ts#L96-L109)).
- **CONFIRMED:** candidate targeted references vẫn có thể đến verifier qua candidate references/referenceDictionary, bất kể recovery flag.
- **NOT VERIFIED:** trong repro payload, rule nào đạt compact 8-rule limit và rule nào xuất hiện trong targeted references.

## 8. KGV01-06 — Knowledge-based verification

- **CONFIRMED:** verifier nhận instruction phân biệt grammar/spelling, kiểm tra context, scope, classification và được yêu cầu dùng ruleKnowledge/reference khi thích hợp ([verify-feedback.ts:1040-1113](../lib/writing/verify-feedback.ts#L1040-L1113)).
- **CONFIRMED:** verifier có thể `revised` category và errorCode; replacement giữ identity/corrected anchor nếu revision hợp lệ ([verify-feedback.ts:830-859](../lib/writing/verify-feedback.ts#L830-L859)).
- **CONFIRMED:** verification không được xác nhận chỉ vì thiếu KB: instruction nói không bác bỏ correction chỉ vì KB không có rule ([verify-feedback.ts:1105-1107](../lib/writing/verify-feedback.ts#L1105-L1107)).
- **CONFIRMED:** reference chỉ gắn nếu verifier đánh dấu `relevant` và candidate/status hợp lệ ([verify-feedback.ts:738-738](../lib/writing/verify-feedback.ts#L738-L738), [verify-feedback.ts:970-975](../lib/writing/verify-feedback.ts#L970-L975)).
- **NOT VERIFIED:** Gemini thực tế có nhận đủ applicable rule hay không; không có live verification record trong audit.

## 9. KGV01-07 — Reference applicability lifecycle

- **CONFIRMED:** candidate lifecycle targeted retrieval tạo candidate references ([candidate-lifecycle.ts:114-146](../lib/writing/pipeline/candidate-lifecycle.ts#L114-L146)).
- **CONFIRMED:** reference dictionary dedupe entryId/version và tạo `r1`, `r2`, ... ([reference-dictionary.ts:25-70](../lib/writing/contracts/reference-dictionary.ts#L25-L70)).
- **CONFIRMED:** verifier được yêu cầu trả `referenceId` trong supplied dictionary, không tự invent entryId ([reference-dictionary.ts:71-112](../lib/writing/contracts/reference-dictionary.ts#L71-L112)).
- **CONFIRMED:** reference candidate chỉ giữ provenance nếu verdict `relevant`; referências không relevant bị loại ([verify-feedback.ts:738-738](../lib/writing/verify-feedback.ts#L738-L738), [verify-feedback.ts:970-975](../lib/writing/verify-feedback.ts#L970-L975)).
- **CONFIRMED:** revised feedback clears old references trong `revalidateRevision()` ([verify-feedback.ts:588-596](../lib/writing/verify-feedback.ts#L588-L596)).
- **CONFIRMED:** revised branch không attach candidate verified references sau revision ([verify-feedback.ts:830-859](../lib/writing/verify-feedback.ts#L830-L859)).
- **CONFIRMED:** safe revised candidate có thể xuất hiện `verified` nhưng không có references.
- **NOT VERIFIED:** một reference grammar thực tế có tồn tại và đã bị bỏ do category lock hay vì verifier đánh giá không applicable.

## 10. KGV01-08 — Ma trận các path đặt `unverified`

| Trigger | File/line | Candidate trước | KB involvement | Hành động còn lại |
|---|---|---|---|---|
| Scope an toàn, provider/timeout/rate limit/malformed/truncated | [assess.ts:285-355](../lib/writing/assess.ts#L285-L355) | Candidate đã normalized | Không phụ thuộc KB; vẫn có thể có references ban đầu | Giữ replacement, references |
| Scope không an toàn | [assess.ts:138-154](../lib/writing/assess.ts#L138-L154) | Candidate candidate | Xóa references | Xóa replacement, `unsafe` |
| Verdict uncertain / missing verdict | [verify-feedback.ts:899-918](../lib/writing/verify-feedback.ts#L899-L918) | Original item | Dùng refs nếu attachReferences; không verify | Giữ replacement nếu scope safe |
| Invalid revision | [verify-feedback.ts:862-888](../lib/writing/verify-feedback.ts#L862-L888) | Original item | Existing candidate refs có thể không attach | Giữ replacement nếu scope safe |
| Revision thiếu grounded evidence | [verify-feedback.ts:869-888](../lib/writing/verify-feedback.ts#L869-L888) | Original item | Không phải KB proof | Giữ replacement nếu scope safe |
| Rejected without grounded evidence | [verify-feedback.ts:900-918](../lib/writing/verify-feedback.ts#L900-L918) | Original item | Không reject vì thiếu KB | Giữ replacement nếu scope safe |
| Confirmed nhưng analysis không đủ / bare confirmation | [verify-feedback.ts:929-943](../lib/writing/verify-feedback.ts#L929-L943) | Original item | Candidate refs có thể attach nhưng status unverified | Giữ replacement nếu scope safe |
| Explicit failed analysis hoặc revision integrity fail | [verify-feedback.ts:964-970](../lib/writing/verify-feedback.ts#L964-L970) | Original item | References bị xóa | `unsafe` |
| Recovery candidate không qua independent verification | [recovery-stage.ts:140-145](../lib/writing/pipeline/recovery-stage.ts#L140-L145) | Recovery candidate | Không targeted references | Luôn `unverified`, refs undefined |
| Recovered candidate bị final consistency khuyến? | [final-consistency.ts:85-87](../lib/writing/correction/final-consistency.ts#L85-L87) | Recovered candidate nếu somehow verified | Bị ép `unverified` | Không verified |
| Cross-model independence check thất bại | [verification-stage.ts:135-138](../lib/writing/pipeline/verification-stage.ts#L135-L138) | Candidate ban đầu | Không phụ thuộc KB | Giữ unverified qua catch |

**Kết luận repro:** các branch phù hợp nhất để nghi ngờ là:
1. candidate ban đầu bị classify spelling làm targeted retrieval miss grammar rule;
2. independent verifier không nhận/category không revise được;
3. provider failure hoặc malformed/truncated response làm toàn verifier unavailable;
4. verification uncertain/revision invalid vì evidence hoặc scope;
5. recovery candidate không independent verified.

Không thể xác định branch nào xảy ra từ việc quan sát `unverified` chỉ riêng; cần log candidate + retrieval + verdict.

## 11. KGV01-09 — Observability

- **CONFIRMED:** development logs có requestId, detection provider/model, candidate category/errorCode, retrieved counts, verification verdict/status/reason, final counts ([assess.ts:240-270](../lib/writing/assess.ts#L240-L270), [assess.ts:352-381](../lib/writing/assess.ts#L352-L381), [final-feedback-builder.ts:146-230](../lib/writing/pipeline/final-feedback-builder.ts#L146-L230)).
- **CONFIRMED:** pre-detection log trả rule count, channel counts, budget, payload, skip reasons ([rule-search.ts:2285-2331](../lib/writing/rule-search.ts#L2285-L2331)).
- **CONFIRMED:** content/raw text chỉ log khi debug flag riêng được bật ([candidate-lifecycle.ts:185-260](../lib/writing/pipeline/candidate-lifecycle.ts#L185-L260), [assess.ts:240-270](../lib/writing/assess.ts#L240-L270)).
- **CONFIRMED:** default không log full prompt/raw text.
- **NOT VERIFIED:** process có đang chạy `NODE_ENV=development` và log có được thu thập hay không.

## 12. Đánh giá nhập liệu, lưu trữ và runtime

- **Ingestion:** source pipeline có thể tách document thành generalized rule, approve và enqueue embedding; chưa chứng minh dữ liệu repro đã đến collection.
- **Embedding:** source có guard đầy đủ; chưa chứng minh trạng thái ready/index/runtime.
- **Retrieval:** pre-detection và targeted retrieval đều có implementation; targeted retrieval confirmed category locks.
- **Payload:** detection payload confirms pre-detection compact rules. Verification receives targeted refs/referenceDictionary; direct pre-detection knowledgeRules only in recovery mode.
- **Verification:** supports category revision and replacement revision; source has strict grounded evidence/revision validation.
- **Reference:** revised feedback currently clears old refs and no reattachment path was found.
- **Unverified:** provider failure và verification uncertainty are both supported source paths, but current observation cannot identify which one occurred.

## 13. Nguyên nhân root đã xác nhận

1. **CONFIRMED/BOUND:** post-detection retrieval lock by initial category/errorCode.
2. **CONFIRMED:** revised category can be accepted only if grounded evidence, correction scope và all analysis checks pass.
3. **CONFIRMED:** revised feedback may lose all references because revision clears references and revised branch does not reattach.
4. **CONFIRMED:** unverified is not synonymous with lack of KB; it can be provider/verifier uncertainty, missing evidence, unsafe scope hoặc recovery.

## 14. Giả thuyết đã loại

- **NOT CONFIRMED:** tồn tại document không chứng minh rule searchable. Loại bỏ kết luận này cần xác minh import/job/embedding/index.
- **DISPROVEN ở mức code:** Mongo/API không preserve status? Mongoose schema and serializers retain fields. Không tìm thấy confirmed evidence của lost status/references due serialization.
- **DISPROVEN ở mức code:** verifier không thể revise category. Unit test và source prove revised category/replacement được hỗ trợ.
- **DISPROVEN ở mức code:** missing KB forces `rejected`. Instruction and verification application explicitly do not reject merely due missing KB.

## 15. Thiếu bằng chứng runtime

Để kết luận repro, cần:

1. Mở student submission trong development.
2. Nhận `requestId`.
3. Thu thập:
   - pre-detection candidate/returned counts và vector skipReason;
   - detector category/errorCode cho `eatted`, `forgetted`, `homewrok`;
   - target retrieval metadata/vector count;
   - verification verdict/status/reason;
   - final category/errorCode/reference count;
4. Chạy read-only database diagnostics cho rule rows.

Không được chỉ nhìn response cuối cùng `unverified`.

## 16. Khuyến nghị ưu tiên

1. **P1 — Thu thập runtime evidence**
   - Chạy repro trên development và lưu log theo requestId.
   - Không bật live AI ngoài môi trường test nếu chưa được duyệt.
   - Không viết DB.

2. **P1 — Xác minh ingestion/embedding read-only**
   - Kiểm tra import job outcome, approvedAt, embeddingStatus, model/key/version/dimension.

3. **P1 — Nếu runtime xác nhận category miss**
   - Giới hạn fallback sau initial category: truy xuất candidate theo một category/errorCode candidate thay thế không mở unlimited cross-category.
   - Tái dùng pre-detection knowledge/context trước; chỉ fallback khi pre-detection không trả applicable rule.

4. **P1 — Nếu revision được xác nhận**
   - Sau `revised`, chạy bounded targeted retrieval bằng revised category/errorCode và merge relevant refs.
   - Không chuyển reference từ category ban đầu sang category revised nếu verifier không đánh relevant.

5. **P2 — Instrumentation tối thiểu**
   - Chỉ thêm log field không student text: initial/final category, rule IDs (optional), counts, verdict/reason.
   - Không log raw prompt/content/API key.

Không thay đổi thresholds/ranking/prompt/schema/vector index trong audit.

## 17. Impact estimate

- Không đổi thêm LLM call nếu chỉ thêm post-verification retrieval trong existing code path.
- Mỗi candidate currently may add 1 metadata and 1 vector targeted request, nhưng retrieval branches run concurrently; actual embedding/vector only for vector branch.
- A bounded revised-category fallback adds 0 LLM call and 1 metadata query + potentially 1 embedding/vector query per revised candidate.
- Pre-detection adds 0 extra LLM call but 2 Mongo branches/4 embedding-planned requests budgeted.
- Cross-model verification remains one batched verification call.
- No confirmed impact to embedding write volume; only reads and existing verification.

## 18. Manual web retest plan

1. Dùng `npm run dev`.
2. Đăng nhập admin, tải/kiểm tra KB.
3. Mở English writing prompt; enter exactly:
   - `I like eatted apples. Yesterday, she forgetted her homewrok.`
4. Bấm kiểm tra bài.
5. Ghi requestId từ log/response.
6. Kiểm tra category eatted/forgetted/homewrok.
7. Kiểm tra:
   - rule count pre-detection;
   - metadata/vector count targeted;
   - verification verdict/revision;
   - final status/reference count.
8. So sánh:
   - eatted expected grammar `GRAM_VERB_FORM`;
   - forgetted expected grammar `GRAM_TENSE` hoặc `GRAM_VERB_FORM` tùy context;
   - homewrok expected spelling `SPELL_TYPO`.
9. Chạy lại đúng một lần sau restart chỉ khi environment flag được ghi rõ.
10. Không chạy live AI nếu account/provider/rate limit không được duyệt.

## 19. Diagnostic steps exact

### Development flags

Không thay `.env`; chỉ đọc effective file:

```bash
node -e 'for(const k of ["WRITING_KNOWLEDGE_FIRST_ENABLED","WRITING_PRE_KEYWORD_ENABLED","WRITING_PRE_VECTOR_ENABLED","AI_WRITING_CROSS_MODEL_ENABLED","WRITING_SECONDARY_DETECTION_ENABLED"])console.log(k+"="+(process.env[k]??"<unset>"))'
```

Sau đó restart Next.js nếu `.env.local` thay đổi.

### Log extraction

Trong development:

```bash
npm run dev
```

Lọc theo requestId/revisionId:

```text
[Writing Pre-Retrieval]
[Writing RAG]
[Writing Retrieval]
[Writing Feedback Detection]
[Writing Feedback Retrieval]
[Writing Verification Payload]
[Writing Verification]
[Writing Feedback Verification]
[Writing Feedback Final]
```

Không xuất contentDebug/raw text nếu không bật debug.

### Read-only MongoDB diagnostic

Developer approval required trước khi mở DB. Ví dụ read-only, không `$out`, không update, không create index:

```javascript
db.getCollection("writing_import_jobs").find(
  {},
  { actor: 1, status: 1, cursor: 1, outcomes: 1, attempts: 1 }
).sort({ createdAt: -1 }).limit(20)

db.getCollection("knowledge_entries").find(
  { kind: "writing_rule", language: "en" },
  {
    _id: 1,
    language: 1,
    level: 1,
    category: 1,
    errorCode: 1,
    version: 1,
    approvedAt: 1,
    approvedBy: 1,
    embeddingStatus: 1,
    "embedding.model": 1,
    "embedding.key": 1,
    "embedding.version": 1,
    "embedding.vector": 0,
    "data.title": 1,
    "data.ruleVi": 1,
    "data.examples": 1
  }
).sort({ approvedAt: -1 }).limit(100)

db.getCollection("knowledge_entries").countDocuments({
  kind: "writing_rule",
  language: "en",
  approvedAt: { $type: "date" },
  embeddingStatus: "ready"
})
```

Lệnh Mongo chỉ dành đọc; không tạo index, không regenerate embedding.

## 20. Validation đã chạy

- `npm run typecheck`: PASS
- `npm run test:writing`: PASS, 191/191
- `.env.local` flag: `WRITING_KNOWLEDGE_FIRST_ENABLED=true`, `WRITING_PRE_KEYWORD_ENABLED=true`, `WRITING_PRE_VECTOR_ENABLED=true`, `AI_WRITING_CROSS_MODEL_ENABLED=true`, `WRITING_SECONDARY_DETECTION_ENABLED=true`
- Không chạy live AI.
- Không sửa MongoDB.
- Không thay ENV.
- Không tạo commit/push.

## 21. Câu trả lời cuối

1. **Imported documents successfully converted into searchable rules?** Source supports conversion/approval/embedding, nhưng không thể xác nhận dữ liệu live đã searchable.
2. **Relevant rules retrieved for reported grammar errors?** NOT VERIFIED; pre-detection và targeted code có khả năng retrieve nhưng category lock plus missing runtime evidence làm kết luận chưa thể.
3. **Relevant rules included in actual detection payload?** NOT VERIFIED; source có inject compact pre-detection rules; chưa xác nhận rule repro được retrieved/included.
4. **Relevant rules included in actual verification payload?** NOT VERIFIED; targeted references/referenceDictionary may be included; direct pre-detection knowledgeRules only with recovery enabled.
5. **Initial category prevents relevant rule retrieval?** CONFIRMED as possible source mechanism; NOT VERIFIED as repro runtime cause.
6. **Can verification correct category without changing a correct replacement?** YES in source and tests; revised category/replacement is supported when evidence and scope checks pass.
7. **Why feedback remains unverified?** Could be provider/verifier unavailable, uncertain/rejected-without-evidence, invalid revision, scope failure, missing reference applicability, or recovery candidate. The observed status alone does not prove one cause.
8. **Ingestion, embedding, retrieval, payload, verification or multiple stages?** NOT VERIFIED runtime; source has confirmed category-lock and revised-reference risks, plus provider/failure paths. It may be multiple stages, but only runtime evidence can confirm.
9. **Can existing architecture resolve without another LLM call?** YES; verification already may revise category and replacement in one existing verification call. Bounded revised-category reference retrieval can reuse existing retrieval infrastructure without new LLM call.
10. **Smallest evidence-based fix?** First add/collect existing development diagnostics and inspect repro; if it confirms category lock, implement a bounded post-verification re-retrieval for revised category/errorCode and reattach only independently relevant refs. No threshold/ranking/index/prompt change is justified at this stage.
