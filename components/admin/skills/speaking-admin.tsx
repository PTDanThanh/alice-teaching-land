"use client";

import { useLayoutEffect, useRef, useState, useEffect, type FormEvent } from "react";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Pencil, Plus, Trash2, X, Upload, Volume2 } from "lucide-react";
import { formatUpdatedAt } from "@/lib/admin/format-updated-at";
const languages = { en: "English", fr: "Français" };
const levels = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
const statuses = { draft: "Nháp", published: "Xuất bản" };
const field = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 ";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700";
const iconButton = "inline-grid h-9 w-9 place-items-center rounded-lg text-slate-600 ";
type Language = keyof typeof languages;
type Level = (typeof levels)[number];
type Status = keyof typeof statuses;
type Section = {
    id: string;
    title: string;
    lines: string;
    sentences?: { id: string; text: string; audioAvailable: boolean }[];
};
type TopicForm = {
    title: string;
    description: string;
    language: Language;
    level: Level;
    sections: Section[];
};
type Topic = TopicForm & {
    id: string;
    status: Status;
    archived: boolean;
    updatedAt: string;
};
function getErrorMessage(data: unknown, fallback: string) {
    return typeof data === "object" && data !== null && "error" in data
        ? String(data.error)
        : fallback;
}
const dateKey = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });
function newSection(): Section {
    return { id: crypto.randomUUID(), title: "", lines: "" };
}
export default function SpeakingAdmin() {
    const [topics, setTopics] = useState<Topic[]>([]);
    const [loadingTopics, setLoadingTopics] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [listAttempt, setListAttempt] = useState(0);
    const [actionError, setActionError] = useState("");
    const [actionProgress, setActionProgress] = useState("");
    const [busyTopicId, setBusyTopicId] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [date, setDate] = useState("");
    const [language, setLanguage] = useState<Language | "">("");
    const [status, setStatus] = useState<Status | "">("");
    const [level, setLevel] = useState<Level | "">("");
    const [archive, setArchive] = useState<"active" | "archived" | "all">("active");
    const [form, setForm] = useState<TopicForm | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [announcement, setAnnouncement] = useState("");
    const dialog = useRef<HTMLDialogElement>(null);
    const editorOpen = form !== null;
    useLayoutEffect(() => {
        if (editorOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
    }, [editorOpen]);
    useEffect(() => {
        let cancelled = false;
        fetch("/api/admin/skills/speaking", { cache: "no-store" })
            .then(async (response) => {
                const data: unknown = await response.json();
                if (!response.ok) {
                    throw new Error(getErrorMessage(data, "Không tải được danh sách Speaking."));
                }
                if (!Array.isArray(data)) {
                    throw new Error("Dữ liệu danh sách Speaking không hợp lệ.");
                }
                if (!cancelled) setTopics(data as Topic[]);
            })
            .catch((cause: unknown) => {
                if (!cancelled) {
                    setLoadError(cause instanceof Error
                        ? cause.message
                        : "Không tải được danh sách Speaking.");
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingTopics(false);
            });
        return () => {
            cancelled = true;
        };
    }, [listAttempt]);
    const normalized = query.trim().toLocaleLowerCase("vi");
    const visible = topics.filter((topic) =>
        (!normalized || (topic.title + " " + topic.description).toLocaleLowerCase("vi").includes(normalized))
        && (!date || dateKey.format(new Date(topic.updatedAt)) === date)
        && (!language || topic.language === language)
        && (!status || topic.status === status)
        && (!level || topic.level === level)
        && (archive === "all" || topic.archived === (archive === "archived"))
    ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    function openEditor(topic?: Topic) {
        setEditingId(topic?.id ?? null);
        setError("");
        setForm(topic ?? { title: "", description: "", language: "en", level: "A2", sections: [newSection()] });
    }
    const savingRef = useRef(false);
    const [isSaving, setIsSaving] = useState(false);
    const actionRef = useRef(false);

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!form || savingRef.current) return;
        const title = form.title.trim();
        const sections = form.sections.map((part) => ({
            ...part,
            title: part.title.trim(),
            lines: part.lines.split("\n").map((line) => line.trim()).filter(Boolean).join("\n"),
        }));
        if (!title || sections.some((part) => !part.title || !part.lines)) {
            setError("Nhập tên chủ đề, tên từng phần và ít nhất một câu cho mỗi phần.");
            return;
        }
        const content: TopicForm = {
            title,
            description: form.description.trim(),
            language: form.language,
            level: form.level,
            sections,
        };
        savingRef.current = true;
        setIsSaving(true);
        setError("");

        try {
            const response = await fetch(
                editingId
                    ? `/api/admin/skills/speaking/${encodeURIComponent(editingId)}`
                    : "/api/admin/skills/speaking",
                {
                    method: editingId ? "PUT" : "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(content),
                },
            );

            const data = (await response.json().catch(() => null)) as {
                topic?: Topic;
                error?: string;
            } | null;

            if (!response.ok || !data?.topic) {
                throw new Error(data?.error || "Không lưu được chủ đề Speaking.");
            }

            const savedTopic = data.topic;
            if (editingId) {
                const wasPublished = topics.find((topic) => topic.id === editingId)?.status === "published";
                setTopics((previous) => previous.map((topic) =>
                    topic.id === editingId ? savedTopic : topic,
                ));
                setAnnouncement(
                    wasPublished && savedTopic.status === "draft"
                        ? "Đã cập nhật. Chủ đề được chuyển về nháp vì có câu chưa có audio mẫu."
                        : "Đã cập nhật chủ đề Speaking.",
                );
            } else {
                setTopics((previous) => [savedTopic, ...previous]);
                setAnnouncement("Đã lưu chủ đề nháp.");
            }
            dialog.current?.close();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Không lưu được chủ đề Speaking.");
        } finally {
            savingRef.current = false;
            setIsSaving(false);
        }
    }

    async function saveMissingAudio(topic: Topic) {
        const tasks = topic.sections.flatMap((section) =>
            (section.sentences ?? [])
                .filter((sentence) => !sentence.audioAvailable)
                .map((sentence) => ({ sectionId: section.id, sentenceId: sentence.id })),
        );

        for (const [index, task] of tasks.entries()) {
            setActionProgress(`Đang tạo và lưu audio mẫu ${index + 1}/${tasks.length}…`);
            const response = await fetch("/api/admin/skills/speaking/audio", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    topicId: topic.id,
                    sectionId: task.sectionId,
                    sentenceId: task.sentenceId,
                }),
            });
            const data = (await response.json().catch(() => null)) as { error?: string } | null;
            if (!response.ok) {
                throw new Error(data?.error || "Không tạo được audio mẫu.");
            }

            setTopics((previous) => previous.map((item) => item.id !== topic.id
                ? item
                : {
                    ...item,
                    sections: item.sections.map((section) => section.id !== task.sectionId
                        ? section
                        : {
                            ...section,
                            sentences: section.sentences?.map((sentence) =>
                                sentence.id === task.sentenceId
                                    ? { ...sentence, audioAvailable: true }
                                    : sentence,
                            ),
                        }),
                }));
        }
    }

    async function changeTopic(
        topic: Topic,
        changes: { status?: Status; archived?: boolean },
        message: string,
    ) {
        if (actionRef.current) return;
        actionRef.current = true;
        setBusyTopicId(topic.id);
        setActionError("");

        try {
            if (changes.status === "published") {
                await saveMissingAudio(topic);
                setActionProgress("Đang xuất bản chủ đề…");
            }
            const response = await fetch(`/api/admin/skills/speaking/${encodeURIComponent(topic.id)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(changes),
            });
            const data = (await response.json().catch(() => null)) as {
                topic?: Topic;
                error?: string;
            } | null;
            if (!response.ok || !data?.topic) {
                throw new Error(data?.error || "Không cập nhật được chủ đề Speaking.");
            }
            const updatedTopic = data.topic;
            setTopics((previous) => previous.map((item) => item.id === topic.id ? updatedTopic : item));
            setAnnouncement(message);
        } catch (cause) {
            setActionError(cause instanceof Error ? cause.message : "Không cập nhật được chủ đề Speaking.");
        } finally {
            actionRef.current = false;
            setBusyTopicId(null);
            setActionProgress("");
        }
    }

    async function backfillPublishedAudio(topic: Topic) {
        if (actionRef.current) return;
        actionRef.current = true;
        setBusyTopicId(topic.id);
        setActionError("");

        try {
            await saveMissingAudio(topic);
            setAnnouncement("Đã tạo và lưu audio mẫu cho các câu còn thiếu.");
        } catch (cause) {
            setActionError(cause instanceof Error ? cause.message : "Không tạo được audio mẫu.");
        } finally {
            actionRef.current = false;
            setBusyTopicId(null);
            setActionProgress("");
        }
    }

    async function deleteTopic(topic: Topic) {
        if (actionRef.current || !window.confirm(`Xóa chủ đề “${topic.title}”?`)) return;
        actionRef.current = true;
        setBusyTopicId(topic.id);
        setActionError("");

        try {
            const response = await fetch(`/api/admin/skills/speaking/${encodeURIComponent(topic.id)}`, {
                method: "DELETE",
            });
            const data = (await response.json().catch(() => null)) as { error?: string } | null;
            if (!response.ok) {
                throw new Error(data?.error || "Không xóa được chủ đề Speaking.");
            }
            setTopics((previous) => previous.filter((item) => item.id !== topic.id));
            setAnnouncement("Đã xóa chủ đề Speaking.");
        } catch (cause) {
            setActionError(cause instanceof Error ? cause.message : "Không xóa được chủ đề Speaking.");
        } finally {
            actionRef.current = false;
            setBusyTopicId(null);
        }
    }

    function retryList() {
        setLoadError("");
        setLoadingTopics(true);
        setListAttempt((attempt) => attempt + 1);
    }

    return (
        <section aria-labelledby="speaking-admin-title" className="space-y-6">
            <div className="grid gap-3 rounded-2xl  sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7">
                <label className="space-y-1 text-sm font-medium ">
                    <span>Tìm kiếm</span>
                    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tên chủ đề…" className={field} />
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Ngày cập nhật</span>
                    <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={field} />
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Trạng thái</span>
                    <select value={status} onChange={(event) => setStatus(event.target.value as Status | "")} className={field}>
                        <option value="">Tất cả</option><option value="draft">Nháp</option><option value="published">Xuất bản</option>
                    </select>
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Ngôn ngữ</span>
                    <select value={language} onChange={(event) => setLanguage(event.target.value as Language | "")} className={field}>
                        <option value="">Tất cả</option><option value="en">English</option><option value="fr">Français</option>
                    </select>
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Trình độ</span>
                    <select value={level} onChange={(event) => setLevel(event.target.value as Level | "")} className={field}>
                        <option value="">Tất cả</option>
                        {levels.map((value) => <option key={value}>{value}</option>)}
                    </select>
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Lưu trữ</span>
                    <select value={archive} onChange={(event) => setArchive(event.target.value as typeof archive)} className={field}>
                        <option value="active">Đang quản lý</option>
                        <option value="archived">Đã lưu trữ</option>
                        <option value="all">Tất cả</option>
                    </select>
                </label>
            </div>
            <div className="flex flex-wrap items-end justify-end gap-4">
                <button type="button" onClick={() => openEditor()} className={primary}>
                    <Plus size={18} aria-hidden="true" /> Thêm chủ đề
                </button>

            </div>
            <p role="status" className="sr-only">{announcement}</p>
            {actionProgress && <p role="status" className="rounded-xl bg-violet-50 p-3 text-sm text-violet-800">{actionProgress}</p>}
            {actionError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{actionError}</p>}
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                <table className="w-full min-w-[880px] text-left text-sm">
                    <caption className="sr-only">Danh sách chủ đề Speaking</caption>
                    <thead className="bg-slate-50 text-slate-700">
                        <tr>
                            {["Chủ đề", "Cập nhật", "Ngôn ngữ", "Trình độ", "Trạng thái", "Phần", "Lưu trữ", "Thao tác"].map((column) => (
                                <th key={column} scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">{column}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                        {loadingTopics ? (
                            <tr><td colSpan={8} role="status" className="px-5 py-12 text-center text-slate-500">Đang tải chủ đề Speaking…</td></tr>
                        ) : loadError ? (
                            <tr>
                                <td colSpan={8} className="px-5 py-12 text-center text-rose-700">
                                    <p role="alert">{loadError}</p>
                                    <button type="button" onClick={retryList} className="mt-3 font-semibold text-violet-700 hover:underline">Thử tải lại</button>
                                </td>
                            </tr>
                        ) : visible.map((topic) => (
                            <tr
                                key={topic.id}
                                className="hover:bg-slate-50/70"
                                onClick={(event => {
                                    if (busyTopicId !== null) return;
                                    if (event.target instanceof Element && event.target.closest("button")) return;
                                    openEditor(topic)
                                })}>
                                <th
                                    scope="row"
                                    className="min-w-48 max-w-xs break-words px-4 py-3 font-semibold text-slate-950">{topic.title}</th>
                                <td className="whitespace-nowrap px-4 py-3"><time dateTime={topic.updatedAt}>{formatUpdatedAt(topic.updatedAt)}</time></td>
                                <td className="px-4 py-3">{languages[topic.language]}</td>
                                <td className="px-4 py-3">{topic.level}</td>
                                <td className="whitespace-nowrap px-4 py-3">
                                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${topic.status === "published" ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>{statuses[topic.status]}</span>
                                </td>
                                <td className="px-4 py-3">{topic.sections.length}</td>
                                <td className="whitespace-nowrap px-4 py-3">{topic.archived ? "Đã lưu trữ" : "—"}</td>
                                <td className="px-4 py-3">
                                    <div className="flex gap-1">
                                        {/* <button type="button" disabled={busyTopicId !== null} className={iconButton} title="Chỉnh sửa" aria-label={`Chỉnh sửa ${topic.title}`} onClick={() => openEditor(topic)}>
                                            <Pencil size={16} aria-hidden="true" />
                                        </button> */}
                                        {!topic.archived && (
                                            <button type="button" disabled={busyTopicId !== null} className={iconButton} title={topic.status === "draft" ? "Xuất bản" : "Chuyển về nháp"}
                                                aria-label={`${topic.status === "draft" ? "Xuất bản" : "Chuyển về nháp"} ${topic.title}`}
                                                onClick={() => void changeTopic(topic, { status: topic.status === "draft" ? "published" : "draft" }, topic.status === "draft" ? "Đã xuất bản chủ đề." : "Đã chuyển chủ đề về nháp.")}>
                                                {topic.status === "draft" ? <ArrowUp size={17} aria-hidden="true" /> : <ArrowDown size={17} aria-hidden="true" />}
                                            </button>
                                        )}
                                        {!topic.archived && topic.status === "published" && topic.sections.some(
                                            (section) => section.sentences?.some((sentence) => !sentence.audioAvailable),
                                        ) && (
                                                <button
                                                    type="button"
                                                    disabled={busyTopicId !== null}
                                                    className={`${iconButton} hover:bg-violet-50 hover:text-violet-800`}
                                                    title="Tạo audio mẫu còn thiếu"
                                                    aria-label={`Tạo audio mẫu còn thiếu cho ${topic.title}`}
                                                    onClick={() => void backfillPublishedAudio(topic)}
                                                >
                                                    <Volume2 size={17} aria-hidden="true" />
                                                </button>
                                            )}
                                        <button type="button" disabled={busyTopicId !== null} className={iconButton} title={topic.archived ? "Khôi phục" : "Lưu trữ"}
                                            aria-label={`${topic.archived ? "Khôi phục" : "Lưu trữ"} ${topic.title}`}
                                            onClick={() => void changeTopic(topic, { archived: !topic.archived }, topic.archived ? "Đã khôi phục về nháp." : "Đã lưu trữ chủ đề.")}>
                                            {topic.archived ? <ArchiveRestore size={17} aria-hidden="true" /> : <Archive size={17} aria-hidden="true" />}
                                        </button>
                                        <button type="button" className={`${iconButton} hover:bg-rose-50 hover:text-rose-700`} title="Xóa" aria-label={`Xóa ${topic.title}`}
                                            disabled={busyTopicId !== null}
                                            onClick={() => void deleteTopic(topic)}>
                                            <Trash2 size={17} aria-hidden="true" />
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        ))}
                        {visible.length === 0 && (
                            !loadingTopics && !loadError && <tr><td colSpan={8} className="px-5 py-12 text-center text-slate-500">
                                {topics.length ? "Không có chủ đề phù hợp với bộ lọc." : "Chưa có chủ đề Speaking. Bấm “Thêm chủ đề” để bắt đầu."}
                            </td></tr>
                        )}
                    </tbody>
                </table>
            </div>
            <dialog ref={dialog} onClose={() => setForm(null)} aria-labelledby="speaking-editor-title"
                className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-2xl bg-white p-0 text-slate-950 shadow-xl backdrop:bg-slate-950/45">
                {form && (
                    <form onSubmit={save}>
                        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
                            <h2 id="speaking-editor-title" className="text-lg font-bold">{editingId ? "Chỉnh sửa chủ đề" : "Thêm chủ đề Speaking"}</h2>
                            <button type="button" className={iconButton} aria-label="Đóng" onClick={() => dialog.current?.close()}>
                                <X size={20} aria-hidden="true" />
                            </button>
                        </header>
                        <div className="space-y-4 p-5">
                            <label className="block space-y-1 text-sm font-semibold">
                                <span>Tên chủ đề</span>
                                <input required maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className={field} />
                            </label>
                            <label className="block space-y-1 text-sm font-semibold">
                                <span>Mô tả</span>
                                <textarea rows={2} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className={field} />
                            </label>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <label className="space-y-1 text-sm font-semibold">
                                    <span>Ngôn ngữ</span>
                                    <select value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value as Language })} className={field}>
                                        <option value="en">English</option><option value="fr">Français</option>
                                    </select>
                                </label>
                                <label className="space-y-1 text-sm font-semibold">
                                    <span>Trình độ</span>
                                    <select value={form.level} onChange={(event) => setForm({ ...form, level: event.target.value as Level })} className={field}>
                                        {levels.map((value) => <option key={value}>{value}</option>)}
                                    </select>
                                </label>
                            </div>
                            {form.sections.map((part, index) => (
                                <fieldset key={part.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
                                    <legend className="px-1 text-sm font-semibold">Phần {index + 1}</legend>
                                    <label className="block space-y-1 text-sm font-semibold">
                                        <span>Tên phần</span>
                                        <input
                                            required
                                            maxLength={120}
                                            value={part.title}
                                            className={field}
                                            onChange={(event) => {
                                                const title = event.target.value;
                                                setForm((previous) =>
                                                    previous
                                                        ? {
                                                            ...previous,
                                                            sections: previous.sections.map((item) =>
                                                                item.id === part.id ? { ...item, title } : item,
                                                            ),
                                                        }
                                                        : previous,
                                                );
                                            }}
                                        />
                                    </label>
                                    <SentenceTable
                                        key={`${part.id}-${form.language}`}
                                        lines={part.lines}
                                        language={form.language}
                                        onChange={(lines) =>
                                            setForm((previous) =>
                                                previous
                                                    ? {
                                                        ...previous,
                                                        sections: previous.sections.map((item) =>
                                                            item.id === part.id ? { ...item, lines } : item,
                                                        ),
                                                    }
                                                    : previous,
                                            )
                                        }
                                    />

                                    {form.sections.length > 1 && (
                                        <button type="button" className="text-sm font-medium text-rose-700 hover:underline"
                                            onClick={() => setForm({ ...form, sections: form.sections.filter((item) => item.id !== part.id) })}>
                                            <Trash2 className="h-4 w-4" aria-hidden />
                                        </button>
                                    )}
                                </fieldset>
                            ))}
                            <button type="button" className={secondary} onClick={() => setForm({ ...form, sections: [...form.sections, newSection()] })}>
                                <Plus size={16} aria-hidden="true" /> Thêm phần
                            </button>
                            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                        </div>
                        <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white px-5 py-4">
                            <button type="button" className={secondary} onClick={() => dialog.current?.close()}>Hủy</button>
                            <button type="submit" disabled={isSaving} className={`${primary} disabled:opacity-60`}>{isSaving ? "Đang lưu…" : editingId ? "Lưu thay đổi" : "Lưu nháp"}</button>
                        </footer>
                    </form>
                )}
            </dialog>
        </section>
    );
}

function SentenceTable({
    lines,
    language,
    onChange,
}: {
    lines: string;
    language: "en" | "fr";
    onChange: (lines: string) => void;
}) {
    const [fileName, setFileName] = useState("");
    const [isReading, setIsReading] = useState(false);
    const [message, setMessage] = useState("");
    const [audioUrl, setAudioUrl] = useState("");
    const [isGenerating, setIsGenerating] = useState(false);

    useEffect(() => {
        return () => {
            if (audioUrl) URL.revokeObjectURL(audioUrl);
        };
    }, [audioUrl]);
    // Mỗi lần tạo audio có một mã riêng. Nếu admin đổi ngôn ngữ,
    // thay nội dung hoặc đóng modal, kết quả của lần cũ sẽ được bỏ qua.
    const previewVersion = useRef(0);

    // Khi bảng bị đóng, bỏ qua kết quả Piper còn đang chạy.
    useEffect(() => {
        return () => {
            previewVersion.current += 1;
        };
    }, []);

    // Thu hồi URL khi đổi bản nghe thử hoặc đóng bảng.
    useEffect(() => {
        if (!audioUrl) return;

        return () => {
            URL.revokeObjectURL(audioUrl);
        };
    }, [audioUrl]);

    const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
    const sentences = lines.split("\n").map((line) => line.trim()).filter(Boolean);
    useEffect(() => {
        return () => {
            if (utteranceRef.current) window.speechSynthesis?.cancel();
        };
    }, []);
    function resetPreview() {
        // Kết quả của lần tạo giọng trước sẽ không được đưa vào trình phát.
        previewVersion.current += 1;
        setAudioUrl("");
        setIsGenerating(false);
        setMessage("");
    }
    async function importFile(file: File) {
        setMessage("");
        if (!file.name.toLowerCase().endsWith(".txt")) {
            setMessage("Hãy chọn tệp văn bản .txt.");
            return;
        }
        setIsReading(true);
        try {
            const text = await file.text();
            const imported = text
                .replace(/\s+/g, " ")
                .trim()
                .split(/(?<=[.!?])\s+/)
                .map((sentence) => sentence.trim())
                .filter(Boolean);
            if (!imported.length) {
                setMessage("Tệp không có nội dung để nhập.");
                return;
            }
            if (utteranceRef.current) window.speechSynthesis?.cancel();
            resetPreview();
            onChange(imported.join("\n"));
            setFileName(file.name);
            setMessage(`Đã nhập ${imported.length} câu.`);
        } catch {
            setMessage("Không đọc được tệp. Hãy thử lưu tệp dưới dạng TXT UTF‑8.");
        } finally {
            setIsReading(false);
        }
    }
    async function previewSentence(sentence: string) {
        const text = sentence.trim();
        if (!text || isReading || isGenerating) return;

        if (text.length > 500) {
            setMessage("Mỗi câu nghe thử được tối đa 500 ký tự.");
            return;
        }

        const version = ++previewVersion.current;
        const languageName = language === "fr" ? "tiếng Pháp" : "tiếng Anh";

        setIsGenerating(true);
        setAudioUrl("");
        setMessage(`Đang chuẩn bị giọng ${languageName}…`);

        try {
            const response = await fetch("/api/admin/skills/speaking/audio", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text, language }),
            });
            if (previewVersion.current !== version) return;

            if (!response.ok) {
                const data: unknown = await response.json().catch(() => null);
                const errorMessage =
                    typeof data === "object" && data !== null && "error" in data
                        ? String(data.error)
                        : "Không tạo được audio mẫu.";
                throw new Error(errorMessage);
            }

            const wav = await response.blob();

            // Chỉ hiển thị audio nếu admin vẫn đang ở đúng nội dung vừa chọn.
            if (previewVersion.current !== version) return;
            if (wav.size === 0) throw new Error("Piper trả về audio rỗng.");

            setAudioUrl(URL.createObjectURL(wav));
            setMessage("");
        } catch (error) {
            if (previewVersion.current !== version) return;

            console.error("[Speaking preview]", error);
            setMessage(error instanceof Error
                ? error.message
                : `Không tạo được giọng ${languageName}. Hãy thử lại.`);
        } finally {
            if (previewVersion.current === version) {
                setIsGenerating(false);
            }
        }
    }

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Câu luyện</h3>
                <span className="text-xs text-slate-500">{sentences.length} câu</span>
            </div>
            <label className="block rounded-xl border border-dashed border-violet-300 bg-violet-50 p-3 text-sm">
                <span className="mb-2 flex items-center gap-2 font-semibold text-violet-800">
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Tải tệp
                </span>
                <input
                    type="file"
                    accept=".txt,text/plain"
                    disabled={isReading}
                    className="block w-full text-sm"
                    onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (!file) return;
                        if (sentences.length && !window.confirm("Thay toàn bộ câu trong phần này bằng nội dung tệp mới?")) return;
                        void importFile(file);
                    }}
                />
                <span className="mt-2 block break-all text-xs text-slate-600">
                    {fileName || "Chọn tệp .txt chứa nội dung tiếng Anh hoặc tiếng Pháp."}
                </span>
            </label>
            <div className="max-h-64 overflow-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[360px] text-left text-sm">
                    <caption className="sr-only">Các câu luyện trong phần này</caption>
                    <thead className="sticky top-0 bg-slate-50">
                        <tr>
                            <th scope="col" className="px-3 py-2">STT</th>
                            <th scope="col" className="px-3 py-2">Nội dung</th>
                            <th scope="col" className="py-2 flex flex-cols items-ends">Thao tác</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {sentences.map((sentence, index) => (
                            <tr key={`${index}-${sentence}`}>
                                <td className="px-3 py-2">{index + 1}</td>
                                <td className="break-words px-3 py-2" lang={language}>
                                    {sentence}
                                </td>
                                <td className="px-3 py-2">
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            disabled={isReading}
                                            onClick={() => previewSentence(sentence)}
                                            aria-label={`Nghe thử câu ${index + 1}`}
                                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-violet-700 hover:bg-violet-50"
                                        >
                                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                                            Nghe thử
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isReading}
                                            aria-label={`Xóa câu ${index + 1}`}
                                            className="rounded-lg p-2 text-rose-700 hover:bg-rose-50"
                                            onClick={() => {
                                                resetPreview();
                                                onChange(sentences.filter((_, row) => row !== index).join("\n"));
                                            }}
                                        >
                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        ))}
                        {!sentences.length && (
                            <tr>
                                <td colSpan={3} className="px-3 py-6 text-center text-slate-500">
                                    Chưa có nội dung luyện tập.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {/* Một trình phát chung cho câu mà admin vừa bấm “Nghe thử”. */}
            {audioUrl && (
                <audio
                    key={audioUrl}
                    src={audioUrl}
                    controls
                    autoPlay
                    aria-label="Nghe thử câu luyện vừa chọn"
                    className="w-full"
                />
            )}

            <p role="status" className="text-xs text-slate-600">
                {isReading ? "Đang đọc tệp…" : message}
            </p>
        </div>
    );
}
