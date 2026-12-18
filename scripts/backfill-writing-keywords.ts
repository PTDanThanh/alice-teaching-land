import "server-only";

import fs from "node:fs";
import mongoose from "mongoose";
import {
  buildWritingKeywordPhrases,
  buildWritingKeywordTokens,
} from "../lib/writing/rule-search";

type WritingRuleRow = {
  _id: string;
  kind: "writing_rule";
  language: "en" | "fr";
  level: string;
  category: string;
  errorCode?: string;
  conceptKey?: string;
  version: number;
  approvedAt: unknown;
  approvedBy?: string;
  data: {
    title: string;
    ruleVi: string;
    examples: Array<{ incorrect: string; corrected: string }>;
  };
  keywordTokens?: string[];
  keywordPhrases?: string[];
  embeddingStatus?: string;
  embedding?: unknown;
};

export type BackfillCounts = {
  processed: number;
  unchanged: number;
  updated: number;
  skipped: number;
  conflicted: number;
  failed: number;
};

type BackfillOptions = {
  apply: boolean;
  batchSize: number;
  cursor?: string;
  resumeFile?: string;
};

function optionValue(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

function boundedInteger(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed)
    ? Math.max(minimum, Math.min(maximum, parsed))
    : fallback;
}

function equalStringArrays(left: string[] | undefined, right: string[]): boolean {
  if (!Array.isArray(left) || left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}

export function parseBackfillOptions(args: string[] = process.argv.slice(2)): BackfillOptions {
  return {
    apply: args.includes("--apply"),
    batchSize: boundedInteger(optionValue(args, "batch"), 100, 1, 500),
    cursor: optionValue(args, "cursor"),
    resumeFile: optionValue(args, "resume"),
  };
}

export function buildBackfillKeywords(row: WritingRuleRow): {
  keywordTokens: string[];
  keywordPhrases: string[];
} {
  const text = [
    row.language,
    row.category,
    row.errorCode ?? "",
    row.conceptKey ?? "",
    row.data.title,
    row.data.ruleVi,
    ...row.data.examples.flatMap(({ incorrect, corrected }) => [incorrect, corrected]),
  ].join("\n");

  return {
    keywordTokens: buildWritingKeywordTokens(text),
    keywordPhrases: buildWritingKeywordPhrases([
      row.data.title,
      row.data.ruleVi,
      ...row.data.examples.flatMap(({ incorrect, corrected }) => [incorrect, corrected]),
    ].join("\n")),
  };
}

export async function runWritingKeywordBackfill(
  collection: {
    find(filter: Record<string, unknown>, options?: Record<string, unknown>): {
      sort(value: Record<string, unknown>): { limit(value: number): { toArray(): Promise<WritingRuleRow[]> } };
    };
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<{ matchedCount: number }>;
  },
  options: BackfillOptions,
  resumeCursor?: (cursor: string) => void,
): Promise<BackfillCounts> {
  const counts: BackfillCounts = {
    processed: 0,
    unchanged: 0,
    updated: 0,
    skipped: 0,
    conflicted: 0,
    failed: 0,
  };

  let cursor = options.cursor;
  while (true) {
    const filter: Record<string, unknown> = {
      kind: "writing_rule",
      approvedAt: { $type: "date" },
    };
    if (cursor) {
      filter._id = { $gt: cursor };
    }

    const rows = await collection
      .find(filter, {
        projection: {
          _id: 1,
          kind: 1,
          language: 1,
          level: 1,
          category: 1,
          errorCode: 1,
          conceptKey: 1,
          version: 1,
          approvedAt: 1,
          approvedBy: 1,
          data: 1,
          keywordTokens: 1,
          keywordPhrases: 1,
          embeddingStatus: 1,
          embedding: 1,
        },
      })
      .sort({ _id: 1 })
      .limit(options.batchSize)
      .toArray();

    if (!rows.length) {
      break;
    }

    for (const row of rows) {
      counts.processed++;
      try {
        if (
          !row.data
          || typeof row.data.title !== "string"
          || typeof row.data.ruleVi !== "string"
          || !Array.isArray(row.data.examples)
        ) {
          counts.skipped++;
        } else {
          const keywords = buildBackfillKeywords(row);
          if (
            equalStringArrays(row.keywordTokens, keywords.keywordTokens)
            && equalStringArrays(row.keywordPhrases, keywords.keywordPhrases)
          ) {
            counts.unchanged++;
          } else if (options.apply) {
            const result = await collection.updateOne(
              {
                _id: row._id,
                kind: "writing_rule",
                version: row.version,
                approvedAt: row.approvedAt,
                data: row.data,
              },
              {
                $set: {
                  keywordTokens: keywords.keywordTokens,
                  keywordPhrases: keywords.keywordPhrases,
                },
              },
            );
            if (result.matchedCount === 1) {
              counts.updated++;
            } else {
              counts.conflicted++;
            }
          } else {
            counts.skipped++;
          }
        }
      } catch {
        counts.failed++;
      }

      cursor = row._id;
      resumeCursor?.(cursor);
    }
  }

  return counts;
}

async function main() {
  const options = parseBackfillOptions();
  if (!process.env.MONGODB_URI) {
    throw new Error("Missing MONGODB_URI");
  }

  if (options.resumeFile && fs.existsSync(options.resumeFile)) {
    const saved = fs.readFileSync(options.resumeFile, "utf8").trim();
    if (!options.cursor && saved) {
      options.cursor = saved;
    }
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    bufferCommands: false,
  });

  const collection = mongoose.connection.db!.collection<WritingRuleRow>("knowledge_entries");
  const resumeCursor = options.resumeFile
    ? (cursor: string) => fs.writeFileSync(options.resumeFile as string, cursor, "utf8")
    : undefined;

  try {
    const counts = await runWritingKeywordBackfill(collection as never, options, resumeCursor);
    console.info("[Writing Keyword Backfill]", {
      mode: options.apply ? "apply" : "dry-run",
      batchSize: options.batchSize,
      ...counts,
    });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1]?.endsWith("backfill-writing-keywords.ts")) {
  main().catch((error: unknown) => {
    console.error("[Writing Keyword Backfill]", error instanceof Error ? error.name : "UnknownError");
    process.exitCode = 1;
  });
}
