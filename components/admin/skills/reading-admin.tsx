"use client";

import { useEffect, useRef, useState } from "react";
import {
    BookOpen,
    Eye,
    FileText,
    Headphones,
    Pencil,
    Plus,
    Save,
    Sparkles,
    Trash2,
} from "lucide-react";

import { DictionaryWord } from "@/components/skills/reading/DictionaryWord";
import { tokenizeReadingText } from "@/lib/reading/normalizer";
import type { ReadingAnnotation } from "@/lib/reading/annotation-utils";

import { ChapterSpeech } from "@/components/admin/skills/reading/ChapterSpeech";

import { VocabularyPanel } from "@/components/admin/skills/reading/VocabularyPanel";

type Kind = "passage" | "book";
type Language = "en" | "fr";
type Level = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
type EditorTab = "content" | "blanks" | "vocabulary";

type Chapter = {
    id: string;
    title: string;
    text: string;

    // Vị trí từ trong chương, tính từ 0 và bỏ qua dấu câu.
    blankPositions: number[];

    // URL audio của riêng chương này.
    audioUrl: string;
};

type ReadingDraft = {
    id: string;
    kind: Kind;
    title: string;
    description: string;
    language: Language;
    level: Level;
    chapters: Chapter[];
    updatedAt: string;
    version?: number;
    publishedRevisionId?: string | null;
};

const LEVELS: Level[] = ["A1", "A2", "B1", "B2", "C1", "C2"];

const inputClass =
    "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100";

const secondaryButton =
    "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";

const primaryButton =
    "inline-flex items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-40";

function newChapter(number: number): Chapter {
    return {
        id: crypto.randomUUID(),
        title: `Chương ${number}`,
        text: "",
        blankPositions: [],
        audioUrl: "",
    };
}

function newDraft(kind: Kind): ReadingDraft {
    return {
        id: crypto.randomUUID(),
        kind,
        title: "",
        description: "",
        language: "en",
        level: "A1",
        chapters: [newChapter(1)],
        updatedAt: "",
    };
}

function isValidAudioUrl(value: string) {
    if (!value.trim()) return true;

    try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
    } catch {
        return false;
    }
}

function formatUpdatedAt(value: string) {
    if (!value) return "Chưa lưu";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Chưa cập nhật";

    return new Intl.DateTimeFormat("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    }).format(date);
}

function validateDraft(draft: ReadingDraft) {
    if (!draft.title.trim()) {
        return draft.kind === "book" ? "Hãy nhập tên sách." : "Hãy nhập tiêu đề đoạn văn.";
    }

    for (const [index, chapter] of draft.chapters.entries()) {
        if (draft.kind === "book" && !chapter.title.trim()) {
            return `Chương ${index + 1} chưa có tên.`;
        }

        if (draft.kind === "book" && !isValidAudioUrl(chapter.audioUrl)) {
            return `Liên kết audio của chương ${index + 1} cần bắt đầu bằng https:// hoặc http://.`;
        }
    }

    return "";
}

function isReadingAnnotation(value: unknown): value is ReadingAnnotation {
    if (
        typeof value !== "object" ||
        value === null ||
        !("wordIndex" in value) ||
        !("surfaceText" in value) ||
        !("contextKey" in value) ||
        !("definition" in value)
    ) {
        return false;
    }

    const definition = value.definition;
    if (
        typeof definition !== "object" ||
        definition === null ||
        !("language" in definition) ||
        !("meaningVi" in definition) ||
        !("partOfSpeechVi" in definition) ||
        !("ipa" in definition) ||
        !("accent" in definition) ||
        !("audioUrl" in definition) ||
        !("sourceUrl" in definition)
    ) {
        return false;
    }

    return (
        typeof value.wordIndex === "number" &&
        Number.isSafeInteger(value.wordIndex) &&
        typeof value.surfaceText === "string" &&
        typeof value.contextKey === "string" &&
        (definition.language === "en" || definition.language === "fr") &&
        typeof definition.meaningVi === "string" &&
        typeof definition.partOfSpeechVi === "string" &&
        typeof definition.ipa === "string" &&
        typeof definition.accent === "string" &&
        typeof definition.audioUrl === "string" &&
        typeof definition.sourceUrl === "string" &&
        (!("example" in definition) || typeof definition.example === "string")
    );
}

function isAttachmentResponse(
    value: unknown,
    previousVersion: number,
): value is { version: number; annotations: ReadingAnnotation[] } {
    return (
        typeof value === "object" &&
        value !== null &&
        "version" in value &&
        typeof value.version === "number" &&
        value.version === previousVersion + 1 &&
        "annotations" in value &&
        Array.isArray(value.annotations) &&
        value.annotations.every(isReadingAnnotation)
    );
}

// Một thẻ dùng cho cả chế độ chọn từ và xem thử bài đục lỗ.
function WordPanel({
    chapter,
    language,
    preview,
    onToggle,
}: {
    chapter: Chapter;
    language: Language;
    preview: boolean;
    onToggle: (position: number) => void;
}) {
    const tokens = tokenizeReadingText(chapter.text);
    const selected = new Set(chapter.blankPositions);

    if (!chapter.text.trim()) {
        return (
            <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">
                Nhập nội dung ở tab Soạn bài để {preview ? "xem thử bài đọc" : "chọn từ đục lỗ"}.
            </p>
        );
    }

    return (
        <div
            lang={language}
            className="whitespace-pre-wrap break-words rounded-2xl border border-slate-200 bg-white p-4 text-base leading-10 text-slate-800 sm:p-6"
        >
            {tokens.map(({ value, wordIndex }, tokenIndex) => {
                if (wordIndex === null) {
                    return <span key={tokenIndex}>{value}</span>;
                }

                const isBlank = selected.has(wordIndex);

                if (preview) {
                    return isBlank ? (
                        <input
                            key={tokenIndex}
                            aria-label={`Điền từ ở vị trí ${wordIndex + 1}`}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="___"
                            className="mx-0.5 inline-block w-24 rounded-lg border border-violet-300 bg-violet-50 px-2 py-0.5 text-center text-sm leading-7 outline-none focus:ring-2 focus:ring-violet-400"
                        />
                    ) : (
                        <DictionaryWord key={tokenIndex} language={language} word={value}>
                            {value}
                        </DictionaryWord>
                    );
                }

                return (
                    <button
                        key={tokenIndex}
                        type="button"
                        aria-pressed={isBlank}
                        onClick={() => onToggle(wordIndex)}
                        className={`rounded px-0.5 leading-7 focus-visible:outline-violet-600 ${isBlank
                            ? "bg-violet-200 font-semibold text-violet-950 underline decoration-violet-500 underline-offset-4"
                            : "hover:bg-violet-50"
                            }`}
                    >
                        {value}
                    </button>
                );
            })}
        </div>
    );
}

function ImportReadingText({
    onImport,
}: {
    onImport: (text: string) => void;
}) {
    const [fileName, setFileName] = useState("");
    const [content, setContent] = useState("");
    const [message, setMessage] = useState("");
    const [isReading, setIsReading] = useState(false);
    const requestId = useRef(0);

    async function readFile(file: File) {
        const id = ++requestId.current;
        const extension = file.name.split(".").pop()?.toLowerCase();

        setFileName("");
        setContent("");
        setMessage("");
        setIsReading(false);

        if (!extension || !["txt", "doc", "docx", "pdf"].includes(extension)) {
            setMessage("Hãy chọn tệp .txt, .doc, .docx hoặc .pdf.");
            return;
        }

        if (file.size === 0 || file.size > 10 * 1024 * 1024) {
            setMessage(
                file.size === 0 ? "Tệp đang trống." : "Hãy chọn tệp tối đa 10 MB.",
            );
            return;
        }

        setIsReading(true);

        try {
            let text: string;

            if (extension === "txt") {
                const bytes = await file.arrayBuffer();
                text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } else {
                const response = await fetch(
                    `/api/admin/skills/reading/import-text?format=${extension}`,
                    {
                        method: "POST",
                        body: file,
                    },
                );

                const data = await response.json().catch(() => null);

                if (!response.ok || typeof data?.text !== "string") {
                    throw new Error(data?.error || "Không trích xuất được nội dung tệp.");
                }

                text = data.text;
            }

            // Nếu admin vừa chọn tệp khác, chỉ hiển thị kết quả của tệp mới nhất.
            if (id !== requestId.current) return;

            text = text.replace(/\r\n?/g, "\n");

            if (!text.trim()) {
                setMessage("Tệp không có nội dung văn bản để nhập.");
                return;
            }

            setFileName(file.name);
            setContent(text);
        } catch (error) {
            if (id !== requestId.current) return;

            setMessage(
                extension === "txt"
                    ? "Không đọc được TXT. Hãy lưu lại tệp dưới dạng UTF-8."
                    : error instanceof Error
                        ? error.message
                        : "Không đọc được tài liệu. Hãy thử lại.",
            );
        } finally {
            if (id === requestId.current) setIsReading(false);
        }
    }

    return (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <label className="block space-y-1.5">
                <span className="text-sm font-semibold text-violet-900">
                    Nhập nội dung từ tệp TXT, DOC, DOCX hoặc PDF
                </span>
                <input
                    type="file"
                    accept=".txt,.doc,.docx,.pdf"
                    onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        if (file) void readFile(file);
                        event.currentTarget.value = "";
                    }}
                    className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-violet-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-violet-800"
                />
            </label>

            {fileName && (
                <p className="text-xs text-slate-500">
                    Tệp đã chọn: {fileName}
                </p>
            )}
            {isReading && (
                <p role="status" className="text-sm text-slate-600">
                    Đang đọc nội dung tệp…
                </p>
            )}
            {message && (
                <p role="alert" className="text-sm text-rose-700">
                    {message}
                </p>
            )}
            {content && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-slate-600">
                        Đã trích xuất {content.trim().length} ký tự.
                    </p>
                    <button
                        type="button"
                        onClick={() => onImport(content)}
                        className={primaryButton}
                    >
                        Dùng nội dung này
                    </button>
                </div>
            )}
        </div>
    );
}

function ReadingEditor({
    initial,
    onBack,
    onSave,
    onPublish,
}: {
    initial: ReadingDraft;
    onBack: () => void;
    onSave: (draft: ReadingDraft) => Promise<ReadingDraft>;
    onPublish: (draft: ReadingDraft) => Promise<ReadingDraft>;
}) {

    const [form, setForm] = useState(initial);
    const [chapterId, setChapterId] = useState(initial.chapters[0].id);
    const [tab, setTab] = useState<EditorTab>("content");
    const [message, setMessage] = useState("");
    const [dirty, setDirty] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    const [isPublishing, setIsPublishing] = useState(false);

    const busy = isSaving || isPublishing;

    const currentVersionPublished =
        form.version !== undefined &&
        form.publishedRevisionId === `${form.id}:v${form.version}`;

    const canPublish =
        !busy &&
        !dirty &&
        form.version !== undefined &&
        !currentVersionPublished;

    const chapter = form.chapters.find((item) => item.id === chapterId)!;
    const isBook = form.kind === "book";

    function changeForm(patch: Partial<ReadingDraft>) {
        setForm((previous) => ({ ...previous, ...patch }));
        setDirty(true);
        setMessage("");
    }

    function changeChapter(patch: Partial<Chapter>) {
        setForm((previous) => ({
            ...previous,
            chapters: previous.chapters.map((item) =>
                item.id === chapterId ? { ...item, ...patch } : item,
            ),
        }));
        setDirty(true);
        setMessage("");
    }

    async function attachVocabulary(
        positions: number[],
        action: "attach" | "remove" | "clear",
    ): Promise<ReadingAnnotation[]> {
        if (busy || dirty || form.version === undefined) {
            throw new Error("Hãy lưu bản nháp trước khi gắn từ vựng.");
        }

        const version = form.version;
        setIsSaving(true);
        try {
            const response = await fetch(
                `/api/admin/skills/reading/${encodeURIComponent(form.id)}/annotations`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ chapterId, version, positions, action }),
                },
            );
            const data: unknown = await response.json().catch(() => null);

            if (!response.ok || !isAttachmentResponse(data, version)) {
                const error =
                    typeof data === "object" &&
                        data !== null &&
                        "error" in data &&
                        typeof data.error === "string"
                        ? data.error
                        : "Không lưu được từ vựng vào bản nháp.";
                throw new Error(error);
            }

            setForm((previous) => ({ ...previous, version: data.version }));
            return data.annotations;
        } finally {
            setIsSaving(false);
        }
    }

    function changeText(text: string) {
        if (text === chapter.text) return;

        // Khi sửa văn bản, từ ở vị trí cũ có thể đã thay đổi.
        // Hỏi trước khi bỏ các vị trí đã chọn để admin tránh mất công.
        if (
            chapter.blankPositions.length > 0 &&
            !window.confirm("Sửa nội dung sẽ bỏ các từ đục lỗ đã chọn trong phần này. Tiếp tục?")
        ) {
            return;
        }

        changeChapter({ text, blankPositions: [] });
    }

    function toggleBlank(position: number) {
        const positions = chapter.blankPositions.includes(position)
            ? chapter.blankPositions.filter((item) => item !== position)
            : [...chapter.blankPositions, position].sort((a, b) => a - b);

        changeChapter({ blankPositions: positions });
    }

    function addChapter() {
        const added = newChapter(form.chapters.length + 1);
        changeForm({ chapters: [...form.chapters, added] });
        setChapterId(added.id);
        setTab("content");
    }

    function removeChapter() {
        if (form.chapters.length <= 1) return;
        if (!window.confirm(`Xóa chương “${chapter.title}” khỏi bản thảo?`)) return;

        const index = form.chapters.findIndex((item) => item.id === chapterId);
        const remaining = form.chapters.filter((item) => item.id !== chapterId);

        changeForm({ chapters: remaining });
        setChapterId(remaining[Math.min(index, remaining.length - 1)].id);
        setTab("content");
    }

    function leaveEditor() {
        if (
            dirty
            && !window.confirm("Rời trình soạn và bỏ các thay đổi chưa lưu?")
        ) {
            return;
        }
        onBack();
    }

    async function save() {
        if (busy) return;

        const validationError = validateDraft(form);
        if (validationError) {
            setMessage(validationError);
            return;
        }

        setIsSaving(true);
        setMessage("");

        try {
            const saved = await onSave(form);

            // Quan trọng: dùng dữ liệu server trả về để nhận version mới.
            // Nếu bỏ dòng này, lần lưu kế tiếp có thể nhận HTTP 409.
            setForm(saved);
            setDirty(false);
            setMessage("Đã lưu bản nháp vào cơ sở dữ liệu.");
        } catch (error) {
            // Giữ nội dung đang mở để admin có thể thử lại.
            setMessage(
                error instanceof Error ? error.message : "Chưa lưu được bản nháp.",
            );
        } finally {
            setIsSaving(false);
        }
    }

    async function publish() {
        if (!canPublish) return;

        setIsPublishing(true);
        setMessage("");

        try {
            const published = await onPublish(form);

            setForm(published);
            setMessage("Đã xuất bản phiên bản này.");
        } catch (error) {
            setMessage(
                error instanceof Error ? error.message : "Chưa xuất bản được bài.",
            );
        } finally {
            setIsPublishing(false);
        }
    }

    return (
        <fieldset disabled={busy} className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                    type="button"
                    disabled={isSaving}
                    onClick={leaveEditor}
                    className={secondaryButton}
                >
                    Danh sách Reading
                </button>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void save()}
                        className={secondaryButton}
                    >
                        <Save className="h-4 w-4" aria-hidden="true" />
                        {isSaving ? "Đang lưu…" : "Lưu bản nháp"}
                    </button>

                    <button
                        type="button"
                        disabled={!canPublish}
                        onClick={() => void publish()}
                        className={primaryButton}
                    >
                        {isPublishing
                            ? "Đang xuất bản…"
                            : currentVersionPublished && !dirty
                                ? "Đã xuất bản"
                                : "Xuất bản"}
                    </button>
                </div>
            </div>

            <header>
                <h2 className="text-2xl font-bold text-slate-950">
                    {isBook ? "Biên tập sách" : "Biên tập đoạn văn"}
                </h2>
                {dirty && (
                    <p className="mt-1 text-sm text-amber-700">
                        Có thay đổi chưa lưu. Hãy lưu bản nháp trước khi xuất bản.
                    </p>
                )}

                {!dirty && form.publishedRevisionId && !currentVersionPublished && (
                    <p className="mt-1 text-sm text-slate-600">
                        Bản nháp mới đã lưu. Phiên bản trước vẫn đang được xuất bản.
                    </p>
                )}
            </header>

            {message && (
                <p role="status" className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-800">
                    {message}
                </p>
            )}

            <div className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
                <label className="space-y-1.5 sm:col-span-2">
                    <span className="text-sm font-semibold text-slate-800">
                        {isBook ? "Tên sách" : "Tiêu đề đoạn văn"}
                    </span>
                    <input
                        value={form.title}
                        onChange={(event) => changeForm({ title: event.target.value })}
                        placeholder={isBook ? "Ví dụ: The Blue Notebook" : "Ví dụ: A morning at the market"}
                        className={inputClass}
                    />
                </label>

                <label className="space-y-1.5">
                    <span className="text-sm font-semibold text-slate-800">Ngôn ngữ</span>
                    <select
                        value={form.language}
                        onChange={(event) => changeForm({ language: event.target.value as Language })}
                        className={inputClass}
                    >
                        <option value="en">Tiếng Anh</option>
                        <option value="fr">Tiếng Pháp</option>
                    </select>
                </label>

                <label className="space-y-1.5">
                    <span className="text-sm font-semibold text-slate-800">Trình độ</span>
                    <select
                        value={form.level}
                        onChange={(event) => changeForm({ level: event.target.value as Level })}
                        className={inputClass}
                    >
                        {LEVELS.map((level) => <option key={level}>{level}</option>)}
                    </select>
                </label>

                <label className="space-y-1.5 sm:col-span-2">
                    <span className="text-sm font-semibold text-slate-800">Mô tả ngắn</span>
                    <textarea
                        rows={2}
                        value={form.description}
                        onChange={(event) => changeForm({ description: event.target.value })}
                        className={inputClass}
                    />
                </label>
            </div>

            <div className={isBook ? "grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]" : ""}>
                {isBook && (
                    <aside className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="font-bold text-slate-900">Các chương</h3>
                            <button
                                type="button"
                                onClick={addChapter}
                                className="rounded-lg p-2 text-violet-700 hover:bg-violet-50"
                                aria-label="Thêm chương"
                                title="Thêm chương"
                            >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>

                        <ol className="space-y-1">
                            {form.chapters.map((part, index) => (
                                <li key={part.id}>
                                    <button
                                        type="button"
                                        aria-current={part.id === chapterId ? "step" : undefined}
                                        onClick={() => setChapterId(part.id)}
                                        className={`w-full rounded-xl px-3 py-2 text-left text-sm ${part.id === chapterId
                                            ? "bg-violet-100 font-semibold text-violet-900"
                                            : "text-slate-700 hover:bg-slate-50"
                                            }`}
                                    >
                                        {index + 1}. {part.title || "Chưa đặt tên"}
                                    </button>
                                </li>
                            ))}
                        </ol>
                    </aside>
                )}

                <div className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                    <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-3">
                        {([
                            ["content", "Soạn bài"],
                            ["blanks", "Chọn từ đục lỗ"],

                            ["vocabulary", "Từ vựng"],
                        ] as const).map(([value, label]) => (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={tab === value}
                                onClick={() => setTab(value)}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${tab === value
                                    ? "bg-violet-100 text-violet-900"
                                    : "text-slate-600 hover:bg-slate-50"
                                    }`}
                            >
                                {/* {value === "preview" && <Eye className="h-4 w-4" aria-hidden="true" />} */}
                                {value === "vocabulary" && <Sparkles className="h-4 w-4" aria-hidden="true" />}
                                {label}
                            </button>
                        ))}
                    </div>

                    {tab === "content" && (
                        <div className="space-y-4">
                            {isBook && (
                                <div className="flex items-end gap-2">
                                    <label className="min-w-0 flex-1 space-y-1.5">
                                        <span className="text-sm font-semibold text-slate-800">Tên chương</span>
                                        <input
                                            value={chapter.title}
                                            onChange={(event) => changeChapter({ title: event.target.value })}
                                            className={inputClass}
                                        />
                                    </label>

                                    <button
                                        type="button"
                                        disabled={form.chapters.length <= 1}
                                        onClick={removeChapter}
                                        aria-label="Xóa chương đang chọn"
                                        title="Xóa chương đang chọn"
                                        className={secondaryButton}
                                    >
                                        <Trash2 className="h-4 w-4 text-rose-700" aria-hidden="true" />
                                    </button>
                                </div>
                            )}
                            <ImportReadingText
                                key={chapter.id}
                                onImport={(text) => {
                                    if (text === chapter.text) {
                                        setMessage("Nội dung tệp giống với nội dung hiện tại.");
                                        return;
                                    }

                                    if (chapter.text.trim() || chapter.blankPositions.length > 0) {
                                        const target = isBook ? `chương “${chapter.title}”` : "đoạn văn này";
                                        const blanksNotice = chapter.blankPositions.length
                                            ? ` ${chapter.blankPositions.length} vị trí đục lỗ cũ sẽ được xóa.`
                                            : "";

                                        if (!window.confirm(`Thay nội dung ${target} bằng nội dung tệp?${blanksNotice}`)) {
                                            return;
                                        }
                                    }

                                    changeChapter({ text, blankPositions: [] });
                                    setMessage("Đã nhập nội dung. Bạn có thể chỉnh sửa rồi bấm Lưu bản nháp.");
                                }}
                            />

                            <label className="block space-y-1.5">
                                <span className="text-sm font-semibold text-slate-800">
                                    {isBook ? "Nội dung chương" : "Nội dung đoạn văn"}
                                </span>
                                <textarea
                                    rows={10}
                                    lang={form.language}
                                    value={chapter.text}
                                    onChange={(event) => changeText(event.target.value)}
                                    placeholder="Nhập hoặc dán nội dung bài đọc tại đây…"
                                    className={`${inputClass} leading-7`}
                                />
                            </label>
                            {form.id && (
                                <ChapterSpeech
                                    key={`${form.id}:${chapter.id}:${form.version ?? 0}:${dirty}`}
                                    materialId={form.id}
                                    chapterId={chapter.id}
                                    text={chapter.text}
                                    version={form.version}
                                    dirty={dirty}
                                />
                            )}

                            {isBook && (
                                <label className="block space-y-1.5">
                                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                                        <Headphones className="h-4 w-4" aria-hidden="true" />
                                        Liên kết audio của chương
                                    </span>
                                    <input
                                        type="url"
                                        value={chapter.audioUrl}
                                        onChange={(event) => changeChapter({ audioUrl: event.target.value })}
                                        placeholder="https://..."
                                        className={inputClass}
                                    />
                                </label>
                            )}
                        </div>
                    )}

                    {tab === "blanks" && (
                        <div className="space-y-5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm text-slate-600">
                                    Bấm vào từ để tạo ô trống. Bấm lại để bỏ chọn.
                                </p>
                                <span className="text-sm font-semibold text-violet-700">
                                    {chapter.blankPositions.length} ô trống
                                </span>
                            </div>

                            <WordPanel
                                chapter={chapter}
                                language={form.language}
                                preview={false}
                                onToggle={toggleBlank}
                            />

                            {chapter.text.trim() && (
                                <section className="space-y-3 border-t border-slate-200 pt-4">
                                    <h3 className="flex items-center gap-2 font-semibold text-slate-950">
                                        <Eye className="h-4 w-4" aria-hidden="true" />
                                        Xem thử
                                    </h3>

                                    {isBook && chapter.audioUrl.trim() && isValidAudioUrl(chapter.audioUrl) && (
                                        <audio
                                            key={chapter.audioUrl}
                                            controls
                                            preload="none"
                                            src={chapter.audioUrl.trim()}
                                            aria-label="Nghe audio của chương"
                                            className="w-full"
                                        />
                                    )}

                                    <WordPanel
                                        key={chapter.id}
                                        chapter={chapter}
                                        language={form.language}
                                        preview
                                        onToggle={toggleBlank}
                                    />
                                </section>
                            )}
                        </div>
                    )}

                    {tab === "vocabulary" && (
                        <VocabularyPanel
                            key={JSON.stringify([chapter.id, chapter.text, form.language])}
                            text={chapter.text}
                            language={form.language}
                            materialId={form.id}
                            chapterId={chapter.id}
                            version={form.version}
                            dirty={dirty}
                            onAttach={attachVocabulary}
                            onVersionChange={(nextVersion) =>
                                setForm((previous) => ({ ...previous, version: nextVersion }))
                            }
                        />
                    )}
                </div>
            </div>
        </fieldset>
    );
}

export default function ReadingAdmin() {
    const [kind, setKind] = useState<Kind>("passage");
    const [drafts, setDrafts] = useState<ReadingDraft[]>([]);
    const [editor, setEditor] = useState<ReadingDraft | null>(null);
    const [ready, setReady] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [deleteError, setDeleteError] = useState("");

    // Nếu dữ liệu cũ không đọc được, tránh ghi đè lên bản lưu đó.
    const [loadError, setLoadError] = useState("");
    const [loadAttempt, setLoadAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function loadDrafts() {
            try {
                const response = await fetch("/api/admin/skills/reading", {
                    cache: "no-store",
                    signal: controller.signal,
                });

                const data = await response.json().catch(() => null);

                if (!response.ok || !Array.isArray(data?.items)) {
                    throw new Error(data?.error || "Không tải được danh sách Reading.");
                }

                if (!controller.signal.aborted) {
                    setDrafts(data.items);
                    setLoadError("");
                }
            } catch (error) {
                if (!controller.signal.aborted) {
                    setLoadError(
                        error instanceof Error ? error.message : "Không kết nối được máy chủ.",
                    );
                }
            } finally {
                if (!controller.signal.aborted) setReady(true);
            }
        }

        void loadDrafts();

        return () => controller.abort();
    }, [loadAttempt]);

    async function saveDraft(draft: ReadingDraft): Promise<ReadingDraft> {
        const response = await fetch("/api/admin/skills/reading", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(draft),
        });

        const data = await response.json().catch(() => null);

        if (!response.ok || !data?.item) {
            throw new Error(data?.error || "Không lưu được bản nháp.");
        }

        const saved: ReadingDraft = data.item;

        setDrafts((previous) => [
            saved,
            ...previous.filter((item) => item.id !== saved.id),
        ]);

        return saved;
    }

    async function publishDraft(draft: ReadingDraft): Promise<ReadingDraft> {
        // Bản nháp đầu tiên có thể mang version = 0, nên kiểm tra undefined.
        if (draft.version === undefined) {
            throw new Error("Hãy lưu bản nháp trước khi xuất bản.");
        }

        const response = await fetch(
            `/api/admin/skills/reading/${encodeURIComponent(draft.id)}/publish`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ version: draft.version }),
            },
        );

        const data = await response.json().catch(() => null);

        if (!response.ok) {
            throw new Error(data?.error || "Không xuất bản được bài Reading.");
        }

        if (
            typeof data?.publishedRevisionId !== "string" ||
            data.version !== draft.version
        ) {
            throw new Error("Phản hồi xuất bản không hợp lệ. Hãy tải lại danh sách.");
        }

        const published: ReadingDraft = {
            ...draft,
            publishedRevisionId: data.publishedRevisionId,
        };

        setDrafts((previous) =>
            previous.map((item) => item.id === published.id ? published : item),
        );

        return published;
    }

    async function deleteDraft(draft: ReadingDraft) {
        if (deletingId) return;

        const confirmed = window.confirm(
            `Xóa ${isBook ? "sách" : "đoạn văn"} “${draft.title}”? Thao tác này không thể hoàn tác.`,
        );
        if (!confirmed) return;

        setDeletingId(draft.id);
        setDeleteError("");

        try {
            const response = await fetch(
                `/api/admin/skills/reading/${encodeURIComponent(draft.id)}`,
                { method: "DELETE" },
            );
            const data = await response.json().catch(() => null);

            if (!response.ok) {
                throw new Error(data?.error || "Không xóa được bài Reading.");
            }

            setDrafts((previous) => previous.filter((item) => item.id !== draft.id));
        } catch (error) {
            setDeleteError(
                error instanceof Error ? error.message : "Không xóa được bài Reading.",
            );
        } finally {
            setDeletingId(null);
        }
    }

    if (editor) {
        return (
            <ReadingEditor
                key={editor.id}
                initial={editor}
                onSave={saveDraft}
                onPublish={publishDraft}
                onBack={() => {
                    setEditor(null);
                    setReady(false);
                    setLoadError("");
                    setLoadAttempt((previous) => previous + 1);
                }}
            />
        );
    }

    const visible = drafts.filter((draft) => draft.kind === kind);
    const isBook = kind === "book";

    return (
        <section aria-labelledby="admin-reading-title" className="space-y-5">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 id="admin-reading-title" className="text-2xl font-bold text-slate-950">
                        Quản lý Reading
                    </h2>
                </div>

                <button
                    type="button"
                    disabled={!ready || Boolean(loadError)}
                    onClick={() => setEditor(newDraft(kind))}
                    className={primaryButton}
                >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {isBook ? "Thêm sách" : "Thêm đoạn văn"}
                </button>
            </header>

            <div role="group" aria-label="Loại bài đọc" className="flex gap-1 border-slate-200 pb-3">
                {(["passage", "book"] as const).map((value) => {
                    const Icon = value === "book" ? BookOpen : FileText;
                    return (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={kind === value}
                            onClick={() => setKind(value)}
                            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ${kind === value
                                ? "bg-violet-100 text-violet-900"
                                : "text-slate-600 hover:bg-slate-50"
                                }`}
                        >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                            {value === "book" ? "Sách" : "Đoạn văn"}
                        </button>
                    );
                })}
            </div>

            {!ready ? (
                <p role="status" className="text-sm text-slate-500">Đang mở bản nháp…</p>
            ) : loadError ? (
                <div className="space-y-2 p-4">
                    <p role="alert" className="text-sm text-rose-700">{loadError}</p>

                </div>
            ) : visible.length === 0 ? (

                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center">
                    <p className="font-semibold text-slate-800">
                        {isBook ? "Chưa có sách" : "Chưa có đoạn văn"}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                        {isBook
                            ? "Chọn Thêm sách để tạo chương đầu tiên."
                            : "Chọn Thêm đoạn văn để soạn bài đọc đầu tiên."}
                    </p>
                </div>
            ) : (
                <div>
                    {deleteError && (
                        <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
                            {deleteError}
                        </p>
                    )}
                    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                        <table className="w-full min-w-[760px] text-left text-sm">
                            <caption className="sr-only">Danh sách bản nháp Reading</caption>
                            <thead className="bg-slate-50 text-slate-600">
                                <tr>
                                    <th scope="col" className="px-4 py-3">{isBook ? "Tên sách" : "Tiêu đề"}</th>
                                    <th scope="col" className="px-4 py-3">Ngôn ngữ</th>
                                    <th scope="col" className="px-4 py-3">Trình độ</th>
                                    <th scope="col" className="px-4 py-3">{isBook ? "Số chương" : "Ô đục lỗ"}</th>
                                    <th scope="col" className="px-4 py-3"> Cập nhật</th>
                                    <th scope="col" className="px-4 py-3 text-right">Thao tác</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {visible.map((draft) => (
                                    <tr key={draft.id}>
                                        <td className="px-4 py-3 font-semibold text-slate-900">{draft.title}</td>
                                        <td className="px-4 py-3">{draft.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</td>
                                        <td className="px-4 py-3">{draft.level}</td>
                                        <td className="px-4 py-3">
                                            {isBook ? draft.chapters.length : draft.chapters[0].blankPositions.length}
                                        </td>
                                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                                            {formatUpdatedAt(draft.updatedAt)}
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="flex justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setEditor(draft)}
                                                    className={secondaryButton}
                                                    aria-label={`Sửa ${draft.title}`}
                                                >
                                                    <Pencil className="h-4 w-4" aria-hidden="true" />

                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={deletingId === draft.id}
                                                    onClick={() => void deleteDraft(draft)}
                                                    className="inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                                                    aria-label={` ${draft.title}`}
                                                >
                                                    <Trash2 className="h-4 w-4" aria-hidden="true" />

                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </section>
    );
}
