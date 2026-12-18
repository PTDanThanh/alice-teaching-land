import type { WritingLanguage, WritingLevel } from "./types";
import type { WritingRuleInput } from "./rule-types";

export type ImportedNote = {
  index: number;
  kind: "error" | "suggestion" | "strength";
  category: WritingRuleInput["category"] | "expression";
  original: string;
  corrected?: string;
  explanation: string;
};

export type ImportedTopic = {
  title: string;
  language: WritingLanguage;
  level: WritingLevel;
  instructions: string;
  original: string;
  annotated: string;
  sample: string;
  rubricNotes: string[];
  notes: ImportedNote[];
};

export type AdminWritingTopic = {
  id: string;
  title: string;
  instructions: string;
  sample: string;
  language: WritingLanguage;
  level: WritingLevel;
  status: "draft" | "published";
  version: number;
  readers: number;
  submissions: number;
  training?: ImportedTopic;
};

export function importedRuleId(language: WritingLanguage, topicId: string, index: number) {
  return `writing:${language}:import-${topicId}-${index}`;
}
