"use client";

import { SaveButton, useProgress } from "@/components/profile/library";

import { useEffect, useState, useRef } from "react";
import {
    ArrowLeft,
    ArrowRight,
    BookOpen,
    ChevronLeft,
    ChevronRight,
    Highlighter,
    Library,
    TextCursorInput,
    Undo2,
    Redo2,
} from "lucide-react";

import type {
    PublishedReading,
    PublishedReadingChapter,
    PublishedReadingSummary,
} from "@/lib/reading/published-types";

import { createPortal } from "react-dom";

import { tokenizeReadingText } from "@/lib/reading/normalizer";
import { SentenceReader } from "@/components/skills/reading/SentenceReader";
import { useDetailSelection, useResumePosition } from "@/components/skills/use-detail-selection";

type Language = "en" | "fr";
type ReadingKind = "passage" | "book";
type LanguageFilter = "all" | Language;

type ReadingItem = PublishedReading;
type ReadingChapter = PublishedReadingChapter;

import { AnnotatedDictionaryWord } from "@/components/skills/reading/AnnotatedDictionaryWord";
import type { ReadingAnnotation } from "@/lib/reading/annotation-utils";

const languages: Record<Language, string> = { en: "English", fr: "Français" };




type HighlightRange = {
    start: number;
    end: number;
};

function mergeHighlights(ranges: HighlightRange[]): HighlightRange[] {
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    const merged: HighlightRange[] = [];

    for (const range of sorted) {
        const last = merged[merged.length - 1];

        if (last && range.start <= last.end) {
            last.end = Math.max(last.end, range.end);
        } else {
            merged.push({ ...range });
        }
    }

    return merged;
}

// Cho phép bỏ tô riêng một phần của một vùng đã đánh dấu.

// Cả phần hiển thị lẫn phần chọn văn bản đều dùng cùng chuỗi này.
// Vì vậy vị trí của từ vẫn đúng khi có xuống dòng hoặc từ lặp lại.
function getChapterText(chapter: ReadingChapter) {
    return chapter.text;
}
// Đọc được cả highlight mới và các câu đã đánh dấu bằng phiên bản cũ.
function getChapterHighlights(
    chapter: ReadingChapter,
    saved: string[],
): HighlightRange[] {
    const prefix = `range:${chapter.id}:`;
    const ranges: HighlightRange[] = [];

    for (const value of saved) {
        if (!value.startsWith(prefix)) continue;

        const match = /^(\d+):(\d+)$/.exec(value.slice(prefix.length));
        if (!match) continue;

        const start = Number(match[1]);
        const end = Number(match[2]);

        if (start < end && end <= chapter.text.length) {
            ranges.push({ start, end });
        }
    }

    return mergeHighlights(ranges);
}

// Tách đúng phần được tô ngay cả khi người dùng chỉ chọn một phần của từ.
function paintText(text: string, offset: number, ranges: HighlightRange[]) {
    const end = offset + text.length;
    const parts: React.ReactNode[] = [];
    let cursor = offset;

    for (const range of ranges) {
        if (range.end <= offset) continue;
        if (range.start >= end) break;

        const from = Math.max(offset, range.start);
        const to = Math.min(end, range.end);

        if (cursor < from) {
            parts.push(text.slice(cursor - offset, from - offset));
        }

        parts.push(
            <mark key={from} className="rounded-sm bg-amber-200 text-inherit">
                {text.slice(from - offset, to - offset)}
            </mark>,
        );

        cursor = to;
    }

    if (cursor < end) parts.push(text.slice(cursor - offset));
    return parts;
}

function tokenizeWithOffsets(text: string) {
    let offset = 0;

    return tokenizeReadingText(text).map((token) => {
        const start = offset;
        offset += token.value.length;
        return { ...token, start };
    });
}

function ChapterWords({
    text,
    language,
    highlights,
    annotations = [],
}: {
    text: string;
    language: Language;
    highlights: HighlightRange[];
    annotations?: readonly ReadingAnnotation[];
}) {
    const tokens = tokenizeWithOffsets(text);

    return (
        <>
            {tokens.map(({ value, wordIndex, start }) => {
                const content = paintText(
                    value,
                    start,
                    highlights
                );

                if (wordIndex === null) {
                    return (
                        <span key={start}>
                            {content}
                        </span>
                    );
                }

                return (
                    <AnnotatedDictionaryWord
                        key={start}
                        word={value}
                        wordIndex={wordIndex}
                        language={language}
                        annotations={annotations}
                    >
                        {content}
                    </AnnotatedDictionaryWord>
                );
            })}
        </>
    );
}


function HighlightEditor({
    text,
    language,
    highlights,
    onChange,
    historySlot,
}: {
    text: string;
    language: Language;
    highlights: HighlightRange[];
    onChange: (next: HighlightRange[]) => void;
    historySlot: HTMLDivElement | null;
}) {
    const textRef = useRef<HTMLDivElement>(null);

    // Mỗi lần kéo được tính là một thao tác hoàn tác.
    const [undoStack, setUndoStack] = useState<HighlightRange[][]>([]);
    const [redoStack, setRedoStack] = useState<HighlightRange[][]>([]);

    function saveSelection() {
        const root = textRef.current;
        const selection = window.getSelection();

        if (!root || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
            return;
        }

        const range = selection.getRangeAt(0);

        // Chỉ nhận vùng chọn nằm trong nội dung bài đọc.
        if (
            !root.contains(range.startContainer) ||
            !root.contains(range.endContainer)
        ) {
            return;
        }

        // Tính vị trí từ đầu chương. Cách này dùng được cả khi vùng chọn
        // đi qua nhiều thẻ <mark> hoặc người dùng kéo ngược từ phải sang trái.
        const prefix = document.createRange();
        prefix.selectNodeContents(root);
        prefix.setEnd(range.startContainer, range.startOffset);

        const start = prefix.toString().length;
        const selectedText = range.toString();
        const end = start + selectedText.length;

        if (!selectedText.trim()) return;

        selection.removeAllRanges();

        // Tô lại vùng đã vàng hoàn toàn thì không tạo thêm một bước hoàn tác.
        if (highlights.some((item) => item.start <= start && item.end >= end)) {
            return;
        }

        const next = mergeHighlights([...highlights, { start, end }]);

        setUndoStack((previous) => [...previous, highlights]);
        setRedoStack([]);
        onChange(next);
    }

    function undo() {
        const previous = undoStack[undoStack.length - 1];
        if (!previous) return;

        setUndoStack((stack) => stack.slice(0, -1));
        setRedoStack((stack) => [...stack, highlights]);
        onChange(previous);
    }

    function redo() {
        const next = redoStack[redoStack.length - 1];
        if (!next) return;

        setRedoStack((stack) => stack.slice(0, -1));
        setUndoStack((stack) => [...stack, highlights]);
        onChange(next);
    }

    const iconButton =
        "inline-flex h-9 w-9 items-center justify-center rounded-lg border " +
        "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 " +
        "focus-visible:outline-violet-600 disabled:cursor-not-allowed disabled:opacity-35";

    return (
        <div className="w-full space-y-3">


            <div
                ref={textRef}
                lang={language}
                onMouseUp={saveSelection}
                className="cursor-text select-text whitespace-pre-wrap break-words text-base leading-7 text-slate-800 selection:bg-amber-300"
            >
                {paintText(text, 0, highlights)}
            </div>
            {historySlot && createPortal(
                <div
                    role="group"
                    aria-label="Lịch sử đánh dấu"
                    className="flex gap-1 border-l border-slate-200 pl-1 lg:flex-col lg:border-l-0 lg:border-t lg:pl-0 lg:pt-1"
                >
                    <button
                        type="button"
                        onClick={undo}
                        disabled={undoStack.length === 0}
                        aria-label="Hoàn tác đánh dấu"
                        title="Hoàn tác"
                        className={iconButton}
                    >
                        <Undo2 className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                        type="button"
                        onClick={redo}
                        disabled={redoStack.length === 0}
                        aria-label="Khôi phục đánh dấu"
                        title="Khôi phục"
                        className={iconButton}
                    >
                        <Redo2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>,
                historySlot,
            )}
        </div>

    );
}
function ClozePassage({
    text,
    language,
    blankPositions,
    annotations = [],
}: {
    text: string;
    language: Language;
    blankPositions: number[];
    annotations?: readonly ReadingAnnotation[];
}) {
    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [submitted, setSubmitted] = useState(false);

    const selected = new Set(blankPositions);

    const tokens = tokenizeReadingText(text).map(({ value, wordIndex }) => ({
        value,
        index: wordIndex ?? -1,
        blank: wordIndex !== null && selected.has(wordIndex),
    }));

    const blanks = tokens.filter((token) => token.blank);

    function normalize(value: string) {
        return value.trim().normalize("NFC").replaceAll("’", "'").toLocaleLowerCase(language);
    }

    function isCorrect(index: number, expected: string) {
        return normalize(answers[index] ?? "") === normalize(expected);
    }

    const correctCount = blanks.filter((token) =>
        isCorrect(token.index, token.value),
    ).length;

    return (
        <form
            className="w-full min-w-0 space-y-5"
            onSubmit={(event) => {
                event.preventDefault();
                setSubmitted(true);
            }}
        >
            <div
                lang={language}
                className="whitespace-pre-wrap break-words text-[14px] leading-4 text-slate-800"
            >
                {tokens.map((token, position) => {
                    if (token.index < 0) {
                        return <span key={position}>{token.value}</span>;
                    }

                    if (!token.blank) {
                        return (
                            <AnnotatedDictionaryWord
                                key={position}
                                word={token.value}
                                wordIndex={token.index}
                                language={language}
                                annotations={annotations}
                            >
                                {token.value}
                            </AnnotatedDictionaryWord>
                        );
                    }

                    const correct = isCorrect(token.index, token.value);
                    const color = !submitted
                        ? "border-violet-300 bg-violet-50"
                        : correct
                            ? "border-emerald-500 bg-emerald-50"
                            : "border-rose-400 bg-rose-50";

                    return (
                        <span key={position} className="inline-block">
                            <input
                                value={answers[token.index] ?? ""}
                                readOnly={submitted}
                                onChange={(event) => {
                                    const value = event.target.value;
                                    setAnswers((previous) => ({ ...previous, [token.index]: value }));
                                }}
                                aria-label={`Điền từ ở vị trí ${token.index + 1}`}
                                aria-invalid={submitted && !correct}
                                autoComplete="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                placeholder="___"
                                className={`mx-0.5 h-6 w-16 rounded-md border px-1 text-center text-sm leading-none ${color}`}
                            />
                            {submitted && !correct && (
                                <span className="mr-1 text-sm font-semibold text-rose-700">
                                    ({token.value})
                                </span>
                            )}
                        </span>
                    );
                })}
            </div>

            {blanks.length === 0 ? (
                <p className="text-sm text-slate-500">
                    Phần này chưa có từ được chọn để đục lỗ.
                </p>
            ) : submitted ? (
                <div className="flex items-center gap-4">
                    <p role="status" className="font-semibold text-[14px] text-slate-800">
                        Đúng {correctCount}/{blanks.length} từ
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            setAnswers({});
                            setSubmitted(false);
                        }}
                        className="cursor-pointer rounded-xl border border-slate-300 px-4 py-2 text-[14px] font-semibold"
                    >
                        Làm lại
                    </button>
                </div>
            ) : (
                <button
                    type="submit"
                    className="rounded-xl bg-violet-700 px-4 py-2 text-[14px] font-semibold text-white"
                >
                    Nộp bài
                </button>
            )}
        </form>
    );
}
// Reader được mount lại khi mở một bài khác.
// Đọc localStorage sau khi mount để tương thích với Next.js.
function ReadingDetail({
    item,
    onBack,
}: {
    item: ReadingItem;
    onBack: () => void;
}) {
    const resume = useResumePosition(item.chapters.length);
    const [chapterIndex, setChapterIndex] = useState(resume.index);
    useProgress("reading", item.id, item.title, chapterIndex, item.chapters.length);
    const [mode, setMode] = useState<"read" | "highlight" | "cloze">("read");
    const [historySlot, setHistorySlot] = useState<HTMLDivElement | null>(null);

    const highlightMode = mode === "highlight";

    const toolButton =
        "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full " +
        "text-slate-600 transition-colors hover:bg-slate-100 " +
        "focus-visible:outline-2 focus-visible:outline-violet-600 " +
        "aria-pressed:bg-violet-100 aria-pressed:text-violet-800 " +
        "disabled:cursor-not-allowed disabled:opacity-35";
    const [highlightIds, setHighlightIds] = useState<string[]>([]);
    const [storageReady, setStorageReady] = useState(false);
    const [storageError, setStorageError] = useState("");

    const storageKey = `alice-reading:highlights:v2:${item.id}:${item.revisionId}`;
    const chapter = item.chapters[chapterIndex];
    const isBook = item.kind === "book";

    useEffect(() => {
        let cancelled = false;

        queueMicrotask(() => {
            if (cancelled) return;

            try {
                const saved = localStorage.getItem(storageKey);
                if (saved) {
                    const parsed: unknown = JSON.parse(saved);
                    if (Array.isArray(parsed)) {
                        setHighlightIds(parsed.filter((id): id is string => typeof id === "string"));
                    }
                }
            } catch {
                setStorageError("Trình duyệt chưa đọc được các câu đã đánh dấu.");
            } finally {
                setStorageReady(true);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [storageKey]);
    if (!chapter) {
        return (
            <section className="space-y-3">
                <button
                    type="button"
                    onClick={onBack}
                    className="text-sm font-semibold text-violet-700"
                >
                    ← Tất cả bài đọc
                </button>
                <p className="text-sm text-slate-600">
                    Bài đọc này chưa có nội dung chương.
                </p>
            </section>
        );
    }

    const chapterText = getChapterText(chapter);
    const highlights = getChapterHighlights(chapter, highlightIds);

    function saveChapterHighlights(nextRanges: HighlightRange[]) {
        const prefix = `range:${chapter.id}:`;

        const nextIds = [
            ...highlightIds.filter((value) => !value.startsWith(prefix)),
            ...nextRanges.map(({ start, end }) => `${prefix}${start}:${end}`),
        ];

        setHighlightIds(nextIds);

        try {
            localStorage.setItem(storageKey, JSON.stringify(nextIds));
            setStorageError("");
        } catch {
            setStorageError(
                "Đã cập nhật đánh dấu trong phiên này, nhưng trình duyệt chưa lưu được.",
            );
        }
    }

    return (
        <section aria-labelledby="reading-title" className="mx-auto w-full max-w-5xl space-y-5">

            <div className="grid w-full min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_3.5rem] lg:gap-4">
                <aside
                    aria-label="Công cụ bài đọc"
                    className="flex w-fit items-center gap-1 rounded-full border border-slate-200 bg-white p-1.5 shadow-md lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:flex-col"
                >
                    <button
                        type="button"
                        disabled={!storageReady}
                        aria-label="Đánh dấu văn bản"
                        title="Đánh dấu văn bản"
                        aria-pressed={highlightMode}
                        className={toolButton}
                        onClick={() =>
                            setMode((current) => current === "highlight" ? "read" : "highlight")
                        }
                    >
                        <Highlighter className="h-5 w-5" aria-hidden="true" />
                    </button>

                    <span
                        aria-hidden="true"
                        className="h-6 w-px bg-slate-200 lg:h-px lg:w-7"
                    />

                    <button
                        type="button"
                        aria-label="Bài tập đục lỗ"
                        title="Bài tập đục lỗ"
                        aria-pressed={mode === "cloze"}
                        className={toolButton}
                        onClick={() =>
                            setMode((current) => current === "cloze" ? "read" : "cloze")
                        }
                    >
                        <TextCursorInput className="h-5 w-5" aria-hidden="true" />
                    </button>

                    {/* Hai nút hoàn tác và khôi phục xuất hiện ở đây khi bật đánh dấu. */}
                    <div
                        ref={setHistorySlot}
                        className="flex items-center gap-1 empty:hidden lg:flex-col"
                    />
                </aside>
                <article className="min-w-0 w-full overflow-hidden rounded-3xl border border-slate-200 bg-white lg:col-start-1 lg:row-start-1">
                    <header className="border-b border-slate-200 px-5 py-6 sm:px-10">
                        {/* <p className="mb-2 text-sm font-semibold text-violet-700">
                        {languages[item.language]} · {item.level} · {isBook ? "Sách" : "Đoạn văn"}
                    </p> */}
                        <div className="mb-3 flex items-center justify-between gap-3">
                            <button
                                type="button"
                                onClick={onBack}
                                className="mr-4 inline-flex items-center gap-2 text-sm font-semibold text-violet-700 hover:underline"
                            >
                                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                                Tất cả bài đọc
                            </button>
                            <SaveButton compact item={{ kind: "reading", id: item.id, title: item.title }} />
                        </div>
                        <h1
                            id="reading-title"
                            lang={item.language}
                            className="text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl"
                        >
                            {item.title}
                        </h1>

                        {isBook && (
                            <label className="mt-5 flex flex-wrap items-center gap-3 text-sm text-slate-700">
                                <span className="font-semibold">Chọn chương</span>
                                <select
                                    value={chapterIndex}
                                    onChange={(event) => setChapterIndex(Number(event.target.value))}
                                    className="max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                                >
                                    {item.chapters.map((part, index) => (
                                        <option key={part.id} value={index}>
                                            {index + 1}. {part.title}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}
                    </header>

                    <div className="px-5 py-6 sm:px-10 sm:py-8">
                        <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
                            {mode === "highlight" ? (
                                <HighlightEditor
                                    key={`${item.id}:${item.revisionId}:${chapter.id}`}
                                    text={chapterText}
                                    language={item.language}
                                    highlights={highlights}
                                    onChange={saveChapterHighlights}
                                    historySlot={historySlot}
                                />
                            ) : isBook ? (
                                <SentenceReader
                                    key={`${item.id}:${item.revisionId}:${chapter.id}:${mode}`}
                                    materialId={item.id}
                                    revisionId={item.revisionId}
                                    chapterId={chapter.id}
                                    language={item.language}
                                    text={chapterText}
                                    cloze={mode === "cloze"}
                                    blankPositions={chapter.blankPositions ?? []}
                                    highlights={highlights}
                                    annotations={chapter.annotations ?? []}
                                />
                            ) : mode === "cloze" ? (
                                <ClozePassage
                                    key={`${item.id}:${item.revisionId}:${chapter.id}`}
                                    text={chapterText}
                                    language={item.language}
                                    blankPositions={chapter.blankPositions ?? []}
                                    annotations={chapter.annotations ?? []}
                                />
                            ) : (
                                <div
                                    lang={item.language}
                                    className="w-full min-w-0 whitespace-pre-wrap break-words text-[14px] leading-4 text-slate-800"
                                >
                                    <ChapterWords
                                        key={`${item.revisionId}:${chapter.id}`}
                                        text={chapterText}
                                        language={item.language}
                                        highlights={highlights}
                                        annotations={chapter.annotations ?? []}
                                    />
                                </div>
                            )}

                            {storageError && (
                                <p role="status" className="mt-4 text-sm text-amber-800">
                                    {storageError}
                                </p>
                            )}
                        </div>

                        {isBook && (
                            <nav
                                aria-label="Điều hướng chương"
                                className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-4 sm:px-10"
                            >
                                <button
                                    type="button"
                                    disabled={chapterIndex === 0}
                                    onClick={() => setChapterIndex((index) => index - 1)}
                                    className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-35"
                                >
                                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                                    Chương trước
                                </button>

                                <span className="text-sm text-slate-500">
                                    {chapterIndex + 1}/{item.chapters.length}
                                </span>

                                <button
                                    type="button"
                                    disabled={chapterIndex === item.chapters.length - 1}
                                    onClick={() => setChapterIndex((index) => index + 1)}
                                    className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-35"
                                >
                                    Chương tiếp
                                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                </button>
                            </nav>
                        )}
                    </div>
                </article>
            </div>
        </section>
    );

}
function PublishedReadingDetail({
    id,
    onBack,
}: {
    id: string;
    onBack: () => void;
}) {
    const [item, setItem] = useState<ReadingItem | null>(null);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function load() {
            try {
                const response = await fetch(
                    `/api/skills/reading/${encodeURIComponent(id)}`,
                    { cache: "no-store", signal: controller.signal },
                );

                const data = await response.json().catch(() => null);

                if (!response.ok || !data?.item) {
                    throw new Error(data?.error || "Không mở được bài đọc.");
                }

                if (!controller.signal.aborted) setItem(data.item);
            } catch (cause) {
                if (!controller.signal.aborted) {
                    setError(cause instanceof Error ? cause.message : "Không mở được bài đọc.");
                }
            }
        }

        void load();
        return () => controller.abort();
    }, [id, attempt]);

    if (item) {
        return (
            <ReadingDetail
                key={`${item.id}:${item.revisionId}`}
                item={item}
                onBack={onBack}
            />
        );
    }

    return (
        <section className="space-y-4">
            <button
                type="button"
                onClick={onBack}
                className="text-sm font-semibold text-violet-700"
            >
                ← Quay về thư viện
            </button>

            {error ? (
                <div className="space-y-2">
                    <p role="alert" className="text-sm text-rose-700">{error}</p>
                    <button
                        type="button"
                        onClick={() => {
                            setError("");
                            setAttempt((value) => value + 1);
                        }}
                        className="text-sm font-semibold text-violet-700"
                    >
                        Thử tải lại
                    </button>
                </div>
            ) : (
                <p role="status" className="text-sm text-slate-500">
                    Đang mở bài đọc…
                </p>
            )}
        </section>
    );
}
export default function ReadingPractice() {
    const [kind, setKind] = useState<ReadingKind>("passage");
    const [language, setLanguage] = useState<LanguageFilter>("all");
    const { selectedId, openDetail, closeDetail } = useDetailSelection("readingId");

    const [readingItems, setReadingItems] = useState<PublishedReadingSummary[]>([]);
    const [listStatus, setListStatus] = useState<"loading" | "ready" | "error">("loading");
    const [listError, setListError] = useState("");
    const [listAttempt, setListAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function loadReadingList() {
            try {
                const response = await fetch("/api/skills/reading", {
                    cache: "no-store",
                    signal: controller.signal,
                });

                const data = await response.json().catch(() => null);

                if (!response.ok || !Array.isArray(data?.items)) {
                    throw new Error(data?.error || "Không tải được thư viện Reading.");
                }

                if (controller.signal.aborted) return;

                setReadingItems(data.items);
                setListError("");
                setListStatus("ready");
            } catch (error) {
                if (controller.signal.aborted) return;

                setListError(
                    error instanceof Error ? error.message : "Không kết nối được máy chủ.",
                );
                setListStatus("error");
            }
        }

        void loadReadingList();
        return () => controller.abort();
    }, [listAttempt]);

    const visibleItems = readingItems.filter(
        (item) =>
            item.kind === kind &&
            (language === "all" || item.language === language),
    );

    if (selectedId) {
        return (
            <PublishedReadingDetail
                key={selectedId}
                id={selectedId}
                onBack={() => {
                    closeDetail();
                    setListStatus("loading");
                    setListAttempt((value) => value + 1);
                }}
            />
        );
    }

    if (listStatus === "loading") {
        return <p role="status" className="text-sm text-slate-500">Đang tải thư viện Reading…</p>;
    }

    if (listStatus === "error") {
        return (
            <div className="space-y-2">
                <p role="alert" className="text-sm text-rose-700">{listError}</p>
                <button
                    type="button"
                    className="text-sm font-semibold text-violet-700"
                    onClick={() => {
                        setListStatus("loading");
                        setListAttempt((value) => value + 1);
                    }}
                >
                    Thử tải lại
                </button>
            </div>
        );
    }
    return (
        <section aria-labelledby="reading-heading" className="min-w-0 w-full  space-y-4">

            <div className="flex flex-wrap items-center justify-between gap-4 border-slate-200 pb-4">
                <div
                    role="group"
                    aria-label="Loại bài đọc"
                    className="inline-flex rounded-2xl bg-slate-100 p-1"
                >
                    {(["passage", "book"] as const).map((value) => {
                        const Icon = value === "passage" ? BookOpen : Library;
                        const active = kind === value;

                        return (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setKind(value)}
                                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ${active
                                    ? "bg-white text-violet-800 shadow-sm"
                                    : "text-slate-600 hover:text-slate-950"
                                    }`}
                            >
                                <Icon className="h-4 w-4" aria-hidden="true" />
                                {value === "passage" ? "Đoạn văn" : "Sách"}
                            </button>
                        );
                    })}
                </div>

                {/* Bộ lọc ngôn ngữ - Bên trái */}
                <div
                    role="group"
                    aria-label="Lọc theo ngôn ngữ"
                    className="flex flex-wrap gap-2"
                >
                    {(["all", "en", "fr"] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={language === value}
                            onClick={() => setLanguage(value)}
                            className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 aria-pressed:border-violet-700 aria-pressed:bg-violet-700 aria-pressed:text-white"
                        >
                            {value === "all" ? "Tất cả" : languages[value]}
                        </button>
                    ))}
                </div>
            </div>

            {visibleItems.length ? (
                <ul className="grid gap-4 md:grid-cols-2">
                    {visibleItems.map((item) => (
                        <li
                            key={item.id}
                            className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
                        >
                            <p className="text-sm font-semibold text-violet-700">
                                {languages[item.language]} · {item.level}
                                {item.kind === "book" && ` · ${item.chapterCount} chương`}
                            </p>

                            <h2
                                lang={item.language}
                                className="mt-3 text-xl font-bold tracking-tight text-slate-950"
                            >
                                {item.title}
                            </h2>

                            <p className="mt-2 flex-1 text-sm leading-6 text-slate-600">
                                {item.description}
                            </p>

                            <button
                                type="button"
                                onClick={() => openDetail(item.id)}
                                className="mt-5 inline-flex items-center gap-2 self-start rounded-xl bg-violet-50 px-4 py-2.5 text-sm font-semibold text-violet-800 hover:bg-violet-100"
                            >
                                {item.kind === "book" ? "Mở sách" : "Đọc đoạn văn"}
                                <span className="sr-only">{item.title}</span>
                                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="rounded-2xl flex items-center justify-center p-6 text-sm text-slate-600">
                    Chưa có bài đọc cho ngôn ngữ đã chọn.
                </p>
            )}
        </section>
    );
}