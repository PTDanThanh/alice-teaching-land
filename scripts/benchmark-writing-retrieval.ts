import mongoose from "mongoose";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { segmentWritingSentences, buildWritingChunks } from "../lib/writing/preprocess";
import { retrieveWritingKnowledgeContext, writingFusionConfig } from "../lib/writing/rule-search";

const cases = [
  { id: "B01", language: "en", document: "I has a book." },
  { id: "B02", language: "en", document: "I like eatted apples." },
  { id: "B03", language: "en", document: "She enjoys to swim." },
  { id: "B04", language: "en", document: "He wants playing football." },
  { id: "B05", language: "en", document: "I am interested in learn English." },
  { id: "B06", language: "en", document: "I like to eat apples." },
  { id: "B07", language: "en", document: "I has a book. She enjoys to swim. He wants playing football. She can sings very well." },
  { id: "B08", language: "en", document: "I has a book about life in a small town. Every morning, the people walk along the river and talk about their plans for the day. The local library has a quiet room where visitors can sit and read. My sister enjoys to swim in the afternoon. We often meet our friends near the park and share stories about our school. On weekends, the market is full of fresh fruit and vegetables. Our family usually prepares dinner together and talks about the places we hope to visit. My brother wants playing football with his friends after dinner." },
  { id: "B09", language: "en", document: "She can sings very well. We visited the library and borrowed several books about animals and plants. I am interested in learn English. My friends and I often practise together in the evening. We share our notes and discuss the things we find difficult. They avoid to make mistakes." },
  { id: "B10", language: "fr", document: "Hier, elle est allé au marché." },
] as const;
const modes = [ { id: "A", keyword: false, vector: false }, { id: "B", keyword: true, vector: false }, { id: "C", keyword: true, vector: true } ] as const;

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live-vector");
  const inventory = args.includes("--inventory");
  const selected = args.find(a => a.startsWith("--case="))?.slice(7);
  const goldPath = args.find(a => a.startsWith("--gold="))?.slice(7);
  const gold: Record<string, string[]> = goldPath ? JSON.parse(readFileSync(goldPath, "utf8")) : {};
  if (selected && !cases.some(c => c.id === selected)) throw new Error("UNKNOWN_CASE");
  if (Object.values(gold).some(v => !Array.isArray(v) || v.some(id => typeof id !== "string"))) throw new Error("INVALID_GOLD");
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MISSING_MONGODB_URI");
  if (live && (process.env.WRITING_EMBEDDING_URL !== "https://generativelanguage.googleapis.com/v1beta/openai/embeddings" || process.env.WRITING_EMBEDDING_MODEL !== "gemini-embedding-001" || process.env.WRITING_EMBEDDING_PROFILE !== "writing-v1" || process.env.WRITING_EMBEDDING_DIMENSIONS !== "3072")) throw new Error("UNEXPECTED_EMBEDDING_CONFIGURATION");
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    if (!live || String(input) !== process.env.WRITING_EMBEDDING_URL || init?.method !== "POST" || calls >= 20) throw new Error("BENCHMARK_HTTP_BLOCKED");
    calls++;
    return originalFetch(input, { ...init, redirect: "error" });
  };
  const oldKeyword = process.env.WRITING_PRE_KEYWORD_ENABLED;
  const oldVector = process.env.WRITING_PRE_VECTOR_ENABLED;
  try {
    // Seed the existing connector cache to bypass its legacy dropIndex migration.
    await mongoose.connect(uri, { bufferCommands: false, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    globalThis.mongooseCache = { conn: mongoose, promise: Promise.resolve(mongoose) };
    const db = mongoose.connection.db;
    if (!db) throw new Error("NO_DATABASE");
    const rows = await db.collection("knowledge_entries").find({ kind: "writing_rule", approvedAt: { $type: "date" } }, { projection: { _id: 1, language: 1, level: 1, errorCode: 1, "data.title": 1, "data.examples": 1 }, limit: 200, maxTimeMS: 5000 }).toArray();
    if (inventory) { console.log(JSON.stringify({ inventory: rows, cases: cases.map(({id,document}) => ({id,document})) }, null, 2)); return; }
    const results = [];
    for (const c of cases.filter(c => !selected || c.id === selected)) {
      const sentences = segmentWritingSentences(c.document, c.language);
      const chunks = buildWritingChunks(sentences, c.language);
      for (const mode of modes.filter(m => live || !m.vector)) {
        process.env.WRITING_PRE_KEYWORD_ENABLED = String(mode.keyword);
        process.env.WRITING_PRE_VECTOR_ENABLED = String(mode.vector);
        const before = calls;
        const start = performance.now();
        const context = await retrieveWritingKnowledgeContext({ language: c.language, level: "B1", document: c.document, sentences, chunks });
        const elapsedMs = Math.round(performance.now() - start);
        const ids = context.rules.map(r => r.entryId);
        const expected = gold[c.id];
        const hits = (k: number) => expected ? ids.slice(0,k).filter(id => expected.includes(id)).length : null;
        const payloadChars = JSON.stringify(context.knowledgeRules ?? []).length;
        results.push({ case: c.id, mode: mode.id, status: context.status, elapsedMs, actualEmbeddingRequests: calls-before, payloadChars, expected: expected ?? null, hitsAt1: hits(1), hitsAt3: hits(3), hitsAt8: hits(8), precisionAt8: expected ? (ids.length ? hits(8)! / Math.min(8, ids.length) : 0) : null, nonGoldCount: expected ? ids.filter(id => !expected.includes(id)).length : null, recallAt8: expected?.length ? hits(8)! / expected.length : null, rules: context.rules.map(r => ({ entryId:r.entryId, version:r.version, title:r.title, sources:r.sources, score:r.score, lexicalScore:r.lexicalScore, ranks:r.channelRanks, queryIds:r.queryIds, queryScores:r.queryScores, queryRanks:r.queryRanks, focusIds:r.focusIds })), diagnostics: context.diagnostics, checks: { deadline: elapsedMs <= 8000, payload: payloadChars <= 8000, ruleLimit: ids.length <= 8, mongoBudget: context.diagnostics.totalMongoQueryCount <= 6, embeddingBudget: calls-before <= 4 } });
      }
    }
    console.log(JSON.stringify({ benchmark: "KF04-BM-01", fusion: writingFusionConfig(), live, inventoryCount: rows.length, actualEmbeddingRequests: calls, results }, null, 2));
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKeyword === undefined) delete process.env.WRITING_PRE_KEYWORD_ENABLED; else process.env.WRITING_PRE_KEYWORD_ENABLED = oldKeyword;
    if (oldVector === undefined) delete process.env.WRITING_PRE_VECTOR_ENABLED; else process.env.WRITING_PRE_VECTOR_ENABLED = oldVector;
    await mongoose.disconnect();
    globalThis.mongooseCache = undefined;
  }
}
main().catch(() => { console.error("Benchmark failed. Check database access, configuration and arguments locally."); process.exitCode = 1; });
