import "server-only";

import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { digest, KnowledgeInputError, normalizeTerm, validateKnowledgeData } from "./import-parser";
import type { ImportPreview, ImportRow, KnowledgeData, KnowledgeEntry, KnowledgeSource } from "./types";

type ValidRow = Extract<ImportRow, { status: "valid" }>;
type Commit = {
  excluded: number[];
  lines: number[];
  next: number;
  inserted: number;
  skipped: number;
};
type ImportRecord = {
  _id: string;
  filename: string;
  fileHash: string;
  createdBy: string;
  createdAt: Date;
  counts: ImportPreview["counts"];
  rows: ImportRow[];
  commit?: Commit;
};
type Revision = { version: number; data: KnowledgeData; approvedAt: Date; approvedBy: string };
type EntryRecord = {
  _id: string;
  kind: "reading_vocabulary";
  language: string;
  termNormalized: string;
  data: KnowledgeData;
  version: number;
  approvedAt: Date;
  approvedBy: string;
  revisions: Revision[];
  source: { importId: string; filename: string; fileHash: string; line: number };
};

const PAGE_SIZE = 30;
const COMMIT_SIZE = 100;

async function collections() {
  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB connection unavailable");
  return {
    imports: db.collection<ImportRecord>("knowledge_imports"),
    entries: db.collection<EntryRecord>("knowledge_entries"),
  };
}

export async function findReadingKnowledge(
  word: string,
  language: "en" | "fr",
) {
  const termNormalized = normalizeTerm(word);
  if (!termNormalized) return [];

  const { entries } = await collections();

  return entries
    .find(
      {
        kind: "reading_vocabulary",
        language,
        termNormalized,
      },
      {
        projection: { _id: 1, version: 1, data: 1 },
      },
    )
    .toArray();
}
export async function createKnowledgePreview(filename: string, fileHash: string, rows: ImportRow[], actor: string) {
  const { imports, entries } = await collections();
  const _id = new mongoose.Types.ObjectId().toHexString();
  const ids = rows.flatMap((row) => row.status === "valid" ? [row.entryId] : []);
  const existing = new Set((await entries.find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray())
    .map((entry) => entry._id));
  const previewRows = rows.map((row): ImportRow =>
    row.status === "valid" && existing.has(row.entryId)
      ? { line: row.line, status: "duplicate", term: row.data.term, message: "Định danh nghĩa đã có trong kho." }
      : row,
  );
  const counts = { valid: 0, duplicate: 0, invalid: 0 };
  for (const row of previewRows) counts[row.status] += 1;
  await imports.insertOne({
    _id, filename, fileHash, createdBy: actor, createdAt: new Date(), rows: previewRows, counts,
  });
  return _id;
}

export async function readKnowledgePreview(id: string, actor: string, requestedPage: number): Promise<ImportPreview | null> {
  const { imports } = await collections();
  const record = await imports.findOne({ _id: id, createdBy: actor });
  if (!record) return null;
  const pages = Math.max(1, Math.ceil(record.rows.length / PAGE_SIZE));
  const page = Math.min(pages, requestedPage);
  const commit = record.commit;
  return {
    id, filename: record.filename, page, pages, counts: record.counts,
    rows: record.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    status: !commit ? "preview" : commit.next < commit.lines.length ? "committing" : "completed",
    commit: commit ? {
      next: commit.next, total: commit.lines.length, inserted: commit.inserted, skipped: commit.skipped,
    } : null,
  };
}

export async function commitKnowledgeChunk(id: string, actor: string, excluded: number[] | undefined) {
  const { imports, entries } = await collections();
  const filter = { _id: id, createdBy: actor };
  let record = await imports.findOne(filter);
  if (!record) return "missing" as const;

  if (!record.commit) {
    if (!excluded) throw new KnowledgeInputError("Cần xác nhận những dòng sẽ nhập.");
    const validRows = record.rows.filter((row): row is ValidRow => row.status === "valid");
    const validLines = new Set(validRows.map((row) => row.line));
    if (excluded.some((line) => !validLines.has(line))) throw new KnowledgeInputError("Có dòng bỏ chọn không hợp lệ.");
    const excludedSet = new Set(excluded);
    const lines = validRows.filter((row) => !excludedSet.has(row.line)).map((row) => row.line);
    if (!lines.length) throw new KnowledgeInputError("Chọn ít nhất một dòng hợp lệ.");
    await imports.updateOne({ ...filter, commit: { $exists: false } }, {
      $set: { commit: { next: 0, inserted: 0, skipped: 0, lines, excluded } },
    });
    record = await imports.findOne(filter);
  }
  const commit = record?.commit;
  if (!record || !commit) return "missing" as const;
  if (excluded && JSON.stringify(excluded) !== JSON.stringify(commit.excluded)) return "conflict" as const;
  if (commit.next >= commit.lines.length) return "ok" as const;

  const chunk = new Set(commit.lines.slice(commit.next, commit.next + COMMIT_SIZE));
  const rows = record.rows.filter((row): row is ValidRow => row.status === "valid" && chunk.has(row.line));
  const timestamp = new Date();
  await entries.bulkWrite(rows.map((row) => ({
    updateOne: {
      filter: { _id: row.entryId },
      update: {
        $setOnInsert: {
          kind: "reading_vocabulary" as const,
          language: row.data.language, termNormalized: row.data.term,
          data: row.data, version: 1, approvedAt: timestamp, approvedBy: actor, revisions: [],
          source: { importId: id, filename: record.filename, fileHash: record.fileHash, line: row.line },
        }
      },
      upsert: true,
    },
  })), { ordered: false });
  // Khi chạy lại, vẫn tính các mục do lần nhập này tạo ra trước khi xảy ra lỗi một phần.
  const inserted = await entries.countDocuments({
    _id: { $in: rows.map((row) => row.entryId) }, "source.importId": id,
  });
  await imports.updateOne({ ...filter, "commit.next": commit.next }, {
    $inc: { "commit.next": rows.length, "commit.inserted": inserted, "commit.skipped": rows.length - inserted },
  });
  return "ok" as const;
}

function entryView(doc: Pick<EntryRecord, "_id" | "version" | "data" | "approvedAt">): KnowledgeEntry {
  return { id: doc._id, version: doc.version, data: doc.data, updatedAt: doc.approvedAt.toISOString() };
}

export async function listKnowledgeEntries(term: string, language: string, requestedPage: number) {
  const { entries } = await collections();
  const filter: mongoose.mongo.Filter<EntryRecord> = { kind: "reading_vocabulary" };
  if (term) filter.termNormalized = normalizeTerm(term);
  if (language === "en" || language === "fr") filter.language = language;
  const total = await entries.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, requestedPage);
  const docs = await entries.find(filter, { projection: { data: 1, version: 1, approvedAt: 1 } })
    .sort({ _id: 1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();
  return { items: docs.map(entryView), total, page, pages };
}

export async function listKnowledgeSources(actor: string): Promise<KnowledgeSource[]> {
  const { imports, entries } = await collections();
  const docs = await imports.find(
    { createdBy: actor },
    { projection: { filename: 1, createdAt: 1, counts: 1, commit: 1 } },
  ).sort({ createdAt: -1 }).limit(100).toArray();

  return Promise.all(docs.map(async (doc) => {
    const commit = doc.commit;
    const status = !commit
      ? "preview"
      : commit.next < commit.lines.length
        ? "committing"
        : "completed";
    const imported = status === "completed"
      ? await entries.countDocuments({ kind: "reading_vocabulary", "source.importId": doc._id })
      : 0;
    return {
      id: doc._id,
      filename: doc.filename,
      createdAt: doc.createdAt.toISOString(),
      counts: doc.counts,
      status,
      imported,
    };
  }));
}

const revisionFields = ["meaningVi", "ipa", "example", "contextHint", "audioUrl", "sourceUrl"] as const;

export async function reviseKnowledgeEntry(id: string, actor: string, version: number, changes: Record<string, unknown>) {
  const { entries } = await collections();
  const previous = await entries.findOne({ _id: id, kind: "reading_vocabulary" }, {
    projection: { version: 1, data: 1, approvedAt: 1, approvedBy: 1 },
  });
  if (!previous) return null;
  if (previous.version !== version) return "conflict" as const;

  const fields = Object.fromEntries(revisionFields.filter((key) => Object.hasOwn(changes, key))
    .map((key) => [key, changes[key]]));
  const data = validateKnowledgeData({ ...previous.data, ...fields });
  if (digest(JSON.stringify(data)) === digest(JSON.stringify(previous.data))) return entryView(previous);

  const now = new Date();
  const result = await entries.updateOne({ _id: id, version }, {
    $inc: { version: 1 },
    $set: { data, approvedAt: now, approvedBy: actor },
    $push: { revisions: { version, data: previous.data, approvedAt: previous.approvedAt, approvedBy: previous.approvedBy } },
  });
  return result.modifiedCount === 1 ? entryView({ _id: id, version: version + 1, data, approvedAt: now }) : "conflict";
}
