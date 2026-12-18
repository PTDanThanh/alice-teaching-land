import "server-only";

import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import type { WritingRuleInput, WritingRuleView } from "./rule-types";

type RuleData = {
  title: string;
  ruleVi: string;
  examples: { incorrect: string; corrected: string }[];
};

type WritingRule = {
  _id: string;
  kind: "writing_rule";
  language: WritingRuleInput["language"];
  level: WritingRuleInput["level"];
  category: WritingRuleInput["category"];
  version: number;
  approvedAt: Date;
  approvedBy: string;
  data: RuleData;
  embeddingStatus?: "pending" | "ready";
  embedding?: { key: string; model: string; version: number; vector: number[] };
};

type RuleContent = Omit<WritingRule, "embedding">;
export type WritingRuleReference = { entryId: string; version: number } & RuleData;

export class WritingRuleConflict extends Error { }
export class WritingEmbeddingError extends Error { }

async function collection() {
  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB connection unavailable");
  return db.collection<WritingRule>("knowledge_entries");
}

function embeddingConfig() {
  const url = process.env.WRITING_EMBEDDING_URL;
  const model = process.env.WRITING_EMBEDDING_MODEL;
  const key = process.env.WRITING_EMBEDDING_PROFILE;
  const dimensions = Number(process.env.WRITING_EMBEDDING_DIMENSIONS);

  if (!url || !model || !key || !Number.isSafeInteger(dimensions) || dimensions < 1) {
    throw new WritingEmbeddingError("Thiếu cấu hình embedding Writing.");
  }
  return { url, model, key, dimensions };
}

async function embed(input: string, config: ReturnType<typeof embeddingConfig>) {
  const token = process.env.WRITING_EMBEDDING_API_KEY || process.env.GEMINI_API_KEY;
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ model: config.model, input }),
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Embedding endpoint rejected request");
    const result = await response.json();
    const vector: unknown = result?.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length !== config.dimensions ||
      !vector.every((value) => typeof value === "number" && Number.isFinite(value)) ||
      vector.every((value) => value === 0)) {
      throw new Error("Invalid embedding");
    }
    return vector as number[];
  } catch {
    throw new WritingEmbeddingError("Chưa tạo được embedding Writing. Vui lòng thử lại.");
  }
}

function toView(entry: RuleContent): WritingRuleView {
  const example = entry.data.examples[0];
  return {
    id: entry._id,
    version: entry.version,
    language: entry.language,
    level: entry.level,
    category: entry.category,
    title: entry.data.title,
    ruleVi: entry.data.ruleVi,
    incorrect: example?.incorrect ?? "",
    corrected: example?.corrected ?? "",
    searchable: entry.embeddingStatus === "ready",
    updatedAt: entry.approvedAt instanceof Date &&
      Number.isFinite(entry.approvedAt.getTime())
      ? entry.approvedAt.toISOString()
      : undefined,
  };
}

export async function listWritingRules(page: number) {
  const entries = await collection();
  const filter = { kind: "writing_rule" as const };
  const size = 20;
  const total = await entries.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(page, pages);
  const rows = await entries.find<RuleContent>(filter, { projection: { embedding: 0 } })
    .sort({ approvedAt: -1, _id: 1 })
    .skip((current - 1) * size)
    .limit(size)
    .toArray();
  return { items: rows.map(toView), page: current, pages };
}

export async function approveWritingRule(
  input: WritingRuleInput,
  expectedVersion: number,
  actor: string,
) {
  const entries = await collection();
  const id = input.id.startsWith("writing:") ? input.id : `writing:${input.language}:${input.id}`;
  if (!id.startsWith(`writing:${input.language}:`)) throw new WritingRuleConflict();
  const config = embeddingConfig();
  const previous = await entries.findOne<RuleContent>({ _id: id }, { projection: { embedding: 0 } });
  if (previous && previous.kind !== "writing_rule") throw new WritingRuleConflict();
  if ((previous?.version ?? 0) !== expectedVersion) throw new WritingRuleConflict();

  const data: RuleData = {
    title: input.title,
    ruleVi: input.ruleVi,
    examples: [{ incorrect: input.incorrect, corrected: input.corrected }],
  };
  if (previous && previous.data.examples.length > 1) {
    data.examples.push(...previous.data.examples.slice(1));
  }
  const vector = await embed([
    input.language, input.category, data.title, data.ruleVi,
    ...data.examples.flatMap(({ incorrect, corrected }) => [incorrect, corrected]),
  ].join("\n"), config);

  const entry: WritingRule = {
    _id: id, kind: "writing_rule", language: input.language, level: input.level, category: input.category,
    data, version: expectedVersion + 1, approvedAt: new Date(), approvedBy: actor,
    embeddingStatus: "ready", embedding: { key: config.key, model: config.model, version: expectedVersion + 1, vector },
  };

  try {
    if (expectedVersion === 0) {
      await entries.insertOne(entry);
    } else {
      const { _id, ...fields } = entry;
      const updated = await entries.updateOne({ _id, kind: entry.kind, version: expectedVersion }, { $set: fields });
      if (updated.matchedCount !== 1) throw new WritingRuleConflict();
    }
  } catch (error) {
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000) {
      throw new WritingRuleConflict();
    }
    throw error;
  }

  return toView(entry);
}

export async function retrieveWritingReferences(issue: {
  language: WritingRuleInput["language"];
  level: WritingRuleInput["level"];
  category: WritingRuleInput["category"];
  sentence: string;
  quote?: string;
}) {
  const config = embeddingConfig();
  const entries = await collection();
  const queryVector = await embed([
    issue.language, issue.category, issue.quote ?? "", issue.sentence,
  ].join("\n"), config);
  const filter = {
    kind: "writing_rule",
    language: issue.language,
    category: issue.category,
    embeddingStatus: "ready",
    "embedding.key": config.key,
    "embedding.model": config.model,
  };
  const candidates = await entries.aggregate<WritingRuleReference & { level: WritingRuleInput["level"]; score: number }>([
    {
      $vectorSearch: {
        index: "writing_rules_vector", path: "embedding.vector", queryVector,
        numCandidates: 160, limit: 8, filter
      }
    },
    { $match: { ...filter, approvedAt: { $type: "date" }, $expr: { $eq: ["$embedding.version", "$version"] } } },
    {
      $project: {
        _id: 0, entryId: "$_id", version: 1, level: 1,
        title: "$data.title", ruleVi: "$data.ruleVi", examples: "$data.examples",
        score: { $meta: "vectorSearchScore" }
      }
    },
  ], { maxTimeMS: 8_000 }).toArray();

  const minScore = Number(process.env.WRITING_VECTOR_MIN_SCORE ?? "0.55");
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) {
    throw new WritingEmbeddingError("Ngưỡng vector Writing không hợp lệ.");
  }
  return candidates.filter(({ score }) => score >= minScore)
    .sort((a, b) => Number(b.level === issue.level) - Number(a.level === issue.level) || b.score - a.score)
    .slice(0, 3)
    .map(({ entryId, version, title, ruleVi, examples }) => ({ entryId, version, title, ruleVi, examples }));
}

export async function findApprovedWritingRules(ids: string[]) {
  if (!ids.length) return [];
  const entries = await collection();
  const rules = await entries.find<RuleContent>({
    _id: { $in: ids }, kind: "writing_rule", approvedAt: { $type: "date" },
  }, { projection: { embedding: 0 } }).toArray();
  return rules.map(toView);
}
