"use client";
import {
    useMemo,
    useState,
    type ReactNode,
    type Ref,
} from "react";
import { tokenizeReadingText } from "@/lib/reading/normalizer";
import type { ReadingAnnotation } from "@/lib/reading/annotation-utils";
import { AnnotatedDictionaryWord } from "./AnnotatedDictionaryWord";
import { useSentenceAudio } from "./useSentenceAudio";

type Highlight = { start: number; end: number };

type Props = {
    materialId: string;
    revisionId: string;
    chapterId: string;
    language: "en" | "fr";
    text: string;
    cloze: boolean;
    blankPositions: number[];
    highlights: Highlight[];
    annotations?: readonly ReadingAnnotation[];
    highlightMode?: boolean;
    readingTextRef?: Ref<HTMLDivElement>;
};

function normalizeAnswer(value: string, language: string) {
    return value
        .trim()
        .normalize("NFC")
        .replaceAll("’", "'")
        .toLocaleLowerCase(language);
}
function tokenizeWithOffsets(text: string) {
    let offset = 0;

    return tokenizeReadingText(text).map(token => {
        const start = offset;

        offset += token.value.length;

        return {
            ...token,
            start,
            end: offset,
        };
    });
}

function paint(value: string, start: number, highlights: Highlight[]) {
    const end = start + value.length;
    const parts: ReactNode[] = [];
    let cursor = start;

    for (const range of highlights) {
        if (range.end <= cursor) continue;
        if (range.start >= end) break;

        const from = Math.max(cursor, range.start);
        const to = Math.min(end, range.end);
        if (to <= from) continue;

        parts.push(value.slice(cursor - start, from - start));
        parts.push(
            <mark key={from} className="bg-amber-200 text-inherit">
                {value.slice(from - start, to - start)}
            </mark>,
        );
        cursor = to;
    }

    parts.push(value.slice(cursor - start));
    return parts;
}
export function SentenceReader({
    materialId,
    revisionId,
    chapterId,
    language,
    text,
    cloze,
    blankPositions,
    highlights,
    annotations = [],
    highlightMode = false,
    readingTextRef,
}: Props) {
    const speech = useSentenceAudio(materialId, revisionId, chapterId, text);
    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [submitted, setSubmitted] = useState(false);

    const blanks = new Set(blankPositions);
    const ranges = [...highlights].sort((a, b) => a.start - b.start);
    const nodes: ReactNode[] = [];

    let previousEnd = 0;


    const chapterTokens = useMemo(
        () => tokenizeWithOffsets(text),
        [text],
    );

    const wordTokens = chapterTokens.filter(
        token => token.wordIndex !== null,
    );

    const visibleBlanks = wordTokens.filter(
        token =>
            token.wordIndex !== null &&
            blanks.has(token.wordIndex),
    ).length;

    const correct = wordTokens.reduce((count, token) => {
        const index = token.wordIndex;

        if (index === null || !blanks.has(index)) {
            return count;
        }

        return normalizeAnswer(
            answers[index] ?? "",
            language,
        ) === normalizeAnswer(token.value, language)
            ? count + 1
            : count;
    }, 0);


    for (const sentence of speech.sentences) {
        nodes.push(text.slice(previousEnd, sentence.start));
        previousEnd = sentence.end;

        const tokensInSentence = chapterTokens.filter(
            token =>
                token.start >= sentence.start &&
                token.end <= sentence.end,
        );

        const tokens = tokensInSentence.map(token => {
            const start = token.start;

            const marked = paint(
                token.value,
                start,
                ranges,
            );

            if (token.wordIndex === null) {
                return <span key={start}>{marked}</span>;
            }

            const index = token.wordIndex;

 

            if (cloze && blanks.has(index)) {
                const answer = answers[index] ?? "";
                const isCorrect =
                    normalizeAnswer(answer, language) ===
                    normalizeAnswer(token.value, language);

                return (
                    <span key={start}>
                        <input
                            aria-label={`Điền từ ở vị trí ${index + 1}`}
                            aria-invalid={submitted && !isCorrect}
                            value={answer}
                            readOnly={submitted}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder="___"
                            className="mx-0.5 h-6 w-16 rounded-md border border-violet-300 px-1 text-center text-sm leading-none aria-[invalid=true]:border-red-500"
                            onChange={(event) => {
                                const value = event.target.value;
                                setAnswers((previous) => ({ ...previous, [index]: value }));
                            }}
                        />
                        {submitted && !isCorrect && (
                            <span className="text-red-700"> ({token.value})</span>
                        )}
                    </span>
                );
            }

            if (highlightMode) {
                return <span key={start}>{marked}</span>;
            }

            return (
                <span
                    key={start}
                    onClick={(event) => {
                        // Popup từ điển render qua portal; bấm bên trong popup
                        // không được kích hoạt lại audio của câu.
                        if (
                            event.target instanceof Node &&
                            event.currentTarget.contains(event.target) &&
                            !window.getSelection()?.toString()
                        ) {
                            speech.play(sentence.id);
                        }
                    }}
                >
                    <AnnotatedDictionaryWord
                        word={token.value}
                        wordIndex={index}
                        language={language}
                        annotations={annotations}
                    >
                        {marked}
                    </AnnotatedDictionaryWord>
                </span>
            );
        });

        nodes.push(
            <span
                key={`sentence-${sentence.id}`}
                data-sentence-id={sentence.id}
                className={
                    speech.isPlaying(sentence.id) ? "rounded bg-violet-200" : undefined
                }
            >
                {tokens}
            </span>,
        );
    }

    nodes.push(text.slice(previousEnd));

    return (
        <div className="w-full space-y-3">
            <div
                ref={readingTextRef}
                data-reading-text
                lang={language}
                className="whitespace-pre-wrap break-words leading-7"
            >
                {nodes}
            </div>

            {speech.error && (
                <p role="status" className="text-sm text-amber-800">
                    {speech.error}
                </p>
            )}

            {cloze && visibleBlanks > 0 && (
                <div className="flex items-center gap-3">
                    {submitted && (
                        <span role="status">
                            Đúng {correct}/{visibleBlanks} từ
                        </span>
                    )}

                    <button
                        type="button"
                        className="rounded-lg bg-violet-700 px-4 py-2 text-white"
                        onClick={() => {
                            if (submitted) setAnswers({});
                            setSubmitted(!submitted);
                        }}
                    >
                        {submitted ? "Làm lại" : "Nộp bài"}
                    </button>
                </div>
            )}

            {cloze && visibleBlanks === 0 && (
                <p>Phần này chưa có từ được chọn để đục lỗ.</p>
            )}
        </div>
    );
}