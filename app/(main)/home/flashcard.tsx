"use client";

import { useEffect, useMemo, useState } from "react";
import { SaveButton, useProgress } from "@/components/profile/library";
import Link from "next/link";
import QuizletTest from "@/components/flashcards/quizlet-test";
import QuizletAccess from "@/components/flashcards/quizlet-access";
import {
    BookOpen, Star,
    ArrowRight, Check, Layers3, GraduationCap, ClipboardCheck, LayoutGrid, Headphones, ChevronRight,
} from "lucide-react";
import styles from "./Boats.module.css";

import { validateQuizletUrl, type QuizletEmbedMode } from "@/lib/quizlet-url";
import { Button } from "@/components/ui/button";

// Kiểu dữ liệu đồng bộ với API /api/flashcards
type Language = "fr" | "en";

type PublicFlashcardSet = {
    _id: string;
    slug: string;
    clickCount: number;
    title: string;
    description: string;
    language: Language;
    level: string;
    quizletUrl?: string;
    modes?: Partial<Record<QuizletEmbedMode, { enabled: boolean; embedUrl: string }>>;
    status?: "draft" | "published";

};

const modes = [
    { id: "flashcards", label: "Thẻ từ", icon: Layers3 },
    { id: "learn", label: "Học", icon: GraduationCap },
    { id: "test", label: "Kiểm tra", icon: ClipboardCheck },
    { id: "match", label: "Ghép cặp", icon: LayoutGrid },
    { id: "spell", label: "Đánh vần", icon: Headphones },
] as const;

export default function FlashcardSection() {
    // Giữ mặc định tiếng Pháp như giao diện cũ
    const [language, setLanguage] = useState<Language>("fr");
    const [selectedId, setSelectedId] = useState<string | null>(null);

    // Dữ liệu thật từ MongoDB thông qua Public API
    const [rows, setRows] = useState<PublicFlashcardSet[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        const controller = new AbortController();

        async function loadFlashcards() {
            setLoading(true);
            setError("");

            try {
                // Sử dụng cùng API với trang /flashcards
                const response = await fetch("/api/flashcards", {
                    cache: "no-store",
                    signal: controller.signal,
                });

                if (!response.ok) {
                    throw new Error(
                        `Không tải được danh sách bộ thẻ (${response.status}).`,
                    );
                }

                const data: unknown = await response.json();

                if (!Array.isArray(data)) {
                    throw new Error("Dữ liệu API không hợp lệ.");
                }

                // Kiểm tra dữ liệu trước khi sử dụng
                const published = data.filter(
                    (item): item is PublicFlashcardSet => {
                        if (
                            typeof item !== "object" ||
                            item === null
                        ) {
                            return false;
                        }

                        const row = item as Record<string, unknown>;

                        return (
                            typeof row._id === "string" &&
                            typeof row.slug === "string" &&
                            typeof row.title === "string" &&
                            typeof row.description === "string" &&
                            typeof row.level === "string" &&
                            (row.language === "en" ||
                                row.language === "fr") &&
                            (row.status === undefined ||
                                row.status === "published")
                        );
                    },
                );

                if (!controller.signal.aborted) {
                    setRows(published);
                }
            } catch (err) {
                if (controller.signal.aborted) return;

                setError(
                    err instanceof Error
                        ? err.message
                        : "Không thể tải danh sách Flashcard.",
                );
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }

        void loadFlashcards();

        return () => controller.abort();
    }, []);

    // Lọc bộ thẻ theo ngôn ngữ được chọn
    const sets = useMemo(
        () => rows.filter((item) => item.language === language),
        [rows, language],
    );

    // Xếp hạng sau khi lọc EN/FR. Giữ thứ tự API khi bằng điểm.
    const topSets = useMemo(() => [...sets]
        .sort((a, b) => (b.clickCount ?? 0) - (a.clickCount ?? 0))
        .slice(0, 5), [sets]);

    const [hoverId, setHoverId] = useState<string | null>(null);
    const [previewId, setPreviewId] = useState<string | null>(null);
    const [modeId, setModeId] = useState<QuizletEmbedMode>("flashcards");

    // Chỉ tải preview nếu chuột dừng trên một thẻ.
    useEffect(() => {
        if (!hoverId) return;
        const timer = setTimeout(() => setPreviewId(hoverId), 350);
        return () => clearTimeout(timer);
    }, [hoverId]);

    function clearPreview() {
        setHoverId(null);
        setPreviewId(null);
    }

    const activeSet = topSets.find(s => s._id === selectedId) ?? topSets[0];
    const selectedSet = topSets.find(s => s._id === previewId) ?? activeSet;
    const previewing = activeSet !== selectedSet;

    function getModes(set?: PublicFlashcardSet) {
        return modes.flatMap(mode => {
            const config = set?.modes?.[mode.id];
            if (!config?.enabled || typeof config.embedUrl !== "string") return [];
            const url = validateQuizletUrl(config.embedUrl, true);
            return url ? [{ ...mode, url }] : [];
        });
    }

    const activeModes = getModes(activeSet);
    const activeMode = activeModes.find(m => m.id === modeId) ?? activeModes[0];
    const availableModes = previewing ? getModes(selectedSet) : activeModes;
    const currentMode = previewing ? availableModes[0] : activeMode;
    const embedUrl = currentMode?.url;
    useProgress("flashcard", selectedId ? activeSet?.slug ?? "" : "", activeSet?.title ?? "", 0, 0, activeMode?.id);

    function chooseSet(item: PublicFlashcardSet) {
        clearPreview();
        if (item._id !== activeSet?._id) setModeId("flashcards");
        setSelectedId(item._id);
        // Không chờ thống kê và không đảo thứ tự khi học viên đang chọn.
        void fetch(`/api/flashcards/${encodeURIComponent(item.slug)}/click`, {
            method: "POST", keepalive: true,
        }).then(r => {
            if (!r.ok) console.warn("Không ghi được lượt chọn", r.status);
        }).catch(() => console.warn("Không kết nối được API lượt chọn"));
    }

    function changeLanguage(value: Language) {
        if (language === value) return;
        setModeId("flashcards");
        clearPreview();
        setLanguage(value);
        setSelectedId(null);
    }

    return (
        <section
            aria-labelledby="flashcard-heading"
            className="bg-[#F6F3FF] px-4 pb-8 sm:px-6 lg:pb-10"
        >
            <div className="mx-auto max-w-7xl">
                <div aria-hidden="true" className="flex items-center gap-4 pb-2">
                    <span className="h-px flex-1 bg-linear-to-r from-transparent to-violet-300" />
                    <Star strokeWidth={1.5} className={`${styles.dividerStar} size-10 fill-[#FFD54F] text-[#E59A12] sm:size-12`} />
                    <span className="h-px flex-1 bg-linear-to-l from-transparent to-violet-300" />
                </div>
                <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                    <div>
                        <span className="flex items-center gap-2 text-xs font-bold tracking-widest text-[#5143EF]">
                            <Layers3 className="size-4" /> HỌC VỚI FLASHCARD
                        </span>
                        <h2 id="flashcard-heading" className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                            Ghi nhớ từ vựng dễ dàng
                        </h2>
                    </div>
                    {/* Bộ lọc ngôn ngữ */}
                    <div
                        role="group"
                        aria-label="Ngôn ngữ bộ thẻ"
                        className="inline-flex shrink-0 gap-1 rounded-full border border-[#E5DFFF] bg-white p-1"
                    >
                        {(
                            [
                                { value: "fr", label: "Tiếng Pháp" },
                                { value: "en", label: "Tiếng Anh" },
                            ] as const
                        ).map((item) => (
                            <Button
                                key={item.value}
                                type="button"
                                variant="ghost"
                                aria-pressed={language === item.value}
                                onClick={() => changeLanguage(item.value)}
                                className={`rounded-full px-5 ${language === item.value
                                    ? "bg-[#5143EF] text-white hover:bg-[#4435DC] hover:text-white"
                                    : "text-slate-600 hover:bg-[#F6F3FF]"
                                    }`}
                            >
                                {item.label}
                            </Button>
                        ))}
                    </div>
                </div>

                {selectedSet && !loading && !error ? (
                    <>
                        {/* Đồng bộ chiều cao hai cột trên desktop */}
                        <div className="mt-6 grid items-stretch gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,32%)]">
                            <aside className="min-w-0 lg:relative lg:col-start-2 lg:row-start-1">
                                <div className="flex flex-col lg:absolute lg:inset-0">
                                    {/* Không dùng khung trắng chung. Mỗi bài là một thuyền. */}
                                    <div className="flex min-h-0 flex-col gap-8 overflow-y-auto px-3 py-6 lg:flex-1">
                                        {topSets.map((item, i) => {
                                            const active = activeSet?._id === item._id;
                                            const color = ["#6952ef", "#f98c61", "#26aaa6", "#e981ac", "#5486ec"][i];
                                            return (
                                                <button key={item._id} type="button" aria-pressed={active}
                                                    className={styles.boat} style={{ animationDelay: `-${i * .87}s` }}
                                                    onPointerEnter={e => {
                                                        if (e.pointerType === "mouse" && !active) setHoverId(item._id);
                                                    }}
                                                    onPointerLeave={clearPreview} onPointerCancel={clearPreview}
                                                    onClick={() => chooseSet(item)}>
                                                    <span className="flex min-h-20 items-center gap-3 rounded-2xl border border-violet-100 bg-white p-3 text-left shadow-md transition-transform in-aria-pressed:border-indigo-400">
                                                        <svg aria-hidden="true" viewBox="0 0 54 54" width="44" className="shrink-0">
                                                            <circle cx="27" cy="27" r="26" fill={color} opacity=".11" />
                                                            <path d="M26 8V36" stroke="#414067" strokeWidth="2" />
                                                            <path d="M23 12L9 32H23Z" fill={color} opacity=".5" />
                                                            <path d="M29 9Q44 21 44 32H29Z" fill={color} />
                                                            <path d="M7 35H47L40 43H15Z" fill="#393569" />
                                                            <path d="M8 45q5 4 10 0t10 0t10 0t9 0" fill="none" stroke="#75bbea" strokeWidth="2" />
                                                        </svg>
                                                        <span className="line-clamp-3 min-w-0 flex-1 text-sm font-bold wrap-anywhere">{item.title}</span>
                                                        {active ? <Check className="size-4 text-indigo-600" /> : <ArrowRight className="size-4 text-indigo-400" />}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </aside>
                            <div className="min-w-0 rounded-2xl border border-violet-100 bg-white p-3 shadow-sm sm:p-5">
                                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                    <div className="min-w-0 flex-1 basis-56 wrap-anywhere">
                                        <h3 className="text-lg font-bold text-slate-900">{selectedSet.title}</h3>
                                        <p className="text-sm leading-6 text-slate-500">{selectedSet.description}</p>
                                    </div>
                                    <Link
                                        href="/flashcards"
                                        className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-600 transition-colors hover:text-indigo-800"
                                    >
                                        Xem tất cả
                                        <ChevronRight className="size-4" />
                                    </Link>
                                    <SaveButton compact item={{ kind: "flashcard", id: selectedSet.slug, title: selectedSet.title }} />
                                </div>
                                {availableModes.length > 1 && (
                                    <div role="group" aria-label="Chế độ học" className="mb-3 flex flex-wrap gap-2">
                                        {availableModes.map(({ id, label, icon: Icon }) => (
                                            <button
                                                key={id}
                                                type="button"
                                                aria-pressed={currentMode.id === id}
                                                onClick={() => { setSelectedId(selectedSet._id); setModeId(id); }}
                                                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 aria-pressed:border-indigo-200 aria-pressed:bg-indigo-50 aria-pressed:text-indigo-700"
                                            >
                                                <Icon className="size-4" /> {label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {embedUrl && currentMode?.id === "test" ? (
                                    <QuizletTest
                                        key={embedUrl}
                                        src={embedUrl}
                                        center={!previewing && modeId === "test"}
                                        title={`Quizlet — ${selectedSet.title} — Kiểm tra`}
                                    />
                                ) : embedUrl ? (
                                    <iframe
                                        key={selectedSet._id + embedUrl}
                                        src={embedUrl}
                                        title={`Quizlet — ${selectedSet.title}`}
                                        allowFullScreen
                                        loading="lazy"
                                        className="block h-[clamp(500px,60dvh,600px)] w-full rounded-xl border-0 bg-[#F6F3FF]"
                                    />
                                ) : (
                                    <p role="status" className="rounded-xl bg-[#F6F3FF] p-6 text-center text-sm text-slate-600">
                                        Bộ thẻ này chưa có chế độ học nhúng khả dụng.
                                    </p>
                                )}

                                <div className="mt-3 empty:hidden [&>div]:mb-0 [&>div]:flex-wrap">
                                    <QuizletAccess url={selectedSet.quizletUrl} hasEmbed={Boolean(embedUrl)} />
                                </div>
                            </div>
                        </div>
                    </>
                ) : (
                    <div role={error ? "alert" : "status"} className="mt-6 flex flex-col items-center gap-2 rounded-2xl bg-white p-8 text-center">
                        <BookOpen className="size-8 text-[#5143EF]" />
                        <p className="font-semibold text-slate-700">
                            {loading ? "Đang tải bộ từ vựng…" : error ||
                                `Chưa có bộ thẻ ${language === "fr" ? "tiếng Pháp" : "tiếng Anh"}.`}
                        </p>
                    </div>
                )}

                {/* Hỗ trợ trình đọc màn hình */}
                <p
                    className="sr-only"
                    role="status"
                    aria-atomic="true"
                >
                    {selectedSet
                        ? `Đang chọn ${selectedSet.title}`
                        : "Chưa có bộ thẻ"}
                </p>
            </div>
        </section>
    );
}
