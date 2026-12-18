import test from "node:test";
import assert from "node:assert/strict";
import { createAIProvider } from "../../lib/ai/provider";
import { AIError } from "../../lib/ai/types";

test("preserves the provider Retry-After value after all providers are limited", async () => {
  const provider = createAIProvider({
    fetchImpl: async () => new Response(null, {
      status: 429,
      headers: { "Retry-After": "60" },
    }),
    sleep: async () => {},
  });
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    AI_ENABLED: "true",
    AI_DICTIONARY_ENABLED: "true",
    AI_FREE_TIER_ONLY: "true",
    AI_ALLOW_PAID_PROVIDER: "false",
    AI_MONTHLY_BUDGET_USD: "0",
    AI_ENABLED_PROVIDERS: "groq,gemini",
    AI_CONFIRMED_FREE_PROVIDERS: "groq,gemini",
    AI_DICTIONARY_PRIMARY: "groq",
    AI_DICTIONARY_FALLBACK: "gemini",
    GROQ_API_KEY: "test-key",
    GROQ_MODEL: "test-model",
    GEMINI_API_KEY: "test-key",
    GEMINI_MODEL: "test-model",
    AI_MAX_RETRIES: "0",
  };

  await assert.rejects(
    provider.generateJSON("dictionary", "test", {}, (value) => value, env),
    (error: unknown) =>
      error instanceof AIError &&
      error.code === "AI_RATE_LIMITED" &&
      error.retryAfterMs === 60_000,
  );
});
