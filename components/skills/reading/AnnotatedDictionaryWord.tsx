
"use client";

import { DictionaryWord } from "./DictionaryWord";

import type { ReactNode } from "react";

import type {
  ReadingAnnotation,
} from "@/lib/reading/annotation-utils";

import type {
  ReadingLanguage,
} from "@/lib/reading/vocabulary-types";

// =============================================================
// 1. COMPONENT PROPS
// =============================================================

type Props = {
  word: string;
  wordIndex: number;
  language: ReadingLanguage;
  annotations: readonly ReadingAnnotation[];
  hiddenAnswer?: boolean;
  children: ReactNode;
};

// =============================================================
// 2. ANNOTATED DICTIONARY WORD
// =============================================================

export function AnnotatedDictionaryWord({
  word,
  wordIndex,
  language,
  annotations,
  hiddenAnswer = false,
  children,
}: Props) {

  // -----------------------------------------------------------
  // 2.1. PROTECT CLOZE ANSWERS
  // -----------------------------------------------------------

  // Không hiển thị Dictionary Popup
  // đối với đáp án đang bị ẩn.

  if (hiddenAnswer) {
    return <>{children}</>;
  }

  // -----------------------------------------------------------
  // 2.2. FIND CONTEXTUAL ANNOTATION
  // -----------------------------------------------------------

  const matches = annotations.filter(
    annotation =>
      annotation.wordIndex === wordIndex &&
      annotation.surfaceText === word &&
      annotation.definition.language === language,
  );

  // -----------------------------------------------------------
  // 2.3. PRIORITY 1 — ALICE APPROVED KNOWLEDGE
  // -----------------------------------------------------------

  if (matches.length === 1) {
    return (
      <DictionaryWord
        entry={matches[0].definition}
        word={word}
      >
        {children}
      </DictionaryWord>
    );
  }

  // -----------------------------------------------------------
  // 2.4. PRIORITY 2 — LIVE WIKTAPI LOOKUP
  // -----------------------------------------------------------

  return (
    <DictionaryWord
      word={word}
      language={language}
    >
      {children}
    </DictionaryWord>
  );
}
