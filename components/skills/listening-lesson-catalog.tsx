"use client";

import { useMemo, useRef, useState } from "react";
import { BookOpenText, Search, ChevronLeft, ChevronRight } from "lucide-react";
import type { DictationSegment } from "@/lib/skills/dictation";

export type PublishedListeningLesson = {
    id: string;
    title: string;
    language: "en" | "fr";
    videoId: string;
    segments: DictationSegment[];
};

type LanguageFilter = "all" | "en" | "fr";

// 2 hàng trên desktop, mỗi hàng tối đa 4 bài.
const PAGE_SIZE = 8;

export default function ListeningLessonCatalog({
    lessons,
    onSelect,
}: {
    lessons: PublishedListeningLesson[];
    onSelect: (lessonId: string) => void;
}) {
    const top = useRef<HTMLElement>(null);
    const [page, setPage] = useState(1);
    const [query, setQuery] = useState("");
    const [language, setLanguage] = useState<LanguageFilter>("all");

    // Lọc toàn bộ danh sách trước khi phân trang.
    const visibleLessons = useMemo(() => {
        const normalized = query.trim().toLocaleLowerCase();
        return lessons.filter(
            (lesson) =>
                (language === "all" || lesson.language === language) &&
                (!normalized || lesson.title.toLocaleLowerCase().includes(normalized)),
        );
    }, [lessons, language, query]);

    const count = visibleLessons.length;
    const totalPages = Math.ceil(count / PAGE_SIZE);
    // Tránh trang trống khi danh sách đầu vào bị rút ngắn.
    const current = Math.min(page, Math.max(1, totalPages));
    const start = (current - 1) * PAGE_SIZE;
    const end = Math.min(start + PAGE_SIZE, count);
    const pageLessons = visibleLessons.slice(start, end);

    // Hiển thị tối đa 5 số trang quanh trang hiện tại.
    const first = Math.max(1, Math.min(current - 2, totalPages - 4));
    const pages = Array.from(
        { length: Math.min(5, totalPages) },
        (_, i) => first + i,
    );
    function goTo(next: number) {
        if (next < 1 || next > totalPages || next === current) return;
        setPage(next);
        // Trên màn hình nhỏ, đưa người học về đầu danh sách.
        if (top.current && top.current.getBoundingClientRect().top < 0) {
            top.current.focus({ preventScroll: true });
            top.current.scrollIntoView({ block: "start" });
        }
    }
    const navBtn =
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:border-violet-400 disabled:opacity-40 focus-visible:outline-violet-600";

    return (
        <section
            ref={top}
            tabIndex={-1}
            aria-label="Danh sách bài luyện nghe"
            className="scroll-mt-24 space-y-5"
        >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <label className="relative block w-full sm:max-w-md">
                    <span className="sr-only">Tìm bài chép chính tả</span>
                    <Search
                        className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                    />
                    <input
                        value={query}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            setPage(1);
                        }}
                        placeholder="Tìm kiếm tên bài học..."
                        className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
                    />
                </label>
                <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label="Lọc theo ngôn ngữ"
                >
                    {(
                        [
                            ["all", "Tất cả"],
                            ["en", "English"],
                            ["fr", "Français"],
                        ] as const
                    ).map(([value, label]) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={language === value}
                            onClick={() => {
                                setLanguage(value);
                                setPage(1);
                            }}
                            className={`rounded-full border px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-violet-500 ${language === value
                                    ? "border-violet-600 bg-violet-700 text-white"
                                    : "border-slate-200 bg-white text-slate-600 hover:border-violet-300"
                                }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            {visibleLessons.length ? (
                <ul className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                    {pageLessons.map((lesson) => (
                        <li
                            key={lesson.id}
                            className="mx-auto w-full max-w-[280px] min-w-0"
                        >
                            <button
                                type="button"
                                onClick={() => onSelect(lesson.id)}
                                className="group flex h-full w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-sm transition hover:-translate-y-1 hover:border-violet-200 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
                            >
                                <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-slate-100">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                        src={`https://i.ytimg.com/vi/${encodeURIComponent(lesson.videoId)}/hqdefault.jpg`}
                                        alt=""
                                        loading="lazy"
                                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                    />
                                    <span className="absolute bottom-3 right-3 rounded-lg bg-slate-950/80 px-2.5 py-1 text-xs font-semibold text-white">
                                        {lesson.segments.length} câu
                                    </span>
                                </div>
                                <div className="flex w-full flex-1 flex-col p-3">
                                    <p className="text-xs font-semibold text-violet-700">
                                        {lesson.language === "en" ? "English" : "Français"}
                                    </p>

                                    <h3 className="mt-1 line-clamp-2 break-words text-sm font-bold text-slate-900">
                                        {lesson.title}
                                    </h3>

                                    <p className="mt-2 text-xs text-slate-500">
                                        {lesson.segments.length} câu luyện tập
                                    </p>

                                    <span className="mt-2 self-start rounded-lg bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 group-hover:bg-violet-100">
                                        Bắt đầu luyện tập
                                    </span>
                                </div>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <div className="px-6 py-16 text-center">
                    <BookOpenText
                        className="mx-auto h-10 w-10 text-slate-400"
                        aria-hidden="true"
                    />
                    <p className="mt-4 font-semibold text-slate-800">
                        Không tìm thấy bài học phù hợp
                    </p>
                    <p className="mt-2 text-sm text-slate-500">
                        Hãy thử từ khóa hoặc ngôn ngữ khác.
                    </p>
                </div>
            )}

            {totalPages > 1 && (
                <footer className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 pt-4 sm:flex-row">
                    <p aria-live="polite" className="text-sm text-slate-600">
                        {start + 1}–{end} trong {count} bài học
                    </p>
                    <nav
                        className="flex max-w-full items-center gap-1"
                        aria-label="Phân trang bài nghe"
                    >
                        <button
                            type="button"
                            className={navBtn}
                            disabled={current === 1}
                            aria-label="Trang trước"
                            onClick={() => goTo(current - 1)}
                        >
                            <ChevronLeft size={18} />
                        </button>
                        <span className="px-3 text-sm min-[420px]:hidden">
                            Trang {current}/{totalPages}
                        </span>
                        {pages.map((n) => (
                            <button
                                key={n}
                                type="button"
                                aria-label={`Trang ${n}`}
                                aria-current={current === n ? "page" : undefined}
                                onClick={() => goTo(n)}
                                className={
                                    navBtn +
                                    " max-[420px]:hidden aria-[current=page]:border-violet-700 aria-[current=page]:bg-violet-700 aria-[current=page]:text-white"
                                }
                            >
                                {n}
                            </button>
                        ))}
                        <button
                            type="button"
                            className={navBtn}
                            disabled={current === totalPages}
                            aria-label="Trang sau"
                            onClick={() => goTo(current + 1)}
                        >
                            <ChevronRight size={18} />
                        </button>
                    </nav>
                </footer>
            )}
        </section>
    );
}
