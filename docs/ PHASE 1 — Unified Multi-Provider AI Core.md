# PHASE 1 — Unified Multi-Provider AI Core
## 1. Mục tiêu và lịch sử thiết kế

AI Core dùng chung cho Reading Dictionary, Chatbot, Reading Assessment và Writing Assessment. Không để từng module tự gọi HTTP provider hoặc chứa API key. Groq ưu tiên, Gemini fallback, OpenAI bị chặn trong phiên bản hiện tại; mục tiêu không phát sinh phí API. Phase 1 không bao gồm nghiệp vụ chatbot/assessment, embedding hay vector search.

- Pilot V1: một endpoint OpenAI-compatible dùng `AI_BASE_URL`, `AI_API_KEY`, `AI_DICTIONARY_MODEL`.
- V2: 8 file infrastructure (`core/gateway`, `config`, `types`, `registry`, `router` và `providers/groq.provider`, `gemini.provider`, `transport`). Hỗ trợ nhiều provider và fallback.
- V3: người dùng cung cấp `provider.ts` Chín Rồng và yêu cầu thống nhất cấu trúc. Gộp infrastructure thành ba file. V4 tiếp tục dùng nguyên ba file này.

## 2. Những gì kế thừa từ Chín Rồng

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

## 3. Kiến trúc và file map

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

## 4. Contracts thực tế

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

## 5. Configuration chính thức V3/V4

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

### 5.1 Thứ tự cấu hình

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

## 6. HTTP transport và provider-specific contract

### 6.1 requestJSON

POST JSON; `cache: 'no-store'`, `redirect: 'error'`, `AbortSignal.timeout(timeoutMs)`. Lỗi HTTP thành `AI_HTTP_<status>`, retryable chỉ khi >=500 hoặc 408; parse Retry-After; hủy response body lỗi. Network/timeout thành `AI_NETWORK_OR_TIMEOUT`, retryable true. JSON parse lỗi thành `AI_INVALID_RESPONSE`. Không trả raw response hoặc header secret ra client. Đây là code thực tế, chưa có circuit breaker hoặc global rate limiter.

### 6.2 Groq

Endpoint `https://api.groq.com/openai/v1/chat/completions`, Bearer token. Gửi model, system message, user message là JSON.stringify(data). JSON mode dùng `response_format: { type: 'json_object' }`; max_completion_tokens từ config. Model bắt đầu `openai/gpt-oss-` thêm `reasoning_effort: 'low'` và `include_reasoning: false`. Đọc `choices[0].message.content` và `usage.prompt_tokens/completion_tokens/total_tokens`. Tham số đã test mock; khả năng hỗ trợ model thực tế chưa xác minh ở lần này.

### 6.3 Gemini

Endpoint `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, header `x-goog-api-key`. Loại tiền tố `models/` rồi encode model. Body `systemInstruction.parts`, `contents` role user với JSON.stringify(data), `generationConfig` gồm maxOutputTokens và responseMimeType application/json khi cần. Đọc candidate đầu tiên, nối text parts không phải thought; usage từ `usageMetadata.promptTokenCount/candidatesTokenCount/totalTokenCount`.

### 6.4 Output validation

Content phải là string khác rỗng và tối đa 32000 ký tự. JSON mode parse content rồi gọi validator của module trước khi trả thành công. Usage chỉ chấp nhận cả ba số hữu hạn không âm; thiếu thì null. Không xác minh chân lý ngữ nghĩa từ JSON hợp lệ; giáo viên vẫn kiểm duyệt.

## 7. Fallback và retry

- Tổng deadline được tạo sau readConfig; chia thời gian còn lại cho số provider còn lại để dành cơ hội fallback. Không bao gồm DB/WiktAPI ở ngoài provider.
- Mỗi attempt có timeout không vượt deadline của provider và request timeout.
- HTTP 429 không retry ngay, chuyển sang provider tiếp theo.
- Lỗi retryable: tối đa `maxRetries`; retry delay do Retry-After hoặc `min(2000, 200*2**attempt)`.
- Nếu delay >2000ms hoặc không đủ thời gian thì bỏ retry.
- JSON lỗi, schema lỗi, HTTP lỗi không retryable: chuyển provider.
- Nếu một provider thành công, không gọi provider còn lại.
- Nếu hết cả route: trả `AI_RATE_LIMITED` nếu từng thấy 429 (kể cả khi lỗi cuối không phải 429), nếu không thì `AI_DEADLINE_EXCEEDED` khi quá deadline hoặc `AI_ALL_PROVIDERS_FAILED`.
- Console log chỉ metadata provider, model/outcome/attempt; không ghi key hoặc payload trong core. Chưa có lưu audit hoặc usage ledger; token của attempt thất bại không được cộng vào result.

## 8. Kiểm thử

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

## 9. Migration và rollback

- Nếu từ V2: thêm 3 file, sửa import `suggest.ts` và route suggest, tìm import cũ `rg 'lib/ai/(core|providers)'`, chỉ xóa thư mục cũ sau khi không còn consumer.
- Nếu từ V1: bỏ biến AI_BASE_URL/AI_API_KEY/AI_DICTIONARY_MODEL sau khi chắc chắn không còn module dùng.
- Nếu đã dùng V3: V4 không đổi core/env. Không cần cài V1/V2 nữa.
- Merge env, không ghi đè MongoDB/auth/R2. Chạy `npx tsc --noEmit`, lint theo repo, build và dev.
- Rollback qua Git branch/commit; tắt `AI_ENABLED=false` để chặn LLM nhưng không mặc định chặn lookup/approved knowledge vì các route có thể trả dữ liệu trước khi gọi core.

## 10. Điều kiện bàn giao và giới hạn

Đã có nền tảng nhiều provider trong một file. Chưa có cross-validation/consensus, embeddings, persistent queue, global quotas, persistent usage/audit, OpenAI adapter hoặc fine-tuning. Các module tương lai phải gọi shared interface, quản lý prompt/rubric riêng. Không dùng kết quả AI như dữ liệu đã xác nhận. Phase 4 không cần refactor core; chỉ liên kết tri thức đã duyệt với phiên bản bài.
