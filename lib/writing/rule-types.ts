export const ruleLanguages = ["en", "fr"] as const;
export const ruleLevels = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export const ruleCategories = ["grammar", "spelling", "sentence_structure", "vocabulary", "style"] as const;

export type WritingRuleInput = {
  id: string;
  language: typeof ruleLanguages[number];
  level: typeof ruleLevels[number];
  category: typeof ruleCategories[number];
  errorCode?: string;
  conceptKey?: string;
  title: string;
  ruleVi: string;
  incorrect: string;
  corrected: string;
};

export type WritingRuleView = WritingRuleInput & { version: number; searchable: boolean, updatedAt?: string };