export const taxonomy = {
 grammar: ["GRAM_SVA", "GRAM_TENSE", "GRAM_VERB_FORM", "GRAM_ARTICLE", "GRAM_PREPOSITION", "GRAM_PRONOUN", "GRAM_COUNTABILITY", "GRAM_AGREEMENT", "GRAM_OTHER"],
 spelling: ["SPELL_TYPO", "SPELL_ACCENT", "SPELL_CAPITALIZATION", "SPELL_OTHER"],
 sentence_structure: ["STRUCT_FRAGMENT", "STRUCT_RUN_ON", "STRUCT_WORD_ORDER", "STRUCT_OTHER"],
 vocabulary: ["VOCAB_WORD_CHOICE", "VOCAB_COLLOCATION", "VOCAB_FALSE_FRIEND", "VOCAB_OTHER"],
 style: ["CTX_COHERENCE", "CTX_COHESION", "CTX_REGISTER", "CTX_REDUNDANCY", "STYLE_OTHER"],
} as const;
export function validErrorCode(category: keyof typeof taxonomy, code: unknown): code is string {
 return typeof code === "string" && (taxonomy[category] as readonly string[]).includes(code);
}

export function normalizeErrorCode(category: keyof typeof taxonomy, code: unknown): string | undefined {
 if (typeof code !== "string") return undefined;
 const normalized = code.trim().replace(/[\s-]+/gu, "_").toUpperCase();
 return validErrorCode(category, normalized) ? normalized : undefined;
}
