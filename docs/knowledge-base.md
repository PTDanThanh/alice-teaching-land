# AI Knowledge Base và Knowledge-first retrieval

Tập hợp nền tảng AI, nhập kho tri thức, diagnostics, retrieval, xác minh và các bước triển khai KF-02 đến KF-05.

> Nội dung được giữ theo từng tài liệu nguồn; trạng thái/kết quả trong các báo cáo là theo thời điểm ghi trong chính tài liệu.

## Mục lục tài liệu nguồn

- [ PHASE 1 — Unified Multi-Provider AI Core.md](#source-phase-1-unified-multi-provider-ai-core-md)
- [KGV-02-RUNTIME-KNOWLEDGE-DIAGNOSTICS.md](#source-kgv-02-runtime-knowledge-diagnostics-md)
- [KHO-HOC-LIEU-AI-STAGE-1.md](#source-kho-hoc-lieu-ai-stage-1-md)
- [KNOWLEDGE-BASE-VERIFICATION-AUDIT.md](#source-knowledge-base-verification-audit-md)
- [KNOWLEDGE-FIRST-KF02B-IMPLEMENTATION.md](#source-knowledge-first-kf02b-implementation-md)
- [KNOWLEDGE-FIRST-KF02C-FINAL-ACCEPTANCE.md](#source-knowledge-first-kf02c-final-acceptance-md)
- [KNOWLEDGE-FIRST-KF02C-OPERATIONAL-ACCEPTANCE.md](#source-knowledge-first-kf02c-operational-acceptance-md)
- [KNOWLEDGE-FIRST-KF03-IMPLEMENTATION.md](#source-knowledge-first-kf03-implementation-md)
- [KNOWLEDGE-FIRST-KF04-IMPLEMENTATION.md](#source-knowledge-first-kf04-implementation-md)
- [KNOWLEDGE-FIRST-KF04-PHASE2.md](#source-knowledge-first-kf04-phase2-md)
- [KNOWLEDGE-FIRST-KF04-PHASE3.md](#source-knowledge-first-kf04-phase3-md)
- [KNOWLEDGE-FIRST-KF05-IMPLEMENTATION.md](#source-knowledge-first-kf05-implementation-md)

---

<a id="source-phase-1-unified-multi-provider-ai-core-md"></a>

## PHASE 1 — Unified Multi-Provider AI Core

**Tài liệu nguồn:** ` PHASE 1 — Unified Multi-Provider AI Core.md`

### 1. Mục tiêu và lịch sử thiết kế

AI Core dùng chung cho Reading Dictionary, Chatbot, Reading Assessment và Writing Assessment. Không để từng module tự gọi HTTP provider hoặc chứa API key. Groq ưu tiên, Gemini fallback, OpenAI bị chặn trong phiên bản hiện tại; mục tiêu không phát sinh phí API. Phase 1 không bao gồm nghiệp vụ chatbot/assessment, embedding hay vector search.

- Pilot V1: một endpoint OpenAI-compatible dùng `AI_BASE_URL`, `AI_API_KEY`, `AI_DICTIONARY_MODEL`.
- V2: 8 file infrastructure (`core/gateway`, `config`, `types`, `registry`, `router` và `providers/groq.provider`, `gemini.provider`, `transport`). Hỗ trợ nhiều provider và fallback.
- V3: người dùng cung cấp `provider.ts` Chín Rồng và yêu cầu thống nhất cấu trúc. Gộp infrastructure thành ba file. V4 tiếp tục dùng nguyên ba file này.

### 2. Những gì kế thừa từ Chín Rồng

| Thành phần Chín Rồng | Alice |
|---|---|
| Factory `createAIProvider` và injectable `fetchImpl/sleep` | Giữ nguyên nguyên tắc |
| `requestJSON`, timeout và total deadline | Viết lại transport chung, giới hạn tổng thời gian |
| `parseRetryAfter` | Hỗ trợ số giây và HTTP-date |
| Retry/backoff | Giới hạn retry, fallback khi cần |
| TokenUsage và safe metadata logging | Chuẩn hóa cho Groq/Gemini |
| Gemini embedding | Chưa sao chép/triển khai |
| `generateAnswerDetailed` với prompt thép | Thay bằng hàm tổng quát, module quản lý prompt |
| `generateAnswerFallbackDetailed` | Không sao chép; đây là fallback nguồn website, không phải fallback LLM |
| Pricing verification, normalizeMoneyNumber, crawler, demo | Không thuộc nghiệp vụ giáo dục |

Đã kiểm tra file Chín Rồng do người dùng gửi. Không khẳng định toàn bộ repo Chín Rồng chưa có fallback, chỉ xác nhận trong file này cả hai hàm sinh câu đều đọc `requireLLMConfig()`.

### 3. Kiến trúc và file map

```text
lib/ai/
├── provider.ts  # factory, transport, native API calls, fallback, retries
├── config.ts    # module switches, provider/model route, cost policy
├── types.ts     # provider/task/request/error/result/usage contracts
└── modules/
    └── reading-dictionary/
        ├── suggest.ts
        └── knowledge.ts
```

```mermaid
flowchart TD
 A[Reading Dictionary / Chatbot / Assessment] --> B[generateJSON / generateText]
 B --> C[readConfig theo task]
 C --> D[Unified provider.ts]
 D --> E[Groq native request]
 E -- Lỗi hoặc output không hợp lệ --> F[Gemini native request]
 E -- Thành công --> G[Validate và trả AIResult]
 F -- Thành công --> G
 F -- Thất bại --> H[AIError]
 C -- Không đủ điều kiện --> H
```

Provider không đọc Reading, không lưu tri thức, không publish, không chứa prompt riêng. `knowledge.ts` độc lập với LLM. `config.ts` và `provider.ts` dùng `server-only`, không import vào component client.

### 4. Contracts thực tế

```ts
export type ProviderId = 'groq' | 'gemini' | 'openai';
export type AITask = 'dictionary' | 'chatbot' | 'reading-assessment' | 'writing-assessment';
export type AIRequest = { system: string; data: unknown; timeoutMs: number; maxTokens: number };
export type TokenUsage = { promptTokens: number; completionTokens: number; totalTokens: number };
export type AIResult<T> = { value: T; provider: ProviderId; model: string; usage: TokenUsage | null };
```

`AIError` có `code`, `retryable` (mặc định false), `retryAfterMs` (mặc định null). `ProviderId` có openai để chuẩn bị kiểu dữ liệu; không có adapter hoạt động cho OpenAI.

API thực tế (khác với object-style interface từng đề xuất):

```ts
const result = await generateJSON('dictionary', systemPrompt, input, validate);
const textResult = await generateText('chatbot', systemPrompt, input);
// generateWithFallback(task, system, data, validate, json = true, env = process.env)
```

Cả hai wrapper cho phép truyền `env` khi test. `generateJSON` nhận validator đồng bộ chuyển `unknown` thành kiểu T; validation throw sẽ không chấp nhận output. `generateText` kiểm tra content string. Mặc định export từ instance `createAIProvider()`.

### 5. Configuration chính thức V3/V4

Trích `.env.ai.example` hiện hành; không chứa khóa thật:

```dotenv
AI_ENABLED=true
AI_ENABLED_PROVIDERS=groq,gemini
AI_LLM_PROVIDER=groq
AI_LLM_MODEL=openai/gpt-oss-20b
GROQ_API_KEY=
AI_FALLBACK_PROVIDER=gemini
AI_FALLBACK_MODEL=
GEMINI_API_KEY=
AI_CONFIRMED_FREE_PROVIDERS=
AI_FREE_TIER_ONLY=true
AI_ALLOW_PAID_PROVIDER=false
AI_MONTHLY_BUDGET_USD=0
AI_REQUEST_TIMEOUT_MS=20000
AI_TOTAL_REQUEST_TIMEOUT_MS=25000
AI_MAX_RETRIES=1
AI_MAX_OUTPUT_TOKENS=2048
AI_DICTIONARY_ENABLED=true
AI_CHATBOT_ENABLED=false
AI_READING_ASSESSMENT_ENABLED=false
AI_WRITING_ASSESSMENT_ENABLED=false
```

Key mới tại https://console.groq.com/keys và https://aistudio.google.com/apikey. Model Gemini chọn từ https://ai.google.dev/gemini-api/docs/models và xác nhận tài khoản/model có Free Tier. Không dùng embedding model cho text generation. Những khóa từng xuất hiện trong chat phải thu hồi, không đưa vào tài liệu, log hay repo. ChatGPT Plus không thay thế OpenAI API billing.

#### 5.1 Thứ tự cấu hình

`prefix = AI_ + task.toUpperCase().replace(/-/g, '_')`.

- Bật global `AI_ENABLED` và `${prefix}_ENABLED` đúng string `true`.
- Route primary: `${prefix}_PRIMARY` > `AI_LLM_PROVIDER` > `AI_DEFAULT_PROVIDER` > groq.
- Fallback: `${prefix}_FALLBACK` > `AI_FALLBACK_PROVIDER` > gemini.
- Danh sách provider phân tách dấu phẩy, loại trùng, từ chối tên không hợp lệ.
- Lọc theo enabled list, confirmed free list và loại OpenAI.
- Model: `${prefix}_${PROVIDER}_MODEL` > `AI_LLM_MODEL` nếu đúng primary > `AI_FALLBACK_MODEL` nếu đúng fallback > `${PROVIDER}_MODEL`.
- Provider thiếu key/model bị bỏ qua. Nếu không còn provider, `AI_NO_FREE_PROVIDER`.
- Chính sách bắt buộc: free only true, allow paid false, monthly budget đúng string `0`; sai thì `AI_BUDGET_POLICY_REQUIRED`.

| Limit | Default | Khoảng được config chấp nhận |
|---|---:|---|
| Request timeout | 20000 ms | 1000–60000 |
| Total timeout | 25000 ms | 1000–120000 |
| Max retries | 1 | 0–2 |
| Max output tokens | 2048 | 128–8192 |

Đây là guard bằng cấu hình, không phải ledger chi phí, không thể kiểm tra billing provider. Chỉ xác nhận provider free sau khi kiểm tra account/project/model; giữ paid billing tắt nếu muốn zero budget. Không sử dụng `NEXT_PUBLIC_`.

### 6. HTTP transport và provider-specific contract

#### 6.1 requestJSON

POST JSON; `cache: 'no-store'`, `redirect: 'error'`, `AbortSignal.timeout(timeoutMs)`. Lỗi HTTP thành `AI_HTTP_<status>`, retryable chỉ khi >=500 hoặc 408; parse Retry-After; hủy response body lỗi. Network/timeout thành `AI_NETWORK_OR_TIMEOUT`, retryable true. JSON parse lỗi thành `AI_INVALID_RESPONSE`. Không trả raw response hoặc header secret ra client. Đây là code thực tế, chưa có circuit breaker hoặc global rate limiter.

#### 6.2 Groq

Endpoint `https://api.groq.com/openai/v1/chat/completions`, Bearer token. Gửi model, system message, user message là JSON.stringify(data). JSON mode dùng `response_format: { type: 'json_object' }`; max_completion_tokens từ config. Model bắt đầu `openai/gpt-oss-` thêm `reasoning_effort: 'low'` và `include_reasoning: false`. Đọc `choices[0].message.content` và `usage.prompt_tokens/completion_tokens/total_tokens`. Tham số đã test mock; khả năng hỗ trợ model thực tế chưa xác minh ở lần này.

#### 6.3 Gemini

Endpoint `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, header `x-goog-api-key`. Loại tiền tố `models/` rồi encode model. Body `systemInstruction.parts`, `contents` role user với JSON.stringify(data), `generationConfig` gồm maxOutputTokens và responseMimeType application/json khi cần. Đọc candidate đầu tiên, nối text parts không phải thought; usage từ `usageMetadata.promptTokenCount/candidatesTokenCount/totalTokenCount`.

#### 6.4 Output validation

Content phải là string khác rỗng và tối đa 32000 ký tự. JSON mode parse content rồi gọi validator của module trước khi trả thành công. Usage chỉ chấp nhận cả ba số hữu hạn không âm; thiếu thì null. Không xác minh chân lý ngữ nghĩa từ JSON hợp lệ; giáo viên vẫn kiểm duyệt.

### 7. Fallback và retry

- Tổng deadline được tạo sau readConfig; chia thời gian còn lại cho số provider còn lại để dành cơ hội fallback. Không bao gồm DB/WiktAPI ở ngoài provider.
- Mỗi attempt có timeout không vượt deadline của provider và request timeout.
- HTTP 429 không retry ngay, chuyển sang provider tiếp theo.
- Lỗi retryable: tối đa `maxRetries`; retry delay do Retry-After hoặc `min(2000, 200*2**attempt)`.
- Nếu delay >2000ms hoặc không đủ thời gian thì bỏ retry.
- JSON lỗi, schema lỗi, HTTP lỗi không retryable: chuyển provider.
- Nếu một provider thành công, không gọi provider còn lại.
- Nếu hết cả route: trả `AI_RATE_LIMITED` nếu từng thấy 429 (kể cả khi lỗi cuối không phải 429), nếu không thì `AI_DEADLINE_EXCEEDED` khi quá deadline hoặc `AI_ALL_PROVIDERS_FAILED`.
- Console log chỉ metadata provider, model/outcome/attempt; không ghi key hoặc payload trong core. Chưa có lưu audit hoặc usage ledger; token của attempt thất bại không được cộng vào result.

### 8. Kiểm thử

Chạy `bash tests/run.sh`: tạo stub server-only, khai báo process.env, strict tsc target ES2022/commonjs, sau đó node --test. Dọn `.test-build` bằng trap. Node 22.16.0, TypeScript 5.8.3 ở lần kiểm tra tài liệu. 14/14 đạt khi chạy lại trên V4.

| # | Test | Kết quả offline |
|---:|---|---|
|1|Paid provider excluded|PASS|
|2|Unconfirmed free account blocked|PASS|
|3|Budget policy fails closed|PASS|
|4|Disabled task blocked|PASS|
|5|Primary success, usage, Groq request contract|PASS|
|6|429 fallback, Gemini native contract|PASS|
|7|Schema invalid fallback|PASS|
|8|Invalid JSON fallback|PASS|
|9|Both providers limited|PASS|
|10|Retry transient failure|PASS|
|11|Long Retry-After skips retry|PASS|
|12|Retry-After parsing|PASS|
|13|Text generation|PASS|
|14|V3 model config and V2 compatibility|PASS|

Không gọi API thật. Test suite chỉ compile 3 file core, không typecheck full repo. Các kiểm thử cần làm thêm: deadline thật, abort end-to-end, malformed provider responses, body size, auth, billing, token limits và integration với Next.js.

### 9. Migration và rollback

- Nếu từ V2: thêm 3 file, sửa import `suggest.ts` và route suggest, tìm import cũ `rg 'lib/ai/(core|providers)'`, chỉ xóa thư mục cũ sau khi không còn consumer.
- Nếu từ V1: bỏ biến AI_BASE_URL/AI_API_KEY/AI_DICTIONARY_MODEL sau khi chắc chắn không còn module dùng.
- Nếu đã dùng V3: V4 không đổi core/env. Không cần cài V1/V2 nữa.
- Merge env, không ghi đè MongoDB/auth/R2. Chạy `npx tsc --noEmit`, lint theo repo, build và dev.
- Rollback qua Git branch/commit; tắt `AI_ENABLED=false` để chặn LLM nhưng không mặc định chặn lookup/approved knowledge vì các route có thể trả dữ liệu trước khi gọi core.

### 10. Điều kiện bàn giao và giới hạn

Đã có nền tảng nhiều provider trong một file. Chưa có cross-validation/consensus, embeddings, persistent queue, global quotas, persistent usage/audit, OpenAI adapter hoặc fine-tuning. Các module tương lai phải gọi shared interface, quản lý prompt/rubric riêng. Không dùng kết quả AI như dữ liệu đã xác nhận. Phase 4 không cần refactor core; chỉ liên kết tri thức đã duyệt với phiên bản bài.

---

<a id="source-kgv-02-runtime-knowledge-diagnostics-md"></a>

## KGV-02 — Chẩn đoán Retrieval và Contextual Verification

**Tài liệu nguồn:** `KGV-02-RUNTIME-KNOWLEDGE-DIAGNOSTICS.md`


Ngày: 2026-12-06

### Executive summary

- **CONFIRMED — source:** pre-detection retrieval chạy document-first, trước detection; nó không lọc theo category/errorCode do detector trả về.
- **CONFIRMED — source:** targeted retrieval sau detection nhận category/errorCode của candidate. Metadata search yêu cầu khớp chính xác category + errorCode; vector search lọc category. Vì vậy candidate bị detector gán `spelling` không thể lấy rule `grammar` ở bước targeted retrieval.
- **CONFIRMED — source:** Knowledge rules được chuyển vào detection payload nếu được retrieval và vượt giới hạn payload. Candidate references được chuyển vào verification payload qua reference dictionary.
- **CONFIRMED — source:** reference dictionary chỉ giữ entryId/version/title/ruleVi/examples, không giữ category/errorCode của rule. Candidate category trong payload là category đang được đánh giá, không phải metadata category của từng reference.
- **CONFIRMED — source:** pre-detection `knowledgeRules` chỉ được thêm vào verification payload khi recovery mode bật.
- **CONFIRMED — source:** verifier có thể revise category, errorCode, replacement và explanation trong cùng lần verification. Tuy nhiên revised path hiện xóa references cũ và không gắn lại references sau revision.
- **MOCKED — tests:** 6 câu được chạy qua retrieval với metadata, keyword và vector Mongo mocks; embedding `fetch` được mock và không truy cập mạng. Tests xác nhận có candidates từ cả ba channels và chẩn đoán quyết định được phát ra.
- **NOT VERIFIED — live:** không có runtime Mongo/Atlas/embedding result nào được tạo trong phiên này. Không kết luận live retrieval thành công hoặc rules cụ thể đã tới Gemini.
- **NOT VERIFIED — export:** thông tin 20 rules (19 grammar, 1 spelling; approved/ready/profile/version) là do developer cung cấp; audit không đọc lại Mongo.

### Call graph thực tế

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

### Rule fixture đã nêu

| Rule | Category/code | Context từ developer export | Audit status |
|---|---|---|---|
| A — `writing:en:auto-7c92c2e756cfe9c507b6b7f14c45663a5d461392e5bcc76e0b53db1b00898749` | grammar / `GRAM_VERB_FORM` | like/love/hate/prefer + V-ing hoặc to-infinitive; example eatted → eating | ID và mô tả do developer cung cấp; chưa đọc lại database |
| B — `writing:en:auto-2591e21237f1dd0c417f66eca544e45a98601a415264a01e04d1dd6f9505ab5c` | grammar / `GRAM_VERB_FORM` | perfect tense cần past participle; example eatted → eaten | ID và mô tả do developer cung cấp; chưa đọc lại database |
| C — `writing:en:auto-cda46b3f796a2f5eea0f4e9a1d0df9415c066cb58e0d7cf734eeced9d99ca745` | grammar / `GRAM_TENSE` | irregular past tense | ID và mô tả do developer cung cấp; chưa đọc lại database |

Hai rule A và B cùng dùng chuỗi sai `eatted`, nhưng có ngữ cảnh cú pháp khác nhau và các correction khác nhau. Khớp token/example không đủ để chọn correction; verifier/detector phải xét câu gốc. Source retrieval có lexical/phrase evidence và vector score, nhưng không có rule-based grammar parser để tự xác định applicability.

### KGV02-02 — Mocked retrieval matrix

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

### KGV02-03 — Contextual applicability và exact examples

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

### KGV02-04 — Category locking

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

### KGV02-05 — Verification payload và đủ thông tin KB

#### Detection

`detectionData.knowledgeRules` chứa `entryId`, `version`, `language`, `level`, `category`, optional `errorCode`, `title`, `ruleVi` và tối đa 2 examples. Chỉ rules thực sự được pre-retrieval trả về, giữ đúng language và lọt payload limit mới được gửi.

#### Verification

- Candidate-targeted refs được đưa vào reference dictionary. Compact mode giữ referenceIds và identity references; non-compact mode cũng thay full reference objects bằng IDs.
- Reference dictionary giữ `entryId`, `version`, `title`, `ruleVi`, tối đa 1 example; **không giữ rule category/errorCode**.
- Candidate giữ category/errorCode ban đầu của detector.
- Pre-detection compact `knowledgeRules` chỉ được thêm trực tiếp vào `actualProviderData` khi `recoveryEnabled=true`. Khi recovery false, verifier vẫn nhận candidate refs qua dictionary nhưng dictionary thiếu category/errorCode.
- Vì vậy nếu detection category sai, verification không luôn nhận trực tiếp metadata category của rule; đây là hạn chế context payload, không phải bằng chứng verifier đã chọn sai.

Nguồn: [reference dictionary type/build](../lib/writing/contracts/reference-dictionary.ts#L1), [compact/non-compact payload](../lib/writing/pipeline/verification-stage.ts#L58), [recovery-only knowledge injection](../lib/writing/pipeline/verification-stage.ts#L95).

### KGV02-06 — Diagnostic logging đã thêm

Các log mới chỉ chạy khi `NODE_ENV=development`; không thêm raw student text, prompt hoặc credentials:

- `[Writing Pre-Retrieval] Summary`: rule ID/version/category/errorCode, source channels, vector score, per-channel ranks, overall rank, payload inclusion và reason khi candidate bị loại khỏi context.
- `[Writing Pre-detection Knowledge]`: IDs/rule metadata được retrieval chọn và IDs thực sự compact-included vào detection payload.
- `[Writing Feedback Retrieval]`: request/candidate IDs, initial category/code, returned rule IDs, source, score/rank nếu reference có; category fallback phản ánh category filter. Targeted `searchVector()` hiện không giữ similarity sau khi map kết quả, nên score ở log này có thể là `null`.
- `[Writing Verification Payload]`: candidate references, dictionary reference IDs và direct pre-detection rule IDs nếu có.
- Các log WIA-01 sẵn có tiếp tục ghi verdict, revision, reference decision codes, verification failure code và final status.

Một số loại excluded candidates không thể biết từ kết quả truy vấn hiện tại: rule bị Atlas loại trước khi trả top-k, rule bị query filter loại, hoặc rule không nằm trong broad/keyword candidate set. Không thêm cross-category query chỉ để ghi log.

Nguồn: [pre-retrieval diagnostics](../lib/writing/rule-search.ts#L2285), [detection diagnostics](../lib/writing/pipeline/detection-stage.ts#L25), [candidate retrieval diagnostics](../lib/writing/pipeline/candidate-lifecycle.ts#L66), [verification payload diagnostics](../lib/writing/pipeline/verification-stage.ts#L95), [existing verification outcomes](../lib/writing/assess.ts#L240).

### KGV02-07 — `unverified` và reference lifecycle

`unverified` có thể được tạo khi verifier không có verdict hợp lệ, evidence không grounded, revision không hợp lệ, confirmation thiếu analysis, provider call lỗi/malformed/truncated, hoặc recovery candidate không qua independent verification. `unverified` tự nó không chứng minh retrieval hoặc KB thất bại.

Với revision:

- verifier có thể revise category/errorCode/replacement trong cùng call;
- revision được grounded + scope/analysis hợp lệ có thể verified;
- `revalidateRevision()` bỏ references cũ; revised branch hiện không gắn lại candidate references;
- do đó correction có thể verified nhưng final feedback không có reference, dù verifier từng nhận candidate refs.

Nguồn: [revision validation/application](../lib/writing/verify-feedback.ts#L830), [revision clears references](../lib/writing/verify-feedback.ts#L588), [unavailable path](../lib/writing/assess.ts#L285), [recovery status](../lib/writing/pipeline/recovery-stage.ts#L140).

### Chất lượng knowledge và các giả thuyết

| Chủ đề | Kết quả |
|---|---|
| Missing errorCode ở Rules A/B/C | Không thiếu theo mô tả developer: A/B `GRAM_VERB_FORM`, C `GRAM_TENSE`. Chưa independently inspect full export. |
| Overgeneralized rules | Không thể kết luận chỉ từ metadata summary. Rule A/B mô tả hai context khác nhau; overlap trên `eatted` là lexical ambiguity, không tự nó chứng minh rule sai. |
| Context-dependent examples | **CONFIRMED từ prompt:** A/B là context-dependent; exact erroneous token giống nhau nhưng correction khác. |
| Multiple valid corrections | **CONFIRMED từ prompt:** rule A nêu V-ing hoặc to-infinitive; detector/verifier phải dựa cấu trúc và nghĩa đầy đủ. |
| Conflicting corrections | A/B cho correction khác nhau trong context khác nhau; chưa chứng minh có conflict nếu phân biệt điều kiện. |
| Quality of C | **NOT VERIFIED:** chưa có full example/rule text. |
| Runtime retrieval success | **NOT VERIFIED:** không có DB hoặc Atlas result. |

### Read-only runtime diagnostics

Không có lệnh nào dưới đây được chạy. Cần developer approval trước khi mở MongoDB hoặc gửi request tới embedding provider.

#### A. MongoDB: xác nhận 3 target rules và trạng thái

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

#### B. MongoDB: category lock và keyword candidates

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

#### C. Atlas Vector Search index metadata

```javascript
db.getCollection("knowledge_entries").aggregate([
  { $listSearchIndexes: { name: "writing_rules_vector" } }
]).toArray()
```

Kiểm tra index name, path `embedding.vector`, dimensions và filter fields theo cấu hình. Đây chỉ là đọc cấu hình index, không tạo/chỉnh sửa index.

#### D. Targeted embedding + vector retrieval qua admin endpoint

Endpoint POST `/api/admin/knowledge/writing-rules` chạy metadata/vector retrieval, không ghi database; vector branch có thể gửi embedding request ra provider. Chỉ dùng sau khi developer duyệt request/provider/rate/cost:

```bash
curl --fail-with-body \
  --cookie "<admin-session-cookie>" \
  -H "Content-Type: application/json" \
  --data '{"language":"en","level":"A1","category":"grammar","sentence":"I like eatted apples.","quote":"eatted"}' \
  http://localhost:3002/api/admin/knowledge/writing-rules
```

Lặp lại có chủ đích cho câu `I have eatted apples.` và `Yesterday, she forgetted her homework.` với category `grammar`; dùng category `spelling` cho kiểm tra lock. Mỗi request có thể tạo embedding request; không tự động loop toàn bộ bài. Thu log `[Writing RAG] Summary` và `[Writing Feedback Retrieval]` trong môi trường development. Endpoint retrieval dùng category truyền vào, nên request spelling là chẩn đoán category lock chứ không phải cross-category search.

### Khuyến nghị nhỏ nhất

1. Chạy B/C để xác nhận dữ liệu target, keyword state và index metadata.
2. Sau khi được duyệt, chạy tối đa một request admin retrieval cho mỗi context cần kiểm chứng; ghi IDs, score, rank và category filter.
3. Chạy student assessment repro riêng chỉ trong môi trường được duyệt, vì submission route có AI calls và persist attempt.
4. Nếu evidence xác nhận category lock làm mất rule, tái sử dụng rule pre-detection đã có hoặc thực hiện một bounded retrieval sau khi verifier revises category; không thêm LLM call hoặc query cross-category không giới hạn.
5. Nếu retrieval có rule nhưng verification thiếu category/errorCode, xem xét payload enrichment có kiểm soát ở lần sửa behavioral tiếp theo. Chưa thực hiện thay đổi payload/prompt trong diagnostic task này.

### Validation và giới hạn

- `npm run typecheck`: PASS.
- `npm run test:writing`: PASS, 193 tests / 193 passed. Hai KGV-02 tests mới cover sáu input bằng Mongo/embedding mocks và targeted spelling category filter.
- `git diff --check`: **chưa chạy**; terminal validation call bị từ chối, không thử lại.
- Không gọi live AI, embedding provider hoặc MongoDB.
- Không ghi database, sửa ENV, regenerate embedding, thay vector index, đổi prompt hoặc correction behavior.
- Không commit/push.

---

<a id="source-kho-hoc-lieu-ai-stage-1-md"></a>

## Kho học liệu AI Bước 1

**Tài liệu nguồn:** `KHO-HOC-LIEU-AI-STAGE-1.md`


Bước đầu đưa học liệu đã kiểm tra vào MongoDB. Admin nhập tệp CSV hoặc XLSX, xem trước lỗi, bỏ chọn từng dòng và xác nhận những dòng muốn lưu. Kho có tìm kiếm theo từ và ngôn ngữ. Admin có thể chỉnh nội dung của một nghĩa và lưu phiên bản đã duyệt.

### Các file đã thêm

| File | Nội dung |
| --- | --- |
| `app/admin/knowledge/page.tsx` | Trang quản trị có kiểm tra quyền admin. |
| `components/admin/knowledge/KnowledgeAdmin.tsx` | Upload, xem trước và phân trang, chốt lựa chọn, tiếp tục nhập và chỉnh mục đã duyệt. |
| `app/api/admin/knowledge/imports/route.ts` | Nhận tệp, kiểm tra kích thước, tạo lô xem trước. |
| `app/api/admin/knowledge/imports/[id]/route.ts` | Đọc lô của quản trị viên đã tạo và lỗi theo trang. |
| `app/api/admin/knowledge/imports/[id]/commit/route.ts` | Xử lý từng nhóm tối đa 100 dòng với lựa chọn đã chốt. |
| `app/api/admin/knowledge/entries/route.ts` | Tìm mục đã duyệt theo từ và ngôn ngữ. |
| `app/api/admin/knowledge/entries/[id]/route.ts` | Kiểm tra phiên bản trước khi lưu nội dung chỉnh sửa. |
| `lib/knowledge/types.ts`, `import-parser.ts`, `admin-http.ts`, `store.ts` | Kiểu dữ liệu, kiểm tra đầu vào, xác thực API và lưu MongoDB. |
| `scripts/knowledge-indexes.mongodb.js` | Chỉ mục tra cứu để chạy trên database của ứng dụng. |

### Cài vào repo

1. Từ thư mục gốc repo Next.js, chép các file theo đúng đường dẫn trong gói. Nếu dự án đặt layout Admin trong một route group, đặt `admin/knowledge/page.tsx` trong cùng route group để dùng chung sidebar. Giữ URL `/admin/knowledge`.
2. Cài các thư viện đọc file. Gói dùng lại `mongoose`, `getCurrentSessionUser` và `connectToDatabase` của dự án.

   ```sh
   npm install csv-parse exceljs yauzl
   npm install -D @types/yauzl
   ```

3. Thêm liên kết **Kho học liệu AI** tới `/admin/knowledge` trong cấu hình sidebar của repo. Workspace hiện có thiếu file sidebar gốc, nên gói chỉ chứa trang đích và các API.
4. Trong `mongosh`, chọn đúng database mà ứng dụng dùng rồi chạy `load("scripts/knowledge-indexes.mongodb.js")`. MongoDB tạo các collection khi ghi dữ liệu lần đầu. Giới hạn 5 MB nằm ở ứng dụng, máy chủ triển khai có thể đặt giới hạn request thấp hơn.
5. Chạy `npx tsc --noEmit` và mở `/admin/knowledge` bằng tài khoản admin trên máy local.

### Thử luồng bằng CSV

```csv
term,language,partOfSpeech,meaningVi,senseId,ipa,example,contextHint,audioUrl,sourceUrl
spring,en,noun,mùa xuân,season,/sprɪŋ/,Paris is beautiful in spring.,season,,
spring,en,noun,lò xo,coil,/sprɪŋ/,The spring in the mattress broke.,mechanism,,
été,fr,noun,mùa hè,summer,/ete/,Nous voyageons en été.,season,,
```

Các cột bắt buộc gồm `term`, `language`, `partOfSpeech` và `meaningVi`. Các cột còn lại có thể để trống. CSV dùng UTF-8 và dấu phẩy. XLSX dùng một sheet và giá trị văn bản. Dòng chứa công thức Excel được báo lỗi. Với CSV có một ô nhiều dòng, số dòng lỗi là dòng vật lý kết thúc bản ghi.

### Quy tắc đã triển khai

- Định danh một nghĩa gồm ngôn ngữ, từ có giữ chữ hoa và dấu, từ loại, cùng `senseId`. Hai dòng cho mùa xuân và lò xo có thể lưu riêng. Nếu bỏ `senseId`, hệ thống sinh mã từ nghĩa tiếng Việt. Dùng mã nghĩa rõ ràng nếu dự định nhập lại nhiều lần.
- Upload chỉ tạo bản xem trước trong `knowledge_imports`. Sau khi xác nhận, dòng hợp lệ được ghi vào `knowledge_entries`. Dòng đã có cùng định danh được bỏ qua khi nhập lại. Dùng nút **Chỉnh sửa** để thay nội dung của một mục đã duyệt.
- Các lượt ghi tiếp tục từ phần đã chốt sau khi lỗi. Nếu mất phản hồi giữa một lượt, việc gửi lại tiếp tục dựa trên khóa định danh và tiến độ trong MongoDB. Tài khoản admin khác không đọc hoặc commit được lô của người tạo.
- Phiên bản hiện tại và lịch sử bản cũ nằm cùng một document. Cách này cho phép đổi nội dung và lưu lịch sử trong một cập nhật có kiểm tra version, kể cả MongoDB standalone. File nguồn gốc không được giữ, hệ thống giữ tên, hash và số dòng của mục đã nhập.
- Với mục đã chọn để nhập, thông tin nguồn hoặc URL audio chỉ được lưu dưới dạng văn bản. Bước nhập không tải nội dung từ các URL.

### Kết quả kiểm tra

Đã chạy TypeScript nghiêm ngặt cho các file trong gói với khai báo các điểm nối của repo. Đã đọc CSV và XLSX thật, gồm ví dụ Unicode tiếng Việt và tiếng Pháp. Kiểm tra API với lớp lưu trữ mô phỏng bao gồm quyền admin, các nghĩa khác nhau, dòng trùng, công thức Excel, khôi phục sau lỗi ghi, thay đổi phiên bản và xung đột cập nhật. Chưa chạy end-to-end trên repo đầy đủ hoặc MongoDB thật.

Bước tiếp theo trong kiến trúc là nối việc tra các mục đã duyệt vào phần phân tích Reading. Gói bước 1 tạo và quản lý dữ liệu để phục vụ kết nối đó.

---

<a id="source-knowledge-base-verification-audit-md"></a>

## Kiểm toán Knowledge Base và Trạng thái Xác minh Writing

**Tài liệu nguồn:** `KNOWLEDGE-BASE-VERIFICATION-AUDIT.md`


Ngày: 2026-12-06
Phạm vi: AI Writing Assessment, luồng nạp tài liệu, retrieval, payload, verification, references và trạng thái `unverified`.

### 1. Tóm tắt điều hành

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

### 2. Call graph production thực tế

1. `WritingWorkspace` gọi `POST /api/skills/writing/[id]/submissions`.
2. Route xác thực, tạo/reopen revision, gọi `assessWriting()` ([route.ts:23-139](../app/api/skills/writing/[id]/submissions/route.ts#L23-L139)).
3. `assessWriting()` chạy detection → candidate lifecycle → verification/recovery → final consistency ([assess.ts:95-416](../lib/writing/assess.ts#L95-L416)).
4. Detection stage có thể chạy pre-detection retrieval trước khi gọi Groq/Gemini ([detection-stage.ts:25-107](../lib/writing/pipeline/detection-stage.ts#L25-L107)).
5. Candidate lifecycle chuẩn hóa và hợp nhất candidate, sau đó targeted retrieval từng candidate ([candidate-lifecycle.ts:66-152](../lib/writing/pipeline/candidate-lifecycle.ts#L66-L152), [candidate-lifecycle.ts:161-334](../lib/writing/pipeline/candidate-lifecycle.ts#L161-L334)).
6. Verification stage có thể gọi cross-model, build reference dictionary, apply verdict và revision ([verification-stage.ts:35-155](../lib/writing/pipeline/verification-stage.ts#L35-L155)).
7. Recovery stage chỉ thêm candidate chưa verify nếu tìm thấy bằng secondary detection ([recovery-stage.ts:25-144](../lib/writing/pipeline/recovery-stage.ts#L25-L144)).
8. Final consistency có thể neutralize unsafe, kiểm tra taxonomy, overlap và budget ([final-consistency.ts:60-184](../lib/writing/correction/final-consistency.ts#L60-L184)).
9. Route lưu revision và trả API; Mongoose persistence giữ `references` và `verificationStatus` ([schemas.ts:69-100](../src/models/writing/schemas.ts#L69-L100)).

### 3. KGV01-01 — Document ingestion

#### Tìm thấy

- **CONFIRMED:** import DOCX đọc tối đa 384 KB và yêu cầu heading A1/C1 kiểu `A1 — tên`, sau đó parse các section Writing training ([route.ts:18-34](../app/api/admin/skills/writing/import/route.ts#L18-L34), [parse-training.ts:1-79](../lib/writing/parse-training.ts#L1-L79)).
- **CONFIRMED:** mỗi `note` được chuyển thành đề xuất rule bằng LLM; sau đó có independent verifier chấp nhận hoặc quarantine ([ingestion.ts:10-34](../lib/writing/ingestion.ts#L10-L34)).
- **CONFIRMED:** rule được chuẩn hóa thành `id`, language, level, category, errorCode, examples và version; quy tắc được bảo toàn dưới dạng approvedAt ([rule-search.ts:462-610](../lib/writing/rule-search.ts#L462-L610)).
- **CONFIRMED:** worker tạo outcome theo từng note: `skipped`, `quarantined`, `embedding_pending`, `duplicate`, `saved`, đồng thời job có cursor/outcome để theo dõi ([import-jobs.ts:14-51](../lib/writing/import-jobs.ts#L14-L51), [worker.ts:1-12](../scripts/writing-worker.ts#L1-L12)).
- **CONFIRMED:** worker retry embedding cho rule pending ([import-jobs.ts:40-51](../lib/writing/import-jobs.ts#L40-L51)).
- **SUSPECTED:** parser có thể quaratine một số note nếu category không hợp lệ, thiếu corrected, hoặc độ dài >500; đây không chứng minh document upload thất bại ([parse-training.ts:46-79](../lib/writing/parse-training.ts#L46-L79), [ingestion.ts:10-34](../lib/writing/ingestion.ts#L10-L34)).
- **NOT VERIFIED:** document nào đã upload, job nào completed, rule nào approved, số record quarantined/failed, duplicate có hợp lệ hay không.

### 4. KGV01-02 — Embedding và vector index

- **CONFIRMED:** rule approval lưu keywordTokens/keywordPhrases và đặt `embeddingStatus: pending`; embedding immediate hoặc worker tạo sau ([rule-search.ts:554-610](../lib/writing/rule-search.ts#L554-L610)).
- **CONFIRMED:** vector retrieval yêu cầu `embeddingStatus=ready`, model, key, dimension, approvedAt và `embedding.version === rule.version` ([rule-search.ts:787-851](../lib/writing/rule-search.ts#L787-L851), [rule-search.ts:1644-1687](../lib/writing/rule-search.ts#L1644-L1687)).
- **CONFIRMED:** index/path cấu hình là `writing_rules_vector` / `embedding.vector` ([rule-search.ts:805-807](../lib/writing/rule-search.ts#L805-L807), [rule-search.ts:1645-1647](../lib/writing/rule-search.ts#L1645-L1647)).
- **CONFIRMED:** embedding profile dùng model/key/dimension và reject vector không khớp ([embedding.ts:12-41](../lib/writing/embedding.ts#L12-L41)).
- **NOT VERIFIED:** embedding/profile thực tế, index tồn tại hay không, dimensions có khớp cấu hình, và có rule nào đã ready hay không.
- **NOT APPLICABLE:** không phát sinh DB write, embedding regeneration hoặc vector-index modification trong audit.

### 5. KGV01-03 — Knowledge-first retrieval

- **CONFIRMED:** gate pre-detection là `WRITING_KNOWLEDGE_FIRST_ENABLED === "true"` ([detection-stage.ts:27-69](../lib/writing/pipeline/detection-stage.ts#L27-L69)).
- **CONFIRMED:** keyword/vector gate mặc định bị disabled trừ khi flag bằng `"true"` ([rule-search.ts:200-206](../lib/writing/rule-search.ts#L200-L206)).
- **CONFIRMED:** file `.env.local` hiện tại có `WRITING_KNOWLEDGE_FIRST_ENABLED=true`, `WRITING_PRE_KEYWORD_ENABLED=true`, `WRITING_PRE_VECTOR_ENABLED=true`, nhưng effective running process vẫn chưa được xác nhận bằng log `/process`.
- **CONFIRMED:** budget mặc định giới hạn 20 broad candidates, 20 keyword, 8 vector, 8 rules, 8.000 chars, deadline 8 giây và tối đa 4 embedding requests ([rule-search.ts:187-198](../lib/writing/rule-search.ts#L187-L198)).
- **CONFIRMED:** pre-detection ngôn ngữ + CEFR; rule relevance/filtering sử dụng lexical, semantic và RRF, sau đó dedupe theo entryId/version ([rule-search.ts:2140-2244](../lib/writing/rule-search.ts#L2140-L2244)).
- **CONFIRMED:** pre-detection rules compact được limit 8 rule, tối đa 2 ví dụ/rule và 8.000 chars ([detection-stage.ts:38-49](../lib/writing/pipeline/detection-stage.ts#L38-L49)).
- **NOT VERIFIED:** rule nào được retrieve cho câu repro. Nếu chạy trong development, log `[Writing Pre-Retrieval] Summary` cung cấp candidate counts/channel/returned counts/skip reason.

### 6. KGV01-04 — Category locking và targeted retrieval

- **CONFIRMED:** candidate lifecycle gọi `retrieveWritingReferences()` với `category`, `errorCode`, quote, sentence, replacement và explanation ([candidate-lifecycle.ts:114-130](../lib/writing/pipeline/candidate-lifecycle.ts#L114-L130)).
- **CONFIRMED:** metadata post-detection bỏ qua category nếu `errorCode` không hợp lệ; với errorCode hợp lệ, tìm đúng `language + category + errorCode` ([rule-search.ts:658-704](../lib/writing/rule-search.ts#L658-L704)).
- **CONFIRMED:** vector post-detection luôn lọc `language + category`, model/key/status; không có cross-category vector fallback ([rule-search.ts:757-852](../lib/writing/rule-search.ts#L757-L852)).
- **CONFIRMED:** chain “Groq spelling → spelling-only metadata/vector” có thể xảy ra trong source.
- **NOT VERIFIED:** repro candidate thực tế được Groq classify spelling hay grammar, và chain này đã xảy ra hay chưa.
- **CONFIRMED:** pre-detection retrieval chạy trước detector và không nhận candidate category; do đó nó không phụ thuộc category lock của Groq ([detection-stage.ts:25-69](../lib/writing/pipeline/detection-stage.ts#L25-L69)).
- **BOUND nhỏ nhưng chưa implement:** sau một verdict `revised`, chỉ tái truy xuất candidate bằng category/errorCode mới, có giới hạn budget và không gọi LLM mới.

### 7. KGV01-05 — Knowledge context injection

#### Detection payload

- **CONFIRMED:** compact rules được đưa vào `detectionData.knowledgeRules` nếu pre-detection tìm thấy rule ([detection-stage.ts:38-69](../lib/writing/pipeline/detection-stage.ts#L38-L69)).
- **CONFIRMED:** mỗi rule compact giữ entryId, version, language, level, category, errorCode, title, ruleVi và tối đa 2 examples ([detection-stage.ts:39-48](../lib/writing/pipeline/detection-stage.ts#L39-L48)).

#### Verification payload

- **CONFIRMED:** candidate references được đưa vào reference dictionary và candidate `referenceIds` ([verification-stage.ts:44-94](../lib/writing/pipeline/verification-stage.ts#L44-L94)).
- **CONFIRMED:** compact mode vẫn giữ text, sentenceRanges, referenceDictionary và candidate referenceIds; bỏ sentence/originalSentence/correctedSentence và chỉ giữ reference entryId/version ([verification-stage.ts:68-94](../lib/writing/pipeline/verification-stage.ts#L68-L94)).
- **CONFIRMED:** pre-detection `knowledgeRules` chỉ được thêm vào `actualProviderData` khi `recoveryEnabled=true`; nếu recovery disabled, verifier không nhận pre-detection knowledgeRules trực tiếp ([verification-stage.ts:96-109](../lib/writing/pipeline/verification-stage.ts#L96-L109)).
- **CONFIRMED:** candidate targeted references vẫn có thể đến verifier qua candidate references/referenceDictionary, bất kể recovery flag.
- **NOT VERIFIED:** trong repro payload, rule nào đạt compact 8-rule limit và rule nào xuất hiện trong targeted references.

### 8. KGV01-06 — Knowledge-based verification

- **CONFIRMED:** verifier nhận instruction phân biệt grammar/spelling, kiểm tra context, scope, classification và được yêu cầu dùng ruleKnowledge/reference khi thích hợp ([verify-feedback.ts:1040-1113](../lib/writing/verify-feedback.ts#L1040-L1113)).
- **CONFIRMED:** verifier có thể `revised` category và errorCode; replacement giữ identity/corrected anchor nếu revision hợp lệ ([verify-feedback.ts:830-859](../lib/writing/verify-feedback.ts#L830-L859)).
- **CONFIRMED:** verification không được xác nhận chỉ vì thiếu KB: instruction nói không bác bỏ correction chỉ vì KB không có rule ([verify-feedback.ts:1105-1107](../lib/writing/verify-feedback.ts#L1105-L1107)).
- **CONFIRMED:** reference chỉ gắn nếu verifier đánh dấu `relevant` và candidate/status hợp lệ ([verify-feedback.ts:738-738](../lib/writing/verify-feedback.ts#L738-L738), [verify-feedback.ts:970-975](../lib/writing/verify-feedback.ts#L970-L975)).
- **NOT VERIFIED:** Gemini thực tế có nhận đủ applicable rule hay không; không có live verification record trong audit.

### 9. KGV01-07 — Reference applicability lifecycle

- **CONFIRMED:** candidate lifecycle targeted retrieval tạo candidate references ([candidate-lifecycle.ts:114-146](../lib/writing/pipeline/candidate-lifecycle.ts#L114-L146)).
- **CONFIRMED:** reference dictionary dedupe entryId/version và tạo `r1`, `r2`, ... ([reference-dictionary.ts:25-70](../lib/writing/contracts/reference-dictionary.ts#L25-L70)).
- **CONFIRMED:** verifier được yêu cầu trả `referenceId` trong supplied dictionary, không tự invent entryId ([reference-dictionary.ts:71-112](../lib/writing/contracts/reference-dictionary.ts#L71-L112)).
- **CONFIRMED:** reference candidate chỉ giữ provenance nếu verdict `relevant`; referências không relevant bị loại ([verify-feedback.ts:738-738](../lib/writing/verify-feedback.ts#L738-L738), [verify-feedback.ts:970-975](../lib/writing/verify-feedback.ts#L970-L975)).
- **CONFIRMED:** revised feedback clears old references trong `revalidateRevision()` ([verify-feedback.ts:588-596](../lib/writing/verify-feedback.ts#L588-L596)).
- **CONFIRMED:** revised branch không attach candidate verified references sau revision ([verify-feedback.ts:830-859](../lib/writing/verify-feedback.ts#L830-L859)).
- **CONFIRMED:** safe revised candidate có thể xuất hiện `verified` nhưng không có references.
- **NOT VERIFIED:** một reference grammar thực tế có tồn tại và đã bị bỏ do category lock hay vì verifier đánh giá không applicable.

### 10. KGV01-08 — Ma trận các path đặt `unverified`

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

### 11. KGV01-09 — Observability

- **CONFIRMED:** development logs có requestId, detection provider/model, candidate category/errorCode, retrieved counts, verification verdict/status/reason, final counts ([assess.ts:240-270](../lib/writing/assess.ts#L240-L270), [assess.ts:352-381](../lib/writing/assess.ts#L352-L381), [final-feedback-builder.ts:146-230](../lib/writing/pipeline/final-feedback-builder.ts#L146-L230)).
- **CONFIRMED:** pre-detection log trả rule count, channel counts, budget, payload, skip reasons ([rule-search.ts:2285-2331](../lib/writing/rule-search.ts#L2285-L2331)).
- **CONFIRMED:** content/raw text chỉ log khi debug flag riêng được bật ([candidate-lifecycle.ts:185-260](../lib/writing/pipeline/candidate-lifecycle.ts#L185-L260), [assess.ts:240-270](../lib/writing/assess.ts#L240-L270)).
- **CONFIRMED:** default không log full prompt/raw text.
- **NOT VERIFIED:** process có đang chạy `NODE_ENV=development` và log có được thu thập hay không.

### 12. Đánh giá nhập liệu, lưu trữ và runtime

- **Ingestion:** source pipeline có thể tách document thành generalized rule, approve và enqueue embedding; chưa chứng minh dữ liệu repro đã đến collection.
- **Embedding:** source có guard đầy đủ; chưa chứng minh trạng thái ready/index/runtime.
- **Retrieval:** pre-detection và targeted retrieval đều có implementation; targeted retrieval confirmed category locks.
- **Payload:** detection payload confirms pre-detection compact rules. Verification receives targeted refs/referenceDictionary; direct pre-detection knowledgeRules only in recovery mode.
- **Verification:** supports category revision and replacement revision; source has strict grounded evidence/revision validation.
- **Reference:** revised feedback currently clears old refs and no reattachment path was found.
- **Unverified:** provider failure và verification uncertainty are both supported source paths, but current observation cannot identify which one occurred.

### 13. Nguyên nhân root đã xác nhận

1. **CONFIRMED/BOUND:** post-detection retrieval lock by initial category/errorCode.
2. **CONFIRMED:** revised category can be accepted only if grounded evidence, correction scope và all analysis checks pass.
3. **CONFIRMED:** revised feedback may lose all references because revision clears references and revised branch does not reattach.
4. **CONFIRMED:** unverified is not synonymous with lack of KB; it can be provider/verifier uncertainty, missing evidence, unsafe scope hoặc recovery.

### 14. Giả thuyết đã loại

- **NOT CONFIRMED:** tồn tại document không chứng minh rule searchable. Loại bỏ kết luận này cần xác minh import/job/embedding/index.
- **DISPROVEN ở mức code:** Mongo/API không preserve status? Mongoose schema and serializers retain fields. Không tìm thấy confirmed evidence của lost status/references due serialization.
- **DISPROVEN ở mức code:** verifier không thể revise category. Unit test và source prove revised category/replacement được hỗ trợ.
- **DISPROVEN ở mức code:** missing KB forces `rejected`. Instruction and verification application explicitly do not reject merely due missing KB.

### 15. Thiếu bằng chứng runtime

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

### 16. Khuyến nghị ưu tiên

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

### 17. Impact estimate

- Không đổi thêm LLM call nếu chỉ thêm post-verification retrieval trong existing code path.
- Mỗi candidate currently may add 1 metadata and 1 vector targeted request, nhưng retrieval branches run concurrently; actual embedding/vector only for vector branch.
- A bounded revised-category fallback adds 0 LLM call and 1 metadata query + potentially 1 embedding/vector query per revised candidate.
- Pre-detection adds 0 extra LLM call but 2 Mongo branches/4 embedding-planned requests budgeted.
- Cross-model verification remains one batched verification call.
- No confirmed impact to embedding write volume; only reads and existing verification.

### 18. Manual web retest plan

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

### 19. Diagnostic steps exact

#### Development flags

Không thay `.env`; chỉ đọc effective file:

```bash
node -e 'for(const k of ["WRITING_KNOWLEDGE_FIRST_ENABLED","WRITING_PRE_KEYWORD_ENABLED","WRITING_PRE_VECTOR_ENABLED","AI_WRITING_CROSS_MODEL_ENABLED","WRITING_SECONDARY_DETECTION_ENABLED"])console.log(k+"="+(process.env[k]??"<unset>"))'
```

Sau đó restart Next.js nếu `.env.local` thay đổi.

#### Log extraction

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

#### Read-only MongoDB diagnostic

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

### 20. Validation đã chạy

- `npm run typecheck`: PASS
- `npm run test:writing`: PASS, 191/191
- `.env.local` flag: `WRITING_KNOWLEDGE_FIRST_ENABLED=true`, `WRITING_PRE_KEYWORD_ENABLED=true`, `WRITING_PRE_VECTOR_ENABLED=true`, `AI_WRITING_CROSS_MODEL_ENABLED=true`, `WRITING_SECONDARY_DETECTION_ENABLED=true`
- Không chạy live AI.
- Không sửa MongoDB.
- Không thay ENV.
- Không tạo commit/push.

### 21. Câu trả lời cuối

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

---

<a id="source-knowledge-first-kf02b-implementation-md"></a>

## Triển khai Knowledge-first KF-02B — Keyword Retrieval Capability

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF02B-IMPLEMENTATION.md`


Ngày triển khai: 2026-12-05

Phạm vi: chỉ triển khai KF-02B. Không tích hợp retrieval vào `assessWriting`, không thay đổi Detection/Verification, không triển khai KF-03–KF-08.

### Tóm tắt thực thi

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

### KF-02B.01 — Candidate selection bias

**Thay đổi:** document-first retrieval giờ chạy hai metadata pipelines song song:

1. keyword candidates bằng optional `keywordTokens`
2. broad metadata candidates bằng approved/language query

Không áp dụng approval recency trước relevance.

Broad metadata sort vẫn sort `approvedAt` descending vì fallback candidate retrieval, nhưng final ranking tính relevance trước rồi mới CEFR. Keyword candidates có thể vượt older broad 20-candidate window.

Implementation: [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts)

- document-first API: gần [rule-search.ts:1070](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts:1070)
- `Promise.allSettled` broad/keyword: gần [rule-search.ts:1180](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts:1180)

---

### KF-02B.02 — Keyword normalization

**Exported functions:**

- `normalizeWritingKeywords`
- `buildWritingKeywordTokens`
- `buildWritingKeywordPhrases`

Implementation nằm trong [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts).

#### Algorithm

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

#### Exact matching

Ranking dùng normalized rule content:

- exact token intersection
- exact 2–3 phrase intersection
- không dùng `includes()` trên raw substring

Token matches được cộng 2 điểm.

Exact phrase matches được cộng 6 điểm.

---

### KF-02B.03 — Optional keyword fields and ingestion compatibility

**WritingRule optional fields:**

```ts
keywordTokens?: string[];
keywordPhrases?: string[];
```

Được khai báo trong [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts).

#### Approval compatibility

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

#### Backfill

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

### KF-02B.04 — MongoDB query strategy

#### Broad fallback query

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

#### Keyword query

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

#### Boundaries

- approved rules only
- strict language filter
- no CEFR filter
- no detector category/errorCode/quote/replacement/explanation dependency
- no regex in Mongo
- no full application-side collection loading
- max 20 broad candidates
- max 20 keyword candidates
- metadata timeout 3.000 ms by default

#### Existing rules

Rules không có `keywordTokens` still matched by broad metadata fallback.

#### Index requirements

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

#### Execution plan

Không có suitable Atlas execution environment trong audit session. Vì vậy không có `explain("executionStats")` evidence.

The feature remains enabled with bounded `$in` and fallback in unit-tested code. If real production collection/environment benchmark shows collection scan or timeout for `keywordTokens`, the keyword phase should be feature-gated until an approved index is created.

---

### KF-02B.05 — Ranking and deduplication

#### Merge

Candidates from:

- keyword pipeline
- broad metadata pipeline

are merged in a map keyed by `entryId`.

Nếu cùng entryId có nhiều versions:

- keep highest valid version
- malformed/lower version candidates không replace valid candidate

#### Final ranking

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

### KF-02B.06 — Payload and resources

#### Budget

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

#### Serialized payload

Payload size is measured after:

- limiting examples
- constructing the actual `WritingRuleReference`
- `JSON.stringify(item).length`

Actual JSON overhead is included.

Rule text is never partially truncated. Payload builder skips an item that would exceed budget instead of truncating title/ruleVi meaning.

#### Future shared resources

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

### Error handling

#### Keyword failure

Nếu keyword pipeline reject nhưng broad pipeline:

- success: fallback candidates returned
- success but empty and broad success: `empty`
- reject: if no keyword candidates and broad reject: `unavailable`

#### Broad failure

Nếu broad reject nhưng keyword success có candidate: keyword result is preserved.

Nếu both reject: `unavailable`.

Retrieval failures không block future assessment.

Trong development-only logs chỉ ghi counts/status/duration/requestId/language/level. Không log student text or API keys.

---

### Tests đã thêm hoặc cập nhật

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

### Validation results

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

### Remaining limitations

1. Existing rules without optional keyword fields do not receive keyword candidate selection until a backfill or future re-approval.
2. Broad metadata fallback remains recency-sorted and limited before local ranking.
3. No phrase index is created.
4. No production `explain("executionStats")`.
5. Keyword matching does not prove grammatical applicability.
6. Pre-detection retrieval is not called in `assessWriting`.
7. No total retrieval deadline or vector budget yet.
8. No automatic index migration.

---

### Requirements for KF-03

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

### Kết luận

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

## Phần tiếp nối — KF-02C Retrieval Hardening

Ngày kiểm tra: 2026-12-05

Phạm vi: hardening keyword retrieval, read-only Knowledge Base audit, reusable deterministic backfill script và regression tests. Không triển khai KF-03–KF-08.

### KF-02C.01 — Knowledge Metadata Coverage Audit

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

### KF-02C.02 — Deterministic backfill

**File added:** [scripts/backfill-writing-keywords.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/scripts/backfill-writing-keywords.ts)

#### Reusable functions

- `parseBackfillOptions`
- `buildBackfillKeywords`
- `runWritingKeywordBackfill`

Script reuse exact exported keyword generators:

- `buildWritingKeywordTokens`
- `buildWritingKeywordPhrases`

from [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts).

#### Safety behavior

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

#### Commands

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

#### Reported counters

- `processed`
- `unchanged`
- `updated`
- `skipped`
- `conflicted`
- `failed`

No apply mode was executed.

### KF-02C.03 — Candidate selection hardening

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

### KF-02C.04 — Ranking improvements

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

### KF-02C.05 — MongoDB index and explain audit

Read-only explain plan results:

#### Broad metadata plan

```text
winningPlan: PROJECTION_SIMPLE
totalDocsExamined: 119
totalKeysExamined: 0
nReturned: 8
executionTimeMillis: 0
```

The broad explain found no relevant index for the match and examined 119 collection documents.

#### Keyword plan

```text
totalDocsExamined: 119
totalKeysExamined: 0
nReturned: 0
executionTimeMillis: 0
```

No keyword field exists in current records, but the plan confirms the `$match` path currently has no keyword index.

#### Proposed index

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

### KF-02C.06 — Regression tests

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

### Validation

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

### Remaining blockers

- All 8 approved rules lack normalized keyword metadata.
- French approved Writing-rule coverage is 0.
- No keyword compound/multikey index exists.
- Execution plan evidence confirms no keyword index and a collection-wide/document scan.
- Dry-run apply cannot be considered complete until approval for backfill.

### Readiness for KF-03

KF-03 remains blocked until:

1. keyword backfill is approved and applied
2. keyword index is approved and created
3. explain plan shows bounded IXSCAN behavior
4. adaptive retrieval budget is approved
5. pre-detection integration is explicitly approved

Vector retrieval must remain disabled because it is outside KF-02C scope.

---

<a id="source-knowledge-first-kf02c-final-acceptance-md"></a>

## KF-02C — Final Operational Acceptance

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF02C-FINAL-ACCEPTANCE.md`


Ngày: 2026-12-05

Phạm vi: hoàn tất execution của KF-02C trên database được chỉ định. Không implement KF-03, không thay đổi `assessWriting`, Detection hoặc Verification.

### 1. Kết quả backfill thực tế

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

### 2. Before/after keyword coverage

#### Before

- keywordTokens coverage: 0/8
- keywordPhrases coverage: 0/8

#### After

- approved Writing rules: 8
- English: 8
- French: 0
- keywordTokens coverage: 8/8
- keywordPhrases coverage: 8/8

### 3. Content và embedding preservation evidence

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

### 4. Idempotency verification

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

### 5. Index creation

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

### 6. Actual retrieval pipeline execution plans

The plans below match the pipeline shape used in `retrieveWritingKnowledgeContext`.

#### Broad metadata pipeline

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

#### Keyword pipeline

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

#### Cost assessment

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

### 7. Controlled live retrieval test

Gate status:

- enabled only in the controlled test process
- not permanently modified in `.env`
- not enabled in application/production configuration

`globalThis.fetch` was overridden to fail if called.

`fetchCalls: 0`.

No LLM request or embedding request occurred.

#### English controlled tests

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

#### French controlled test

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

#### Bounds

Observed:

- max returned rules: 8
- payload: 4454 chars
- default payload limit: 8000 chars
- max examples per rule: 2
- vector query count: 0
- fetch calls: 0

No student writing was persisted.

### 8. Final validation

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

### 9. Remaining limitations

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

### 10. Readiness decision for KF-03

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

---

<a id="source-knowledge-first-kf02c-operational-acceptance-md"></a>

## KF-02C — Operational Acceptance

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF02C-OPERATIONAL-ACCEPTANCE.md`


Ngày: 2026-12-05

Phạm vi: read-only acceptance của KF-02C. Không chạy `--apply`, không tạo hoặc xóa index, không kích hoạt `WRITING_PRE_KEYWORD_ENABLED`, không tích hợp retrieval vào `assessWriting`.

### Trạng thái tổng quan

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

### Task 1 — Backfill Safety Validation

#### 1.1. Dry-run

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

#### 1.2. So sánh keyword generation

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

#### 1.3. Approval filtering

Script filter:

```ts
{
  kind: "writing_rule",
  approvedAt: { $type: "date" }
}
```

Chỉ approved Writing rules được query.

#### 1.4. Preserved fields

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

#### 1.5. Concurrent update protection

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

#### 1.6. Retry behavior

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

#### 1.7. LLM and embedding calls

- không gọi `generateJSON`
- không import embedding API
- không gọi `createWritingEmbedding`
- chỉ đọc rule content và ghi hai keyword arrays trong apply mode

---

### Task 2 — MongoDB Index Review

#### Baseline database

Read-only audit xác nhận:

- approved Writing rules: 8
- English: 8
- French: 0
- keyword metadata: 0/8
- ready embeddings: 8/8
- existing collection indexes: `_id_` only

Không có production index được tạo.

#### Candidate broad metadata index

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

#### Candidate keyword index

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

#### Previously proposed index

```text
{ kind: 1, language: 1, approvedAt: -1, keywordTokens: 1 }
```

Order này kém phù hợp cho `$in` keyword query hơn candidate index vì:

- range/sort field `approvedAt` đứng trước multikey field
- Mongo cannot efficiently select arbitrary token values from that ordering
- candidate index places equality values and `$in` matching field earlier
- keyword index should separate equality and multikey predicates from sort.

#### Multikey behavior

`keywordTokens` array:

- tạo multikey compound index
- mỗi array element uses separate index key
- `$in` can match any normalized token
- index keys potentially increase storage for rules with long keyword arrays
- keyword token cap bounds this growth

#### Reading Dictionary compatibility

Existing reading vocabulary entries:

- không share `keywordTokens`
- có `kind=reading_vocabulary`
- broad/writing compound prefix includes `kind`, nên Writing index không thay Reading Dictionary query behavior
- không modify Atlas vector index
- không drop existing reading indexes

#### Ranking sorting cost

Keyword candidate pipeline:

1. `$match`
2. `$set` intersection count
3. `$sort` relevance/approvedAt
4. `$limit`

Sort is database-side memory-bounded by 20 candidate limit but candidate set before limit can be larger than 20; Mongo sorting needs bounded candidate pipeline resources.

Application-side weighted ranking is currently applied after the database pipeline. This can reshape candidate order but cannot restore candidates excluded by `$limit`.

#### Minimum necessary indexes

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

### Task 3 — Ranking Consistency

#### Database-side ranking

Database pipeline ranks candidates by:

```text
keyword intersection count descending
approvedAt descending
_id ascending
```

It does not rank phrases.

#### Application-side ranking

Application ranking currently:

1. normalized exact token score
2. normalized exact 2–3 word phrase score
3. CEFR tie-break
4. version
5. `_id`

Token weight 2, phrase weight 6, common function words 0.25.

#### Exclusion limitation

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

#### Required KF-04 solution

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

### Task 4 — Operational Acceptance Plan

#### 1. Dry-run backfill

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

#### 2. Approved backfill execution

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

#### 3. Post-backfill coverage audit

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

#### 4. Idempotency verification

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

#### 5. Approved index creation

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

#### 6. Execution-plan verification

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

#### 7. Keyword feature gate activation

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

#### 8. Live retrieval testing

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

### Hard Acceptance Conditions

KF-02C operational acceptance is **conditionally accepted only for read-only validation**.

Database writes and index creation require explicit approval.

Do not enable keyword production retrieval until:

- backfill resume behavior is fixed or no-resume operation is accepted
- keyword coverage audit passes
- at least broad index decision is based on explain
- keyword index or feature gate blocker is resolved
- ranking consistency limitation is accepted for KF-04
- 105 tests remain passing

### Regression Preservation

No source behavior was changed during operational acceptance.

Validated baseline:

- existing 105 tests pass
- LC-01, LC-02 and LC-03 remain covered
- issue-based retrieval remains unchanged
- no student writing embedding persistence
- no LLM or embedding call introduced

### Remaining Recommended Fix Before Apply

Hardening `--resume` is recommended before apply:

- maintain cursor only for successful or unchanged records
- record conflicts/failures in a retry file
- add `--retry=<file>` support or rerun full batch
- do not advance checkpoint past conflicted/failed records

This is a robustness issue in operational tooling, not an ask to modify production assessment behavior.

---

<a id="source-knowledge-first-kf03-implementation-md"></a>

## KF-03 — Adaptive Vector Retrieval

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF03-IMPLEMENTATION.md`


Ngày: 2026-12-05

Phạm vi: implement adaptive pre-detection vector retrieval foundation, shared retrieval budget, and hybrid candidate merge. Không tích hợp `assessWriting`, không thay đổi Detection/Verification, không implement KF-04–KF-08.

### Tổng quan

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

### KF-03.01 — Shared retrieval budget

**Files:**

- [lib/writing/rule-search.ts](/Users/phamthanh/Desktop/Project/learn-french/alice-teaching-land/lib/writing/rule-search.ts)

**Types/functions:**

- `WritingRetrievalBudget`
- `DEFAULT_WRITING_PRE_DETECTION_BUDGET`
- `WritingRetrievalBudgetState`
- `createWritingRetrievalBudgetState`
- `reserveWritingRetrievalOperation`
- `releaseWritingRetrievalOperation`

#### Default budget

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

#### Runtime enforcement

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

### KF-03.02 — Adaptive query planning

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

### KF-03.03 — Pre-detection embedding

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

### KF-03.04 — Category-independent vector retrieval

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

#### Atlas index compatibility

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


### KF-03.05 — Hybrid merge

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

#### Existing ranking inconsistency

Mongo-side keyword candidate ranking currently uses token intersection count and approvedAt.

Application-side ranking additionally uses:

- exact phrase matches
- exact token matches
- title/rule/example relevance
- CEFR tie-break

Mongo-side limit can still exclude a highly relevant phrase match. This remains intentionally unaddressed until KF-04.

Vector similarity is retrieval relevance only, not grammatical applicability.

---

### KF-03.06 — Failure and deadline handling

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

#### Feature gate

New gate:

```text
WRITING_PRE_VECTOR_ENABLED=true
```

Default: disabled.

It was enabled only inside controlled test processes.

---

### KF-03.07 — Observability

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

### KF-03.08 — Tests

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

### Controlled live retrieval

Environment:

- Atlas database: `test`
- profile: `writing-v1`
- model: `gemini-embedding-001`
- dimensions: `3072`
- vector gate: enabled only in test process
- embedding requests: 8 total
- maxEmbeddingRequests per context: 1

#### Test cases

1. `I has a book.`
2. `I like eatted apples.`
3. `She enjoys to swim.`
4. `He wants playing football.`
5. `I am interested in learn English.`
6. `I like to eat apples.`
7. One 193-character document containing multiple structures
8. `Hier, elle est allé au marché.`

#### Live result summary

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

#### Resource usage

- total embedding requests: 8
- total LLM calls: 0
- persistent student embedding writes: 0
- no API key or student text was logged

---

### Remaining limitations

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

### Readiness for KF-04

KF-04 should implement complete ranking across the merged channel foundation and should address:

- unified exact phrase/token relevance
- title/example weighting
- database candidate window expansion
- candidate limit after merged ranking
- vector score kept separate
- applicability remains outside ranking

KF-03 implementation is complete and stops before KF-04.

---

<a id="source-knowledge-first-kf04-implementation-md"></a>

## KF-04 — Partial implementation / review patch

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF04-IMPLEMENTATION.md`


Not production accepted. Only rule-search.ts, embedding.ts and writing-rule-search.test.ts changed.

- KF-04.01: optional embedding timeout bounded by remaining deadline; denied Mongo reservations no longer launch queries; vector reservation counts one Mongo operation and one concurrency slot. Driver connection/selection/retries are not cancellable here; strict end-to-end deadline not established.
- KF-04.02: same-version source union, best vector score and query IDs; newer version replaces old evidence.
- KF-04.03: bounded regional lexical queries and phrase-weighted Mongo ranking. Candidate window and common-word noise remain; stored keyword normalization unchanged to avoid migration.
- KF-04.04: initial equal-weight RRF k=60, lexical relevance and CEFR tie-break. Configurable weights and empirical calibration remain.
- KF-04.05: vector query provenance and coverage preference; not a complete region-aware ranking model.
- KF-04.06: lexical evidence threshold, vector threshold inherited, conservative identical-concept/rule deduplication; not applicability. Thresholds experimental; fallback may retain broad candidates on failures.
- KF-04.07: example relevance ordering and exact serialized rule-array size. Separate compact LLM-facing contract remains for completion.
- KF-04.08: skip vector when successful approved-language broad query is empty. No extra database call. No inference from keyword miss.
- KF-04.09: three regression tests added. Full tests blocked by missing tsx/dependencies and missing app routes and lib/mongodb in supplied archive. Typecheck attempted, blocked by missing modules/types. Syntax transpilation checked. No Atlas/Gemini calls, no database writes, no index changes. No benchmark. Existing 111 tests not verified; some broad fallback expectations may need review against new relevance policy.

Next: run full tests in original project, review any failures, validate deadline and provenance with mocks, then controlled live benchmark before KF-05. No changes to assessWriting, detection, verification, ingestion or gates.

---

<a id="source-knowledge-first-kf04-phase2-md"></a>

## KF-04 Phase 2 — candidate patch

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF04-PHASE2.md`


- P2-01: configurable weighted RRF, metadata lexical ranks, default weights 0.5/1/1, K=60; invalid values fall back.
- P2-02: deadline-bounded waits for connection, metadata, vector and embedding. Promise race bounds caller waiting, not driver cancellation. No new retrieval after deadline; underlying connection/driver work may continue. Existing shared connection helper is unchanged (it may attempt legacy index cleanup on cold connect).
- P2-03: lexical focus evidence from validated original chunk offsets, capped at 240; coverage is lexical evidence, not grammatical applicability. Vector query provenance remains separate by prefix.
- P2-04: lexical evidence or stronger vector-only score (0.70 minimum), metadata fallback on partial failures. Threshold is provisional and requires recall benchmark.
- P2-05: optional knowledgeRules compact array without ranking metadata, actual JSON length capped at 8000; existing rules contract retained. Empty/unavailable responses may omit optional compact fields.
- P2-06: compactPayloadChars, coveredFocusIds, filteredCandidateCount on successful retrieval path.
- P2-07: three additional tests, existing assertions unchanged. Syntax transpilation passed; full test command blocked by missing tsx/dependencies. Full typecheck and live benchmark not verified. Expected total 117 tests.

No assess integration, provider changes, new indexes, worker changes, or live API calls. This is a candidate patch, not final acceptance. Deadline cancellation, multi-query ranking quality and threshold calibration remain open.

---

<a id="source-knowledge-first-kf04-phase3-md"></a>

## KF-04 Phase 3 — Retrieval Quality Fix

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF04-PHASE3.md`


### Kết luận

Đã triển khai sửa chất lượng truy hồi ở tầng keyword, relevance filtering và focus provenance. Live benchmark xác nhận B04/B05 tìm được gold rule ở vị trí đầu, Recall@8 giữ nguyên 100%, số rule non-gold giảm từ 56 xuống 3 trên 9 case có gold labels. Chưa thể xem đây là chứng minh grammatical applicability: Gold Standard có 10 case, chỉ 9 case có nhãn; Knowledge Base live chỉ có 8 Writing rules tiếng Anh.

Không thay đổi Detection, Verification, `assessWriting`, dữ liệu Knowledge Base, embedding hiện có, Atlas Vector Search index, feature gate mặc định hoặc retrieval budgets.

### Root cause đã xác minh

1. **Keyword miss do khác biệt morphology và candidate prefilter**
   - Keyword retrieval lập candidate set trong MongoDB trước khi application-side scoring chạy. `$match` cần `keywordTokens` giao với danh sách query tokens; do đó biến thể như `wants`/`want` hoặc `playing`/`play` có thể không đưa rule vào candidate set. DB-side ranking dùng token intersection và phrase intersection; application-side relevance có morphology expansion, phrase evidence và lexical evidence có trọng số khác.
   - B05 có rule tiếng Anh được giải thích chủ yếu bằng tiếng Việt. Exact lexical tokens của câu tiếng Anh không đủ để tìm rule; cần tín hiệu khái niệm dựa trên cấu trúc preposition + verb, không phải thêm từ/câu benchmark vào production.
   - Query terms trước đó có giới hạn và phân bố không bảo đảm giữ thông tin ở giữa/cuối văn bản.
   - Căn cứ source: `retrievalKeywordTerms`, `writingMorphologyForms`, `sampleEvenly`, `keywordPipeline` và `$set.keywordRelevance` trong [rule-search.ts](../lib/writing/rule-search.ts#L1086).

2. **Vector score bị coi như relevance**
   - Trước thay đổi, candidate vector có thể vượt relevance filter chủ yếu nhờ similarity cao, dẫn tới B08/B09 trả đủ 8 rules dù phần lớn ngoài Gold Standard.
   - Similarity không đủ để chứng minh ngữ cảnh lexical hoặc grammatical phù hợp.
   - Căn cứ: filter/fusion hiện tại trong [retrieveWritingKnowledgeContext](../lib/writing/rule-search.ts#L2199).

3. **Query provenance và document focus bị trộn**
   - `wqN` xác định vector query, không phải original chunk. Việc dùng query ID thay cho focus provenance có thể đánh dấu sai chunk hoặc không thể biết chunk nào được hỗ trợ.
   - Căn cứ mapping: `focusTerms`, `lexicalFocusIds` và `getSemanticFocusIds` trong [retrieveWritingKnowledgeContext](../lib/writing/rule-search.ts#L2176).

4. **Rủi ro nhiễu từ token trong ví dụ**
   - Token trong quoted example có thể tạo lexical support dù không xuất hiện như trigger trong mô tả rule. Trường hợp rule giới từ có ví dụ chứa `meet` nhưng văn bản chỉ nói `meet friends` minh họa nguy cơ này.
   - Không có dữ liệu đủ để kết luận toàn bộ Knowledge Base có duplicate nội dung. Không xóa hoặc gộp rule nào.

### Thay đổi theo Change ID

#### KF04-P3-01 — Keyword Retrieval

- Tạo biến thể morphology lúc truy vấn tiếng Anh và tiếng Pháp; không sửa `keywordTokens`, `keywordPhrases` đã lưu và không cần migration/backfill cho thay đổi này.
- Lọc common tokens, chọn đều tối đa 32 token và 60 phrase trên toàn văn bản, giữ thông tin đầu/giữa/cuối; query expansion được giới hạn tối đa 60 dạng.
- Thêm cầu nối khái niệm giới từ có điều kiện giữa ngôn ngữ văn bản và rule. Dạng hiện tại chỉ chấp nhận frame có object viết hoa (hoặc frame infinitive tiếng Pháp), tránh nhầm cấu trúc danh từ thông thường như `about life in a small town`/`of fresh fruit`.
- Bổ sung regression bao gồm `wants`/`want`, sampling văn bản dài, common-token noise, French morphology và frame giới từ.
- Hàm liên quan: `writingMorphologyForms`, `sampleEvenly`, `writingPhrases`, `retrievalKeywordTerms`, `hasPrepositionVerbFrame`.
- Không ghi database. Không yêu cầu backfill theo implementation hiện tại.

#### KF04-P3-02 — Context-aware Relevance Filtering

- Giữ nguyên weighted RRF; raw vector similarity không được cộng trực tiếp với keyword score.
- Giữ semantic retrieval khi thiếu exact lexical match, nhưng vector-only support cho chunk yêu cầu result hạng 1 trong query tập trung, đạt ngưỡng similarity hiện có và cách score tiếp theo ít nhất `0.02`. Ngưỡng similarity hiện có không bị nâng.
- Candidate lexical được xét theo distinct/core token, phrase, concept hoặc exact single-token example evidence. Một broad metadata result duy nhất còn được giữ trong trường hợp fallback tương thích hiện có.
- Vector similarity, lexical score, query rank và channel rank vẫn được lưu riêng trong provenance.

#### KF04-P3-03 — Focus Coverage Mapping

- Tách `queryIds` (`wq1`, `wq2`...), `queryScores`, `queryRanks` khỏi `focusIds` (`chunk:cN`).
- Query document-level không tự phủ tất cả chunks. Lexical focus được tính riêng trên từng original chunk range; vector focus chỉ gán cho chunks gắn với query tập trung có bằng chứng rank/score.
- Offsets và source text không bị sửa. `coveredFocusIds` là dấu hiệu lexical/semantic retrieval, không khẳng định lỗi ngữ pháp.

#### KF04-P3-04 — Redundancy

- Dedup tiếp tục theo `entryId` và phiên bản rule hợp lệ mới nhất; không dedup chỉ vì cùng `errorCode`.
- Không xóa, ghi, gộp hay cập nhật rule trong Knowledge Base. Rule có điều kiện khác nhau vẫn được giữ; regression test xác nhận hai điều kiện cùng `errorCode` không bị nhập nhầm.
- Weighted RRF không đổi. Dữ liệu 8 rule live không đủ để chứng nhận không tồn tại duplicate ngữ nghĩa trên toàn bộ kho.

### Files và hàm liên quan

| File | Hàm/khu vực | Thay đổi |
|---|---|---|
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1086) | `writingMorphologyForms`, `sampleEvenly`, `writingPhrases`, `retrievalKeywordTerms` | Retrieval-time morphology, sampling, phrase/token selection và giảm common-token noise. |
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1171) | `hasPrepositionVerbFrame`, `relevanceTerms`, `relevanceEvidence` | Cross-language concept evidence, quoted-example handling, lexical/phrase/concept evidence và focus matching. |
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1781) | `planWritingAdaptiveQueries` | Giữ query provenance riêng và chuyển original focus IDs qua query deduplication. |
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1934) | `retrieveWritingKnowledgeContext` | Candidate merge, focus mapping, relevance filtering và weighted RRF; không thay đổi trọng số RRF. |
| [tests/writing-rule-search.test.ts](../tests/writing-rule-search.test.ts#L1758) | KF04-P3 tests | Bổ sung 12 test retrieval quality và regression. |
| [scripts/benchmark-writing-retrieval.ts](../scripts/benchmark-writing-retrieval.ts#L50) | benchmark result serialization | Bổ sung Precision@8, per-rule provenance và resource checks vào kết quả. Gold Standard và benchmark sentences không sửa. |

`rule-store.ts` và `preprocess.ts` được rà soát nhưng không cần sửa. Không sửa `assessWriting`, Detection hoặc Verification.

### Benchmark trước/sau

Controlled live run dùng cùng Gold Standard, Atlas/Gemini free-tier configuration và 8 approved English rules. Có 9 case có labels (16 gold identities); B10 không có gold label và không được tính. Mỗi run dùng 11 embedding requests tổng cộng; số request mỗi context không vượt 2. Không gọi assessment/LLM, không persist student text/embeddings, không ghi Knowledge Base.

| Metric | Trước | Sau | Ghi chú |
|---|---:|---:|---|
| Hits@1 | 5/16 | 9/16 | Hits được tính theo gold identities nằm trong top-k qua 9 case. |
| Hits@3 | 13/16 | 14/16 |  |
| Hits@8 | 16/16 | 16/16 | Recall@8 giữ 100%. |
| Macro Precision@8 | 0.222 | 0.928 | Trung bình precision theo case, chia cho số kết quả trả về (tối đa 8). |
| Tổng non-gold rules | 56 | 3 | Trên 9 case có labels. |
| Max latency | 1,117 ms | 1,073 ms | Không vượt deadline 8,000 ms. |
| Average latency | 690 ms | 702 ms | Tăng 12 ms; benchmark nhỏ, dao động mạng đáng kể. |
| Max payload | 4,303 chars | 2,383 chars | Không vượt 8,000 chars. |
| Max MongoDB queries/context | 4 | 4 | Không vượt 6. |
| Embedding requests tổng | 11 | 11 | Không vượt 4/context. |

| Case | Trước | Sau | Focus và candidate filtering sau |
|---|---|---|---|
| B04 | Gold không ở rank 1; 7 non-gold | Gold ở rank 1; 0 non-gold | `chunk:c1`; lọc 7 candidates. Rule `writing:en:auto-648201847cbad9eb3771e8173b2aade009d35b7a83f7ffb74eb599863c4f473f`, version 1, title “Định dạng động từ sau các động từ như want, hope, decide, plan”. |
| B05 | Gold ở vị trí 8; 7 non-gold | Gold ở rank 1; 0 non-gold | `chunk:c1`; lọc 7 candidates. Rule `writing:en:auto-927fefd0e66bc025af2d45f4dcac518c8f7085d63714e7c1b0fa502596bdb390`, version 1, title “Định dạng động từ sau giới từ”. |
| B07 | 4 non-gold; chỉ `chunk:c1`; lọc 0 | 0 non-gold; `chunk:c1`–`chunk:c4`; lọc 4 | Tất cả 4 gold rules được giữ. |
| B08 | 8 rules, 5 non-gold; focus `c1,c3`; lọc 0 | 5 rules, 2 non-gold; focus `c1,c2,c3,c4,c5,c7,c8`; lọc 3 | Chỉ 3/3 gold identities; còn 2 non-gold, không kết luận chúng sai ngữ pháp. |
| B09 | 8 rules, 5 non-gold; focus rỗng; lọc 0 | 4 rules, 1 non-gold; focus `c1,c2,c3,c6`; lọc 4 | 3/3 gold identities; giữ một candidate non-gold. |

Sau benchmark, query-level vector scores giữ riêng với lexicalScore; ví dụ B04 vector similarity `0.816`, lexicalScore `2`, source `keyword+metadata+vector`, rank vector 1. Đây là tín hiệu retrieval, không phải bằng chứng correction đúng.

### Tests và kiểm tra

- `npm run test:writing`: **129/129 PASS**, gồm toàn bộ 117 regression tests baseline và 12 test mới.
- `npx tsc --noEmit`: **PASS**.
- `git diff --check`: **PASS**.
- Live benchmark: Recall@8 100%, max latency 1,073 ms, max payload 2,383 chars, max Mongo queries/context 4, 11 embedding calls tổng.
- Không thay đổi RRF weights, budgets, DB/index, embeddings, feature gate mặc định hay assessment behavior.

### Hạn chế và rủi ro còn lại

1. Database candidate selection vẫn cần exact `keywordTokens` intersection trước khi tính `keywordPhrases`; do đó phrase-only match có thể không lọt vào candidate set. Application-side weighted morphology/phrase scoring và database-side token/phrase intersection ranking vẫn không đồng nhất. KF-04 cần xem xét union candidate selection theo token **hoặc** phrase, nhưng phải đo query plan/selectivity trước; nếu cần lưu metadata/index mới thì cần migration/backfill và approval riêng.
2. Morphology là heuristic, không phải lemmatizer/POS tagger. Inflection bất quy tắc và câu có cấu trúc phức tạp vẫn có thể miss hoặc nhiễu. Frame preposition hiện dựa một phần vào viết hoa/infinitive, nên không bao phủ mọi bare verb/object thông thường.
3. `coveredFocusIds` chứng minh có evidence retrieval tại range, không khẳng định rule áp dụng đúng hoặc có lỗi. B08 vẫn ghi nhận 7/8 chunks, cần đánh giá thêm bằng dữ liệu đa dạng trước khi dùng làm quyết định applicability.
4. Gold Standard sơ bộ, 8 English rules là inventory nhỏ; kết quả không đại diện cho French, nội dung ngoài benchmark, hay kho lớn.
5. Candidate lọc chặt hơn có thể làm giảm recall cho rule chỉ liên quan ngữ nghĩa nhưng không đứng đầu query focus; tiếp tục theo dõi semantic-only test và live benchmark trước khi điều chỉnh ngưỡng.

### Readiness cho KF-05

**Sẵn sàng cho KF-05 ở mức candidate, không phải grammatical applicability.** Các giới hạn hiện tại được giữ; B04/B05 đã cải thiện và B07–B09 giảm non-gold. KF-05 nên định nghĩa cách đánh giá relevance/applicability độc lập, kiểm tra phrase-only query candidate issue và mở rộng benchmark/Gold Standard trước khi thay đổi schema, chỉ mục hoặc threshold. Không nên diễn giải `coveredFocusIds` hoặc similarity score như một quyết định sửa lỗi.

---

<a id="source-knowledge-first-kf05-implementation-md"></a>

## KF-05 — Knowledge-guided Detection Integration

**Tài liệu nguồn:** `KNOWLEDGE-FIRST-KF05-IMPLEMENTATION.md`


Status: implementation patch, pending local acceptance.

- KF05-01: audited assess.ts, detection-contract.ts, rule-search.ts and assessment mocks from supplied archive. Existing detection runs before targeted retrieval and verification.
- KF05-02: assessWriting calls retrieveWritingKnowledgeContext once before detection when enabled, passing original document, language, level, request ID, sentences and chunks.
- KF05-03: conditional instructions treat knowledge as untrusted reference data, preserve independent detection, context and output contract.
- KF05-04: allowlisted compact fields only, same language, at most eight rules and two examples per rule, serialized array <= 8000 characters. No automatic feedback references.
- KF05-05: empty/unavailable/throw fallback to original instructions and payload. Existing retrieval deadline is reused; no additional cancellation mechanism.
- KF05-06: WRITING_KNOWLEDGE_FIRST_ENABLED=true opt-in; absent/false retains legacy behavior. Existing keyword/vector gates unchanged.
- KF05-07: six new mock tests for gate, ordering, original offsets, references, fallback and payload limits. Syntax transpilation passed for all three TS files. Full suite attempted but blocked by missing tsx/dependencies in archive. Full typecheck and live assessment pending.

No changes to verification, targeted retrieval, schema, worker, embedding model, index, or environment files. Existing post-detection retrieval remains separate and can add additional requests beyond the pre-detection budget. Two logical LLM calls maximum remain unchanged; gateway retries/fallback may make additional HTTP calls. No live DB/API calls performed here.

Acceptance: run npx tsc --noEmit, npm run test:writing (expected 135 tests if baseline 129), git diff --check. Then enable all three gates locally and compare clean/error/multi-error/long/French cases with gate off. Review latency, token usage, exact anchors and contextual correctness. Do not enable production until accepted.
