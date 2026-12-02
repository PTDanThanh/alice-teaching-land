import assert from "node:assert/strict";
import { afterEach, before, mock, test } from "node:test";
import mongoose from "mongoose";
import type { WritingRuleInput } from "../lib/writing/rule-types";

const environmentKeys = [
  "WRITING_EMBEDDING_URL",
  "WRITING_EMBEDDING_MODEL",
  "WRITING_EMBEDDING_PROFILE",
  "WRITING_EMBEDDING_API_KEY",
  "WRITING_EMBEDDING_DIMENSIONS",
  "WRITING_VECTOR_MIN_SCORE",
] as const;
const originalEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
const originalDatabase = Object.getOwnPropertyDescriptor(mongoose.connection, "db");
let retrieveWritingReferences: typeof import("../lib/writing/rule-search").retrieveWritingReferences;

before(async () => {
  mock.module("@/lib/mongodb", { defaultExport: async () => undefined });
  ({ retrieveWritingReferences } = await import("../lib/writing/rule-search"));
});

afterEach(() => {
  mock.restoreAll();
  for (const [key, value] of originalEnvironment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (originalDatabase) {
    Object.defineProperty(mongoose.connection, "db", originalDatabase);
  } else {
    Reflect.deleteProperty(mongoose.connection, "db");
  }
});

test("keeps relevant vector results below the old 0.70 cutoff and drops weak matches", async () => {
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "test-model";
  process.env.WRITING_EMBEDDING_PROFILE = "test-profile";
  process.env.WRITING_EMBEDDING_API_KEY = "test-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "2";
  delete process.env.WRITING_VECTOR_MIN_SCORE;

  const vectorResults = [
    {
      entryId: "writing:en:have-agreement",
      version: 1,
      level: "A2",
      title: "Have and has agreement",
      ruleVi: "Use have with I, you, we, and they.",
      examples: [{ incorrect: "He have a book.", corrected: "He has a book." }],
      score: 0.65,
    },
    {
      entryId: "writing:en:unrelated",
      version: 1,
      level: "A2",
      title: "Unrelated rule",
      ruleVi: "Unrelated explanation.",
      examples: [{ incorrect: "", corrected: "Unrelated example." }],
      score: 0.4,
    },
  ];
  const database = {
    collection: () => ({
      aggregate: () => ({ toArray: async () => vectorResults }),
    }),
  };
  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    value: database,
  });
  mock.method(globalThis, "fetch", async () => Response.json({
    data: [{ embedding: [0.5, 0.5] }],
  }));

  const issue: Omit<WritingRuleInput, "id" | "title" | "ruleVi" | "incorrect" | "corrected"> & {
    sentence: string;
  } = {
    language: "en",
    level: "A2",
    category: "grammar",
    sentence: "I have a book",
  };
  const results = await retrieveWritingReferences(issue);

  assert.deepEqual(results.map(({ entryId }) => entryId), ["writing:en:have-agreement"]);
});
