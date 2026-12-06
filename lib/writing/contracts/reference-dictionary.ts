import type { WritingRuleReference } from "../rule-search";

export type ReferenceDictionaryEntry = {
  entryId: string;
  version: number;
  language?: WritingRuleReference["language"];
  level?: WritingRuleReference["level"];
  category?: WritingRuleReference["category"];
  errorCode?: string;
  title: string;
  ruleVi: string;
  examples: Array<{ incorrect: string; corrected: string }>;
};

export type ReferenceDictionary = Record<string, ReferenceDictionaryEntry>;

export type ReferenceDictionaryBuild = {
  dictionary: ReferenceDictionary;
  candidateReferenceIds: Record<string, string[]>;
  duplicateReferenceCount: number;
  uniqueReferenceCount: number;
};

function identity(reference: WritingRuleReference) {
  return `${reference.entryId}:${reference.version}`;
}

export function buildReferenceDictionary(
  candidates: ReadonlyArray<{
    feedbackId: string;
    references: readonly WritingRuleReference[];
  }>,
): ReferenceDictionaryBuild {
  const ordered = new Map<string, ReferenceDictionaryEntry>();
  const candidateReferenceIds: Record<string, string[]> = {};
  let duplicateReferenceCount = 0;

  for (const candidate of candidates) {
    const ids: string[] = [];
    for (const reference of candidate.references) {
      if (
        typeof reference.entryId !== "string"
        || reference.entryId.length === 0
        || reference.entryId.length > 160
        || !Number.isSafeInteger(reference.version)
        || reference.version < 1
        || typeof reference.title !== "string"
        || typeof reference.ruleVi !== "string"
        || !Array.isArray(reference.examples)
      ) continue;

      const key = identity(reference);
      if (!ordered.has(key)) {
        ordered.set(key, {
          entryId: reference.entryId,
          version: reference.version,
          language: reference.language,
          level: reference.level,
          category: reference.category,
          errorCode: reference.errorCode,
          title: reference.title,
          ruleVi: reference.ruleVi,
          examples: reference.examples.slice(0, 1).map(({ incorrect, corrected }) => ({
            incorrect,
            corrected,
          })),
        });
      } else {
        duplicateReferenceCount++;
      }
      const index = [...ordered.keys()].indexOf(key);
      const refId = `r${index + 1}`;
      if (!ids.includes(refId)) ids.push(refId);
    }
    candidateReferenceIds[candidate.feedbackId] = ids;
  }

  const dictionary: ReferenceDictionary = {};
  for (const [index, entry] of [...ordered.entries()].entries()) {
    dictionary[`r${index + 1}`] = entry[1];
  }
  return {
    dictionary,
    candidateReferenceIds,
    duplicateReferenceCount,
    uniqueReferenceCount: ordered.size,
  };
}

export function resolveReferenceDictionaryIds(
  ids: readonly unknown[],
  dictionary: ReferenceDictionary,
): WritingRuleReference[] {
  if (!Array.isArray(ids)) return [];
  const resolved = new Map<string, WritingRuleReference>();
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const entry = dictionary[id];
    if (!entry) continue;
    const reference: WritingRuleReference = {
      entryId: entry.entryId,
      version: entry.version,
      source: "metadata",
      language: entry.language,
      level: entry.level,
      category: entry.category,
      errorCode: entry.errorCode,
      title: entry.title,
      ruleVi: entry.ruleVi,
      examples: entry.examples,
    };
    resolved.set(`${entry.entryId}:${entry.version}`, reference);
  }
  return [...resolved.values()];
}

export function normalizeVerificationReferenceIds(
  rawVerifications: readonly unknown[],
  dictionary: ReferenceDictionary,
): unknown[] {
  return rawVerifications.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
    const record = raw as Record<string, unknown>;
    if (!Array.isArray(record.references)) return raw;
    const references: Array<{ entryId: string; version: number; verdict: "relevant" | "irrelevant" }> = [];
    for (const source of record.references) {
      if (!source || typeof source !== "object" || Array.isArray(source)) continue;
      const item = source as Record<string, unknown>;
      if (item.verdict !== "relevant" && item.verdict !== "irrelevant") continue;
      if (typeof item.referenceId === "string") {
        const resolved = resolveReferenceDictionaryIds([item.referenceId], dictionary);
        for (const reference of resolved) {
          references.push({
            entryId: reference.entryId,
            version: reference.version,
            verdict: item.verdict,
          });
        }
        continue;
      }
      if (typeof item.entryId === "string" && Number.isSafeInteger(item.version)) {
        const entry = Object.values(dictionary).find(candidate =>
          candidate.entryId === item.entryId
          && candidate.version === item.version,
        );
        if (!entry) continue;
        references.push({
          entryId: item.entryId,
          version: Number(item.version),
          verdict: item.verdict,
        });
      }
    }
    return { ...record, references };
  });
}
