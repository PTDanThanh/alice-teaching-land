import assert from "node:assert/strict";
import { test } from "node:test";
import { createAIProvider } from "../lib/ai/provider";

type MockRequest = { url: string; model: string };

function providerEnvironment(primary: "groq" | "gemini", fallback: "groq" | "gemini") {
  return {
    NODE_ENV: "test" as const,
    AI_ENABLED: "true",
    AI_WRITING_ASSESSMENT_ENABLED: "true",
    AI_FREE_TIER_ONLY: "true",
    AI_ALLOW_PAID_PROVIDER: "false",
    AI_MONTHLY_BUDGET_USD: "0",
    AI_ENABLED_PROVIDERS: "groq,gemini",
    AI_CONFIRMED_FREE_PROVIDERS: "groq,gemini",
    AI_WRITING_ASSESSMENT_PRIMARY: primary,
    AI_WRITING_ASSESSMENT_FALLBACK: fallback,
    AI_WRITING_ASSESSMENT_GROQ_MODEL: "mock-groq-model",
    AI_WRITING_ASSESSMENT_GEMINI_MODEL: "mock-gemini-model",
    GROQ_API_KEY: "mock-groq-key",
    GEMINI_API_KEY: "mock-gemini-key",
    AI_WRITING_ASSESSMENT_MAX_RETRIES: "0",
    AI_WRITING_ASSESSMENT_REQUEST_TIMEOUT_MS: "1000",
    AI_WRITING_ASSESSMENT_TOTAL_REQUEST_TIMEOUT_MS: "4000",
  };
}

function mockProvider(requests: MockRequest[], failGemini = false) {
  let shouldFailGemini = failGemini;
  return createAIProvider({
    sleep: async () => undefined,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as {
        model?: string;
      };
      const geminiModel = url.match(/\/models\/([^:]+):generateContent/u)?.[1];
      requests.push({ url, model: body.model ?? decodeURIComponent(geminiModel ?? "unknown") });

      if (shouldFailGemini && url.includes("generativelanguage.googleapis.com")) {
        shouldFailGemini = false;
        return new Response("{}", { status: 503 });
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return Response.json({
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        });
      }

      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    },
  });
}

test("concurrent cross-model calls use isolated provider environments", async () => {
  const requests: MockRequest[] = [];
  const provider = mockProvider(requests);
  const originalEnvironment = {
    primary: process.env.AI_WRITING_ASSESSMENT_PRIMARY,
    fallback: process.env.AI_WRITING_ASSESSMENT_FALLBACK,
  };

  const [groqResult, geminiResult] = await Promise.all([
    provider.generateJSON("writing-assessment", "mock", {}, value => value, providerEnvironment("groq", "gemini")),
    provider.generateJSON("writing-assessment", "mock", {}, value => value, providerEnvironment("gemini", "groq")),
  ]);

  assert.equal(groqResult.provider, "groq");
  assert.equal(geminiResult.provider, "gemini");
  assert.deepEqual(requests.map(({ model }) => model).sort(), ["mock-gemini-model", "mock-groq-model"]);
  assert.deepEqual({
    primary: process.env.AI_WRITING_ASSESSMENT_PRIMARY,
    fallback: process.env.AI_WRITING_ASSESSMENT_FALLBACK,
  }, originalEnvironment);
});

test("request-scoped preferred-provider failure falls back to the configured free provider", async () => {
  const requests: MockRequest[] = [];
  const provider = mockProvider(requests, true);

  const result = await provider.generateJSON(
    "writing-assessment",
    "mock",
    {},
    value => value,
    providerEnvironment("gemini", "groq"),
  );

  assert.equal(result.provider, "groq");
  assert.deepEqual(requests.map(({ url }) =>
    url.includes("generativelanguage.googleapis.com") ? "gemini" : "groq",
  ), ["gemini", "groq"]);
});

test("WIA04 malformed JSON is distinguished from truncated provider output", async () => {
  const provider = createAIProvider({
    sleep: async () => undefined,
    fetchImpl: async () => Response.json({
      choices: [{ finish_reason: "stop", message: { content: '{"verifications":[' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  });
  await assert.rejects(
    provider.generateJSON(
      "writing-assessment",
      "mock",
      {},
      value => value,
      { ...providerEnvironment("groq", "gemini"), AI_WRITING_ASSESSMENT_FALLBACK: "" },
    ),
    (error: unknown) => error instanceof Error && error.message === "AI_INVALID_JSON",
  );

  const truncated = createAIProvider({
    sleep: async () => undefined,
    fetchImpl: async () => Response.json({
      choices: [{ finish_reason: "length", message: { content: '{"verifications":[]' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  });
  await assert.rejects(
    truncated.generateJSON(
      "writing-assessment",
      "mock",
      {},
      value => value,
      { ...providerEnvironment("groq", "gemini"), AI_WRITING_ASSESSMENT_FALLBACK: "" },
    ),
    (error: unknown) => error instanceof Error && error.message === "AI_OUTPUT_TRUNCATED",
  );
});
