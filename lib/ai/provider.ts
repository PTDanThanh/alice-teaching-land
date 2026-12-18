
import "server-only";

import { writingResponseSchema, parseWritingJSON } from "./writing-json";
import { readConfig } from "./config";

import {
  AIError,
  type AITask,
  type AIRequest,
  type AIResult,
  type ProviderId,
  type TokenUsage,
} from "./types";

// =============================================================
// 1. PROVIDER TYPES
// =============================================================

type Dependencies = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

type ProviderConfig = {
  id: ProviderId;
  key: string;
  model: string;
};

// [MỚI] Cấu trúc response từ Groq.
type GroqResponse = {
  choices?: Array<{
    finish_reason?: string | null;

    message?: {
      content?: string;
    };
  }>;

  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

// [MỚI] Cấu trúc từng phần nội dung Gemini.
type GeminiPart = {
  text?: string;
  thought?: boolean;
};

// [MỚI] Cấu trúc response từ Gemini.
type GeminiResponse = {
  candidates?: Array<{
    finishReason?: string;

    content?: {
      parts?: GeminiPart[];
    };
  }>;

  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
};

// =============================================================
// 2. WAIT HELPER
// =============================================================

function safeFinishReason(value: unknown) {
  return typeof value === "string" && /^(stop|length|content_filter|tool_calls|STOP|MAX_TOKENS|SAFETY|RECITATION|OTHER|FINISH_REASON_UNSPECIFIED)$/.test(value) ? value : null;
}

function jsonParseOffset(error: unknown) {
  const match = error instanceof SyntaxError ? /\bposition (\d+)\b/.exec(error.message) : null;
  return match ? Number(match[1]) : null;
}

const wait = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

// =============================================================
// 3. RETRY-AFTER PARSER
// =============================================================

// Chuyển Retry-After header thành milliseconds.
export function parseRetryAfter(
  value: string | null
): number | null {

  if (!value?.trim()) {
    return null;
  }

  const seconds = Number(value);

  if (
    Number.isFinite(seconds) &&
    seconds >= 0
  ) {
    return seconds * 1000;
  }

  const date = Date.parse(value);

  return Number.isFinite(date)
    ? Math.max(0, date - Date.now())
    : null;
}

// =============================================================
// 4. TOKEN USAGE NORMALIZATION
// =============================================================

// Chuẩn hóa token usage giữa các provider.
function usage(
  input: unknown,
  output: unknown,
  total: unknown
): TokenUsage | null {

  if (
    ![input, output, total].every(
      value =>
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0
    )
  ) {
    return null;
  }

  return {
    promptTokens: input as number,

    completionTokens: output as number,

    totalTokens: total as number,
  };
}

// =============================================================
// 5. SAFE VALIDATION LOGGING
// =============================================================

// [MỚI] Chỉ ghi những mã lỗi validation đã biết.
// Không ghi API key, prompt hoặc nội dung bài đọc.
function getValidationReason(
  error: unknown,
): string | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }

  const writingReasons: Record<string, string> = {
    "Invalid Writing detection envelope":
      "INVALID_WRITING_DETECTION_ENVELOPE",

    "Invalid Writing verification envelope":
      "INVALID_WRITING_VERIFICATION_ENVELOPE",
  };

  if (/^LFA_EXPLANATION_REPAIR_[A-Z_]+$/.test(error.message)) {
    return error.message;
  }

  if (
    Object.prototype.hasOwnProperty.call(
      writingReasons,
      error.message,
    )
  ) {
    return writingReasons[error.message];
  }

  const allowedPattern =
    /^(?:INVALID_SUGGESTION_FIELD:(?:lemma|meaningVi|partOfSpeechVi|ipa|example)|INVALID_SUGGESTION|INVALID_CANDIDATE|INCOMPLETE_VOCABULARY_ENRICHMENT)$/;

  return allowedPattern.test(error.message)
    ? error.message
    : undefined;
}

// =============================================================
// 6. CREATE UNIFIED AI PROVIDER
// =============================================================

export function createAIProvider(
  dependencies: Dependencies = {}
) {

  // Dependency Injection phục vụ automated testing.
  const fetchImpl =
    dependencies.fetchImpl ?? fetch;

  const sleep =
    dependencies.sleep ?? wait;

  // ===========================================================
  // 7. GENERIC HTTP REQUEST
  // ===========================================================

  // [SỬA] Sử dụng Generic Type thay cho Promise<any>.
  async function requestJSON<T>(
    url: string,
    headers: Record<string, string>,
    body: unknown,
    timeoutMs: number,
    diagnostic?: Record<string, unknown>
  ): Promise<T> {

    try {

      const res = await fetchImpl(url, {
        method: "POST",

        headers: {
          ...headers,
          "Content-Type": "application/json",
        },

        body: JSON.stringify(body),

        cache: "no-store",

        redirect: "error",

        signal: AbortSignal.timeout(timeoutMs),
      });

      // -------------------------------------------------------
      // XỬ LÝ LỖI HTTP
      // -------------------------------------------------------

      if (!res.ok) {

        const delay = parseRetryAfter(
          res.headers.get("retry-after")
        );

        if (res.status === 429 && diagnostic) {
          const quota: Record<string, unknown> = { httpStatus: 429, source: "provider", retryAfterMs: delay };
          for (const name of ["limit-requests", "limit-tokens", "remaining-requests", "remaining-tokens", "reset-requests", "reset-tokens"]) {
            const value = res.headers.get(`x-ratelimit-${name}`);
            if (value && /^(?:\d+|(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+)$/.test(value) && value.length <= 64) quota[name] = value;
          }
          quota.limitType = quota["remaining-tokens"] === "0" && quota["remaining-requests"] !== "0" ? "tokens_exhausted" : quota["remaining-requests"] === "0" && quota["remaining-tokens"] !== "0" ? "requests_exhausted" : "unknown";
          diagnostic.quota = quota;
        }
        void res.body?.cancel().catch(() => { });

        throw new AIError(
          `AI_HTTP_${res.status}`,

          res.status >= 500 ||
          res.status === 408,

          delay
        );
      }

      // -------------------------------------------------------
      // PHẢN HỒI JSON
      // -------------------------------------------------------

      try {

        // [SỬA] Trả về kiểu dữ liệu tương ứng với provider.
        return (await res.json()) as T;

      } catch {

        throw new AIError(
          "AI_INVALID_RESPONSE"
        );
      }

    } catch (error) {

      if (error instanceof AIError) {
        throw error;
      }

      throw new AIError(
        "AI_NETWORK_OR_TIMEOUT",
        true
      );
    }
  }

  // ===========================================================
  // 8. GENERATE CONTENT
  // ===========================================================

  async function generate(
    config: ProviderConfig,
    r: AIRequest,
    json: boolean,
    diagnostic: Record<string, unknown>,
    writingStructured = false
  ) {

    let content: unknown;

    let tokens: TokenUsage | null;

    const {
      id,
      key,
      model,
    } = config;

    // =========================================================
    // 8.1. GROQ PROVIDER
    // =========================================================

    if (id === "groq") {

      // [SỬA] Chỉ định response type của Groq.
      const response =
        await requestJSON<GroqResponse>(

          "https://api.groq.com/openai/v1/chat/completions",

          {
            Authorization: `Bearer ${key}`,
          },

          {
            model,

            messages: [
              {
                role: "system",
                content: r.system,
              },
              {
                role: "user",
                content: JSON.stringify(r.data),
              },
            ],

            ...(json
              ? {
                response_format: {
                  type: "json_object",
                },
              }
              : {}),

            max_completion_tokens: r.maxTokens,

            // [STAB-002C] Optional temperature.
            ...(r.inference?.temperature !== undefined
              ? {
                temperature: r.inference.temperature,
              }
              : {}),

            // [STAB-002C] Configurable GPT-OSS reasoning.
            ...(model.startsWith("openai/gpt-oss-")
              ? {
                reasoning_effort:
                  r.inference?.reasoningEffort ?? "low",

                include_reasoning: false,
              }
              : {}),
          },

          r.timeoutMs, diagnostic
        );

      const choice = response?.choices?.[0];
      diagnostic.finishReason = safeFinishReason(choice?.finish_reason);
      diagnostic.responseChars = typeof choice?.message?.content === "string" ? choice.message.content.length : null;

      if (choice?.finish_reason === "length") {
        throw new AIError(
          "AI_OUTPUT_TRUNCATED",
          false,
        );
      }

      if (choice?.finish_reason === "content_filter") {
        throw new AIError(
          "AI_CONTENT_BLOCKED",
          false,
        );
      }

      content = choice?.message?.content;

      tokens = usage(

        response?.usage?.prompt_tokens,

        response?.usage?.completion_tokens,

        response?.usage?.total_tokens
      );

      // =========================================================
      // 8.2. GEMINI PROVIDER
      // =========================================================

    } else if (id === "gemini") {

      const normalizedModel = model.replace(
        /^models\//,
        ""
      );

      // [SỬA] Chỉ định response type của Gemini.
      const response =
        await requestJSON<GeminiResponse>(

          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(normalizedModel)}:generateContent`,

          {
            "x-goog-api-key": key,
          },

          {
            systemInstruction: {
              parts: [
                {
                  text: r.system,
                },
              ],
            },

            contents: [
              {
                role: "user",

                parts: [
                  {
                    text: JSON.stringify(r.data),
                  },
                ],
              },
            ],

            generationConfig: {
              ...(r.inference?.temperature !== undefined ? { temperature: r.inference.temperature } : {}),

              ...(json
                ? {
                  responseMimeType:
                    "application/json",
                  ...(writingStructured ? { responseSchema: writingResponseSchema(!!r.data && typeof r.data === "object" && Object.hasOwn(r.data, "draft")) } : {}),
                }
                : {}),

              maxOutputTokens:
                r.maxTokens,
            },
          },

          r.timeoutMs, diagnostic
        );
      const candidate = response?.candidates?.[0];
      diagnostic.finishReason = safeFinishReason(candidate?.finishReason);
      diagnostic.responseChars = Array.isArray(candidate?.content?.parts)
        ? candidate.content.parts.reduce((sum, part) => sum + (!part?.thought && typeof part?.text === "string" ? part.text.length : 0), 0)
        : null;

      if (candidate?.finishReason === "MAX_TOKENS") {
        throw new AIError(
          "AI_OUTPUT_TRUNCATED",
          false,
        );
      }

      if (
        candidate?.finishReason === "SAFETY" ||
        candidate?.finishReason === "RECITATION"
      ) {
        throw new AIError(
          "AI_CONTENT_BLOCKED",
          false,
        );
      }

      const parts = candidate?.content?.parts;

      if (!Array.isArray(parts)) {

        throw new AIError(
          "AI_INVALID_RESPONSE"
        );
      }

      // [SỬA] Loại bỏ cả hai vị trí p: any.
      // Chỉ lấy nội dung text, bỏ qua reasoning/thought.
      content = parts
        .filter(
          (part): part is GeminiPart & {
            text: string;
          } =>
            !!part &&
            !part.thought &&
            typeof part.text === "string"
        )
        .map(part => part.text)
        .join("");

      tokens = usage(

        response?.usageMetadata
          ?.promptTokenCount,

        response?.usageMetadata
          ?.candidatesTokenCount,

        response?.usageMetadata
          ?.totalTokenCount
      );

      // =========================================================
      // 8.3. DISABLED PROVIDERS
      // =========================================================

    } else {

      throw new AIError(
        "AI_PAID_PROVIDER_DISABLED"
      );
    }

    // =========================================================
    // 8.4. RESPONSE VALIDATION
    // =========================================================

    diagnostic.responseChars = typeof content === "string" ? content.length : null;
    diagnostic.usage = tokens;
    if (
      typeof content !== "string" ||
      !content.trim() ||
      content.length > 32000
    ) {

      throw new AIError(
        "AI_INVALID_RESPONSE"
      );
    }

    // Trả về text nếu module không yêu cầu JSON.
    if (!json) {

      return {
        raw: content.trim(),
        usage: tokens,
      };
    }

    // Phân tích JSON do AI trả về.
    try {
      if (writingStructured && id === "gemini") {
        const parsed = parseWritingJSON(content);
        diagnostic.jsonParseMode = parsed.mode;
        return { raw: parsed.raw, usage: tokens };
      }

      return {
        raw: JSON.parse(content) as unknown,

        usage: tokens,
      };

    } catch (error) {
      diagnostic.parseOffset = jsonParseOffset(error);

      throw new AIError(
        "AI_INVALID_JSON"
      );
    }
  }

  // ===========================================================
  // 9. GENERATE WITH FALLBACK
  // ===========================================================

  async function generateWithFallback<T>(
    task: AITask,

    system: string,

    data: unknown,

    validate: (raw: unknown) => T,

    json = true,

    env = process.env,
    onDiagnostic?: (event: Record<string, unknown>) => void

  ): Promise<AIResult<T>> {

    const cfg = readConfig(
      task,
      env
    );

    // Tổng thời gian tối đa của toàn bộ pipeline.
    const deadline =
      Date.now() + cfg.totalTimeoutMs;

    let limited = false;
    let retryAfterMs: number | null = null;
    let terminalProviderErrorCode: string | null = null;

    // ---------------------------------------------------------
    // 9.1. PROVIDER LOOP
    // ---------------------------------------------------------

    for (
      let i = 0;
      i < cfg.providers.length;
      i++
    ) {

      const p = cfg.providers[i];

      // Phân bổ thời gian cho các provider còn lại.
      const providerDeadline =
        Date.now() +

        Math.max(
          0,

          Math.floor(
            (deadline - Date.now()) /
            (cfg.providers.length - i)
          )
        );

      // -------------------------------------------------------
      // 9.2. RETRY LOOP
      // -------------------------------------------------------

      for (
        let attempt = 0;
        attempt <= cfg.maxRetries;
        attempt++
      ) {

        const remaining =

          Math.min(
            deadline,
            providerDeadline
          ) - Date.now();

        if (remaining <= 0) {
          break;
        }

        const startedAt = Date.now();
        const maxTokens = cfg.providerMaxTokens[p.id] ?? cfg.maxTokens;
        const diagnostic: Record<string, unknown> = { maxOutputTokens: maxTokens, systemChars: system.length, dataChars: JSON.stringify(data)?.length ?? 0 };
        const report = (code: string, usage?: TokenUsage | null) => {
          if (task !== "writing-assessment") return;
          try { onDiagnostic?.({stage: "provider-attempt", provider: p.id, model: p.model, code, attempt: attempt + 1, ...diagnostic, usage: usage ?? diagnostic.usage ?? null}); } catch { /* observational only */ }
        };
        try {
          const result = await generate(

            p,

            {
              system,

              data,

              timeoutMs: Math.min(
                cfg.timeoutMs,
                remaining
              ),

              maxTokens:
                maxTokens,
              inference: cfg.inference[p.id]
            },

            json,
            diagnostic,
            task === "writing-assessment" && p.id === "gemini" && env.AI_WRITING_ASSESSMENT_GEMINI_STRUCTURED_OUTPUT === "true"
          );

          // ---------------------------------------------------
          // 9.3. MODULE-SPECIFIC VALIDATION
          // ---------------------------------------------------

          // Validator được cung cấp bởi module gọi AI,
          // ví dụ suggest.ts của Reading Dictionary.
          const value = validate(
            result.raw
          );

          // [SỬA] Bổ sung task và attempt.
          console.info("[Alice AI]", {
            task,
            provider: p.id,
            model: p.model,
            outcome: "ok",
            ...(task === "writing-assessment" ? diagnostic : {}),
            attempt: attempt + 1,

            durationMs: Date.now() - startedAt,


            // [STAB-002D] Inference diagnostics.
            temperature:
              cfg.inference[p.id]?.temperature ?? null,

            reasoningEffort:
              p.id === "groq" &&
                p.model.startsWith("openai/gpt-oss-")
                ? cfg.inference[p.id]?.reasoningEffort ?? "low"
                : null,

            promptTokens:
              result.usage?.promptTokens ?? null,

            completionTokens:
              result.usage?.completionTokens ?? null,

            totalTokens:
              result.usage?.totalTokens ?? null,
          });
          report("ok", result.usage);
          return {

            value,

            provider: p.id,

            model: p.model,

            usage: result.usage,
          };

        } catch (error) {

          // ---------------------------------------------------
          // 9.4. ERROR NORMALIZATION
          // ---------------------------------------------------

          // [MỚI] Giữ lại mã lỗi validation an toàn.
          const validationReason =

            error instanceof AIError

              ? undefined

              : getValidationReason(error);

          const e =

            error instanceof AIError

              ? error

              : new AIError(
                "AI_SCHEMA_INVALID"
              );

          report(e.code);
          limited ||= e.code === "AI_HTTP_429";
          if (!e.retryable) terminalProviderErrorCode = e.code;
          if (e.code === "AI_HTTP_429" && e.retryAfterMs !== null) {
            retryAfterMs = Math.max(retryAfterMs ?? 0, e.retryAfterMs);
          }

          // ---------------------------------------------------
          // 9.5. SAFE ERROR LOGGING
          // ---------------------------------------------------

          console.warn("[Alice AI]", {

            task,

            provider: p.id,

            model: p.model,

            outcome: e.code,
            ...(task === "writing-assessment" ? { ...diagnostic, durationMs: Date.now() - startedAt } : {}),

            attempt: attempt + 1,

            ...(validationReason
              ? {
                reason: validationReason,
              }
              : {}),
          });

          // ---------------------------------------------------
          // 9.6. RETRY DECISION
          // ---------------------------------------------------

          if (
            !e.retryable ||
            (task === "writing-assessment" && p.id === "gemini" && e.code === "AI_HTTP_503" && env.AI_WRITING_ASSESSMENT_SKIP_503_RETRY === "true") ||
            attempt === cfg.maxRetries
          ) {
            break;
          }

          // Chờ lùi theo cấp số nhân.
          const delay =

            e.retryAfterMs ??

            Math.min(
              2000,
              200 * 2 ** attempt
            );

          // Không chờ vượt quá thời gian cho phép.
          if (

            delay > 2000 ||

            delay >=
            Math.min(
              deadline,
              providerDeadline
            ) - Date.now()

          ) {
            break;
          }

          await sleep(delay);
        }
      }
    }

    // =========================================================
    // 9.7. ALL PROVIDERS FAILED
    // =========================================================

    throw new AIError(

      limited

        ? "AI_RATE_LIMITED"

        : Date.now() >= deadline

          ? "AI_DEADLINE_EXCEEDED"

          : terminalProviderErrorCode ?? "AI_ALL_PROVIDERS_FAILED",

      false,

      retryAfterMs
    );
  }

  // ===========================================================
  // 10. PUBLIC AI PROVIDER METHODS
  // ===========================================================

  return {

    generateWithFallback,

    // ---------------------------------------------------------
    // 10.1. GENERATE JSON
    // ---------------------------------------------------------

    generateJSON<T>(
      task: AITask,

      system: string,

      data: unknown,

      validate: (raw: unknown) => T,

      env = process.env,
      onDiagnostic?: (event: Record<string, unknown>) => void
    ) {

      return generateWithFallback(

        task,

        system,

        data,

        validate,

        true,

        env, onDiagnostic
      );
    },

    // ---------------------------------------------------------
    // 10.2. GENERATE TEXT
    // ---------------------------------------------------------

    generateText(
      task: AITask,

      system: string,

      data: unknown,

      env = process.env
    ) {

      return generateWithFallback(

        task,

        system,

        data,

        raw => {

          if (typeof raw !== "string") {

            throw new AIError(
              "AI_INVALID_RESPONSE"
            );
          }

          return raw;
        },

        false,

        env
      );
    },
  };
}

// =============================================================
// 11. DEFAULT PROVIDER INSTANCE
// =============================================================

const defaultProvider =
  createAIProvider();

// =============================================================
// 12. EXPORT PUBLIC API
// =============================================================

export const {

  generateJSON,

  generateText,

  generateWithFallback,

} = defaultProvider;
