import "server-only";

import type { WritingPromptSnapshot } from "../types";
import type { WritingChunk, WritingSentence } from "../preprocess";
import { buildWritingChunks, segmentWritingSentences } from "../preprocess";
import {
  WRITING_INSTRUCTIONS_CRITERION,
  WRITING_WORD_LIMIT_CRITERION,
} from "../types";
import { MAX_WRITING_FEEDBACK } from "../detection-contract";

export type AssessmentSnapshot = Omit<WritingPromptSnapshot, "promptId">;

export type AssessmentContext = {
  requestId: string;
  revisionId: string;
  originalText: string;
  prompt: AssessmentSnapshot;
  promptWithCriteria: AssessmentSnapshot;
  sentences: WritingSentence[];
  chunks: WritingChunk[];
  limit: number;
  wordLimitFeedback?: import("../types").WritingFeedback;
};

export function countWritingWords(
  text: string,
  language: AssessmentSnapshot["language"],
) {
  return Array.from(new Intl.Segmenter(language, { granularity: "word" }).segment(text))
    .filter(({ isWordLike }) => isWordLike).length;
}

export function createAssessmentContext(
  text: string,
  prompt: AssessmentSnapshot,
  revisionId: string,
  wordLimitFeedback?: import("../types").WritingFeedback,
): AssessmentContext {
  const sentences = segmentWritingSentences(text, prompt.language);
  const chunks = buildWritingChunks(sentences, prompt.language);
  const criteria = prompt.criteria.length
    ? prompt.criteria
    : [{ id: WRITING_INSTRUCTIONS_CRITERION, description: prompt.instructions }];
  const promptWithCriteria = { ...prompt, criteria };
  const limit = MAX_WRITING_FEEDBACK - (wordLimitFeedback ? 1 : 0);

  return {
    requestId: revisionId,
    revisionId,
    originalText: text,
    prompt,
    promptWithCriteria,
    sentences,
    chunks,
    limit,
    wordLimitFeedback,
  };
}

export { WRITING_WORD_LIMIT_CRITERION };
