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

test('FSH Gemini review 503 skips retry while independent assessment retains retry', async () => {
  for (const skip of [true, false]) {
    const requests: MockRequest[] = [];
    const provider = mockProvider(requests, true);
    const env = {...providerEnvironment('gemini','gemini'), AI_WRITING_ASSESSMENT_MAX_RETRIES:'1', AI_WRITING_ASSESSMENT_SKIP_503_RETRY:String(skip)};
    const result = provider.generateJSON('writing-assessment','mock',{},value=>value,env);
    if (skip) await assert.rejects(result); else assert.equal((await result).provider,'gemini');
    assert.equal(requests.length,skip?1:2);
  }
});

test('GAR08E provider-specific budgets and safe 429 diagnostics', async () => {
  const events: Record<string, unknown>[] = [];
  const budgets: number[] = [];
  const p = createAIProvider({fetchImpl: async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(url).includes('groq.com')) {
      budgets.push(body.max_completion_tokens);
      return new Response('private student content', {status:429,headers:{'retry-after':'60','x-ratelimit-remaining-tokens':'123','x-ratelimit-reset-tokens':'2.5s','x-ratelimit-remaining-requests':'private'}});
    }
    budgets.push(body.generationConfig.maxOutputTokens);
    return Response.json({candidates:[{content:{parts:[{text:'{"ok":true}'}]}}]});
  }});
  await p.generateJSON('writing-assessment','system',{},x=>x,{...providerEnvironment('groq','gemini'),AI_WRITING_ASSESSMENT_MAX_OUTPUT_TOKENS:'4096',AI_WRITING_ASSESSMENT_GROQ_MAX_OUTPUT_TOKENS:'2048'},e=>events.push(e));
  assert.deepEqual(budgets,[2048,4096]);
  assert.equal(events[0].code,'AI_HTTP_429');
  assert.deepEqual(events[0].quota,{httpStatus:429,source:'provider',retryAfterMs:60000,'remaining-tokens':'123','reset-tokens':'2.5s',limitType:'unknown'});
  assert.equal(events[1].code,'ok');
  assert.ok(!JSON.stringify(events).includes('private'));
});

test('GAR09E Gemini schema is opt-in and distinguishes review from independent assessment', async () => {
  for (const enabled of [false,true]) for (const review of [false,true]) {
    let body: any;
    const provider = createAIProvider({fetchImpl: async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"feedback":[]}'}]}}]}));
    }});
    await provider.generateJSON('writing-assessment','system',review?{draft:{}}:{},x=>x,{...providerEnvironment('gemini','gemini'),AI_WRITING_ASSESSMENT_GEMINI_STRUCTURED_OUTPUT:String(enabled)});
    assert.equal(body.generationConfig.responseMimeType,'application/json');
    assert.equal(!!body.generationConfig.responseSchema,enabled);
    if(enabled) assert.ok(body.generationConfig.responseSchema.required.includes(review?'decisions':'feedback'));
  }
});

test('GAR09E fence recovery preserves literal edits and rejects malformed internals', async () => {
  const {parseWritingJSON} = await import('../lib/ai/writing-json');
  const value = {feedback:[{quote:'a useful advise',replacement:'useful advice'}]};
  const json = JSON.stringify(value);
  assert.deepEqual(parseWritingJSON(json),{raw:value,mode:'strict'});
  assert.deepEqual(parseWritingJSON('```json\n'+json+'\n```'),{raw:value,mode:'outer_fence'});
  for(const bad of ['{"feedback": [}', 'prefix '+json, '```json\n{"feedback": [}\n```',json+' trailing']) assert.throws(()=>parseWritingJSON(bad));
});

test('GAR09E recovered JSON still passes through the existing validator', async () => {
  const events: Record<string,unknown>[] = [];
  let calls = 0;
  const provider = createAIProvider({fetchImpl: async () => {
    calls++;
    return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:'```json\n{"decisions":[]}\n```'}]}}]}));
  }});
  const env = {...providerEnvironment('gemini','gemini'),AI_WRITING_ASSESSMENT_GEMINI_STRUCTURED_OUTPUT:'true'};
  const result = await provider.generateJSON('writing-assessment','system',{draft:{}},raw=>{assert.deepEqual(raw,{decisions:[]});return raw;},env,e=>events.push(e));
  assert.deepEqual(result.value,{decisions:[]});
  assert.equal(calls,1);
  assert.ok(events.some(e=>e.jsonParseMode==='outer_fence'));
  await assert.rejects(provider.generateJSON('writing-assessment','system',{draft:{}},()=>{throw Error('LFA_INVALID_REVIEW');},env));
  assert.equal(calls,2);
});
