export const knowledgeColumns = [
  "term", "language", "partOfSpeech", "meaningVi", "senseId",
  "ipa", "example", "contextHint", "audioUrl", "sourceUrl",
] as const;

export type KnowledgeColumn = typeof knowledgeColumns[number];
export type KnowledgeData = Record<KnowledgeColumn, string>;
export type ImportRow =
  | { line: number; status: "valid"; data: KnowledgeData; entryId: string }
  | { line: number; status: "duplicate" | "invalid"; term: string; message: string };

export type ImportPreview = {
  id: string;
  filename: string;
  status: "preview" | "committing" | "completed";
  counts: { valid: number; invalid: number; duplicate: number };
  commit: { next: number; total: number; inserted: number; skipped: number } | null;
  page: number;
  pages: number;
  rows: ImportRow[];
};

export type KnowledgeEntry = {
  id: string;
  version: number;
  data: KnowledgeData;
  updatedAt: string;
};

export type KnowledgeSource = {
  id: string;
  filename: string;
  createdAt: string;
  counts: ImportPreview["counts"];
  status: "preview" | "committing" | "completed";
  imported: number;
};
