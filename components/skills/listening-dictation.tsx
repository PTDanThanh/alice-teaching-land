"use client";

import { SaveButton, useProgress } from "@/components/profile/library";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  FileText,
  AudioLines,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Check,
  Pause,
  Play,
  RotateCcw,
  Repeat,
  List,
  Search,
  PenLine,
  X,
} from "lucide-react";
import {
  formatMs,
  gradeDictation,
  type DictationSegment,
  type WordResult,
} from "@/lib/skills/dictation";
import ListeningLessonCatalog, {
  type PublishedListeningLesson,
} from "./listening-lesson-catalog";
import { useDetailSelection, useResumePosition } from "./use-detail-selection";
type YTPlayer = {
  destroy(): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
  getPlayerState(): number;
};
type YTApi = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady: () => void;
        onError: (event: { data: number }) => void;
      };
    },
  ) => YTPlayer;
};
declare global {
  interface Window {
    YT?: YTApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}
let youtubeApiPromise: Promise<void> | null = null;
function ensureYouTubeApi(): Promise<void> {
  if (typeof window === "undefined")
    return Promise.reject(new Error("Browser only"));
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeApiPromise) return youtubeApiPromise;
  youtubeApiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve();
    };
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        youtubeApiPromise = null;
        reject(new Error("Không thể tải YouTube IFrame API."));
      };
      document.head.appendChild(script);
    }
  });
  return youtubeApiPromise;
}
const btn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-white px-2 sm:px-3 py-2 text-sm font-semibold hover:bg-violet-50 disabled:opacity-40";
const card =
  "min-w-0 rounded-[22px] border border-indigo-100 bg-white shadow-[0_5px_16px_#5841b014]";
type Lesson = PublishedListeningLesson;

// 4. Popover chỉ mở khi nhấn nút. Đóng bằng Escape, click ngoài hoặc chọn bài.
function LessonPicker({
  items,
  current,
  choose,
  back,
}: {
  items: Lesson[];
  current: Lesson;
  choose: (id: string) => void;
  back: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const normalize = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replaceAll("đ", "d");
  const matches = items
    .map((lesson, i) => ({ lesson, i }))
    .filter(({ lesson }) =>
      normalize(lesson.title).includes(normalize(query.trim())),
    );
  return (
    <div ref={root} className="relative z-30">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        className={btn + " border-violet-600 !text-base"}
        onClick={() => {
          setQuery("");
          setOpen(!open);
        }}
      >
        <List className="text-violet-700" />
        Danh sách bài học
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-3 w-[min(420px,calc(100vw_-_6rem))] rounded-2xl border border-indigo-100 bg-white p-3 shadow-[0_10px_36px_#35227838]">
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-indigo-200 px-3 focus-within:ring-2 focus-within:ring-violet-400">
            <Search size={19} />
            <input
              autoFocus
              aria-label="Tìm bài học"
              className="min-w-0 flex-1 py-3 outline-none"
              placeholder="Tìm bài học..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              aria-label="Đóng"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          </div>
          <div className="max-h-[min(38dvh,320px)] divide-y divide-indigo-50 overflow-y-auto overscroll-contain">
            {!matches.length && (
              <p className="p-4 text-sm">Không tìm thấy bài học.</p>
            )}
            {matches.map(({ lesson, i }) => {
              const selected = lesson.id === current.id;
              return (
                <button
                  type="button"
                  key={lesson.id}
                  aria-current={selected ? "true" : undefined}
                  className="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-slate-50 aria-[current=true]:bg-violet-50 aria-[current=true]:text-violet-700"
                  onClick={() => {
                    setOpen(false);
                    trigger.current?.focus();
                    if (!selected) choose(lesson.id);
                  }}
                >
                  <span className="rounded-xl bg-indigo-100/70 p-3 font-bold">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1 break-words font-bold">
                    {lesson.title}
                    <small className="block font-normal text-slate-600">
                      {lesson.segments.length} câu ·{" "}
                      {lesson.language === "fr" ? "Français" : "English"}
                    </small>
                  </span>
                  {selected && <Check />}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="mt-2 px-3 py-2 text-sm font-semibold text-violet-700"
            onClick={back}
          >
            Xem toàn bộ danh mục →
          </button>
        </div>
      )}
    </div>
  );
}
function WordFeedback({ words }: { words: WordResult[] }) {
  return (
    <div className="flex flex-wrap gap-2 leading-7">
      {words.map((word, index) => {
        const style = {
          correct: "border-emerald-200 bg-emerald-50 text-emerald-800",
          substitution: "border-rose-200 bg-rose-50 text-rose-800",
          missing: "border-amber-200 bg-amber-50 text-amber-900",
          extra: "border-sky-200 bg-sky-50 text-sky-800",
        }[word.kind];
        const label = {
          correct: word.expected,
          substitution: `${word.actual} → ${word.expected}`,
          missing: `Thiếu: ${word.expected}`,
          extra: `Thừa: ${word.actual}`,
        }[word.kind];
        return (
          <span
            key={`${word.kind}-${index}`}
            className={`rounded-lg border px-2 py-1 text-sm ${style}`}
          >
            {label}
          </span>
        );
      })}
    </div>
  );
}

// 1. Trang cha quản lý banner và 4 tab. Component này chỉ điều phối danh mục và bài luyện.
export default function ListeningDictation() {
  const [lessons, setLessons] = useState<PublishedListeningLesson[]>([]);
  const {
    selectedId: selectedLessonId,
    openDetail,
    closeDetail,
  } = useDetailSelection("lessonId");
  const [loadingLessons, setLoadingLessons] = useState(true);
  const [lessonLoadError, setLessonLoadError] = useState("");
  const selectedLesson =
    lessons.find((lesson) => lesson.id === selectedLessonId) ?? null;
  useEffect(() => {
    let cancelled = false;
    fetch("/api/skills/listening", { cache: "no-store" })
      .then(async (response) => {
        const data: unknown = await response.json();
        if (!response.ok) {
          const errorMessage =
            typeof data === "object" && data !== null && "error" in data
              ? String(data.error)
              : "Không tải được bài luyện nghe.";
          throw new Error(errorMessage);
        }
        if (!Array.isArray(data))
          throw new Error("Dữ liệu bài luyện nghe không hợp lệ.");
        if (!cancelled) setLessons(data as PublishedListeningLesson[]);
        // Quan trọng: KHÔNG tự động chọn bài học đầu tiên. Danh mục là trang hiển thị ban đầu.
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setLessonLoadError(
            error instanceof Error ? error.message : "Không tải được dữ liệu.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoadingLessons(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (loadingLessons) {
    return (
      <div
        role="status"
        className="rounded-3xl p-10 text-center text-sm text-slate-600"
      >
        Đang tải danh sách bài chép chính tả...
      </div>
    );
  }
  if (lessonLoadError) {
    return (
      <div
        role="alert"
        className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900"
      >
        {lessonLoadError}
      </div>
    );
  }

  if (!selectedLesson)
    return (
      <ListeningLessonCatalog
        lessons={lessons}
        onSelect={(id) => openDetail(id)}
      />
    );
  // Đổi bài bằng URL hoặc nút Back cũng đặt lại câu và kết quả.
  return (
    <Practice
      key={selectedLesson.id}
      selectedLesson={selectedLesson}
      lessons={lessons}
      selectLesson={(id) => openDetail(id)}
      back={() => closeDetail()}
    />
  );
}

function Practice({
  selectedLesson,
  lessons,
  selectLesson,
  back,
}: {
  selectedLesson: Lesson;
  lessons: Lesson[];
  selectLesson: (id: string) => void;
  back: () => void;
}) {
  const resume = useResumePosition(selectedLesson.segments.length);
  const [initialIndex] = useState(resume.index);
  const [index, setIndex] = useState(initialIndex);

  // Hai vị trí độc lập: index giữ câu đang làm, playingIndex theo đồng hồ video.
  const [transcript, setTranscript] = useState(resume.transcript);
  const [playingIndex, setPlayingIndex] = useState(-1);
  const [autoScroll, setAutoScroll] = useState(true);
  const highlight = transcript ? playingIndex : index;
  const segments = selectedLesson.segments;
  const active = segments[index] ?? null;
  // Lưu bản nháp từng câu trong phiên hiện tại. Đổi bài sẽ unmount Practice.
  const [drafts, setDrafts] = useState<
    Record<string, { value: string; checked: boolean }>
  >({});
  const answer = active ? (drafts[active.id]?.value ?? "") : "";
  const submitted = !!active && !!drafts[active.id]?.checked;
  function setAnswer(value: string, checked = false) {
    if (active)
      setDrafts((old) => ({ ...old, [active.id]: { value, checked } }));
  }
  const [message, setMessage] = useState("");
  const [results, setResults] = useState<Record<string, number>>({});
  const grade =
    submitted && active ? gradeDictation(active.text, answer) : null;
  // 5. Tiến độ tính theo số ID đã chấm, kể cả điểm 0. Chấm lại chỉ cập nhật điểm.
  const completed = segments.filter(
    (segment) => results[segment.id] !== undefined,
  ).length;
  useProgress("listening", selectedLesson.id, selectedLesson.title,
    highlight, segments.length, transcript ? "transcript" : "",
    segments.length > 0 && completed === segments.length);
  const handlePlayerMessage = useCallback(
    (text: string) => setMessage(text),
    [],
  );
  const submit = () => {
    if (!active || !answer.trim()) return;
    const result = gradeDictation(active.text, answer);
    setResults((previous) => ({ ...previous, [active.id]: result.percent }));

    setAnswer(answer, true);
  };
  const videoId = selectedLesson.videoId;
  const onMessage = handlePlayerMessage;
  const videoPanel = useRef<HTMLElement>(null);
  const practicePanel = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const video = videoPanel.current;
    const panel = practicePanel.current;
    if (!transcript || !video || !panel) return;

    const syncHeight = () => {
      panel.style.height = `${video.getBoundingClientRect().height}px`;
    };
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(video, { box: "border-box" });
    return () => {
      observer.disconnect();
      panel.style.removeProperty("height");
    };
  }, [transcript]);

  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [rates, setRates] = useState<number[]>([1]);
  const [speed, setSpeed] = useState(1);

  const [time, setTime] = useState(0);
  const [total, setTotal] = useState(0);
  // Khóa vòng lặp theo vị trí câu, không đổi theo từng nhịp highlight.
  const [repeatIndex, setRepeatIndex] = useState<number | null>(null);
  const loop = repeatIndex !== null;
  const pending = useRef<{ index: number; until: number } | null>(null);
  useEffect(() => {
    let disposed = false;
    const target = mountRef.current;
    if (!target) return;
    // Iframe chỉ được tạo lại khi video thay đổi, không phải mỗi câu.
    const child = document.createElement("div");
    target.replaceChildren(child);
    void ensureYouTubeApi()
      .then(() => {
        if (disposed || !window.YT?.Player) return;
        playerRef.current = new window.YT.Player(child, {
          videoId,
          width: "100%",
          height: "100%",
          playerVars: {
            playsinline: 1,
            controls: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (disposed) return;
              const available =
                playerRef.current?.getAvailablePlaybackRates?.();
              if (available?.length) setRates(available);
              const player = playerRef.current;
              if (player && segments[initialIndex]?.startMs > 0) {
                player.seekTo(segments[initialIndex].startMs / 1000, true);
                player.pauseVideo();
              }
              setReady(true);
            },
            onError: (event) => {
              if (disposed) return;
              setReady(false);
              onMessage(`Không thể phát video (YouTube error ${event.data}).`);
            },
          },
        });
      })
      .catch((error: unknown) => {
        if (!disposed)
          onMessage(
            error instanceof Error
              ? error.message
              : "Không tải được YouTube Player.",
          );
      });
    return () => {
      disposed = true;
      try {
        playerRef.current?.destroy();
      } catch {
        /* Player may be uninitialized. */
      }
      playerRef.current = null;
      target.replaceChildren();
    };
  }, [videoId, onMessage, segments, initialIndex]);

  // YouTube dùng giây, trong khi API của ứng dụng dùng mili giây.
  const seek = useCallback(
    (i: number, play: boolean) => {
      const p = playerRef.current,
        target = segments[i];
      if (!ready || !p || !target) return;
      pending.current = { index: i, until: performance.now() + 1500 };
      if (!play) p.pauseVideo();
      p.seekTo(target.startMs / 1000, true);
      if (play) p.playVideo();
      else p.pauseVideo();
      setTime(target.startMs);
      setPlayingIndex(i);
    },
    [ready, segments],
  );

  // Không tạo lại iframe khi chuyển tab. Chỉ thay quy tắc dừng ở biên câu.
  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => {
      const p = playerRef.current;
      if (!p) return;
      const state = p.getPlayerState();
      const ms = Math.round(p.getCurrentTime() * 1000);
      setPlaying(state === 1);
      setTotal(Math.round(p.getDuration() * 1000));
      // Bỏ qua số đo cũ trong lúc YouTube xử lý lệnh tua.
      const request = pending.current;
      if (request) {
        const target = segments[request.index];
        if (
          performance.now() < request.until &&
          (ms < target.startMs - 100 || ms >= target.endMs)
        )
          return;
        pending.current = null;
      }
      // Khoảng nghỉ giữa hai câu có giá trị -1.
      setPlayingIndex(
        segments.findIndex((s) => s.startMs <= ms && ms < s.endMs),
      );
      setTime((old) => (state !== 1 || Math.abs(old - ms) >= 250 ? ms : old));
      if (repeatIndex !== null) {
        const item = segments[repeatIndex];
        if (
          item &&
          item.endMs > item.startMs &&
          (state === 0 || (state === 1 && ms >= item.endMs))
        )
          seek(repeatIndex, true);
      } else if (
        !transcript &&
        active &&
        state === 1 &&
        ms >= active.endMs - 40
      )
        p.pauseVideo();
    }, 80);
    return () => window.clearInterval(timer);
  }, [ready, active, segments, transcript, repeatIndex, seek]);

  function changeMode(next: boolean) {
    if (next === transcript) return;
    setTranscript(next);
    setRepeatIndex(null);
    // Về đúng câu đang làm, giữ nguyên nội dung đã nhập và điểm.
    if (!next) seek(index, false);
  }
  function moveTo(i: number) {
    if (!ready || !segments[i]) return;
    if (!transcript) setIndex(i);
    if (loop) setRepeatIndex(i);
    seek(i, transcript);
  }
  function toggle() {
    const p = playerRef.current;
    if (!p || !ready) return;
    if (p.getPlayerState() === 1) {
      p.pauseVideo();
      return;
    }
    const i = repeatIndex ?? (transcript ? -1 : index);
    const target = segments[i];
    const ms = p.getCurrentTime() * 1000;
    if (target && (ms < target.startMs || ms >= target.endMs - 120)) {
      seek(i, true);
      return;
    }
    if (p.getPlayerState() === 0) p.seekTo(0, true);
    p.playVideo();
  }
  const duration = transcript
    ? total
    : active
      ? Math.max(0, active.endMs - active.startMs)
      : 0;
  const elapsed = transcript
    ? time
    : Math.max(0, Math.min(duration, time - (active?.startMs ?? 0)));
  // 7. Tự cuộn tới câu đang chọn. Nút cuộn ngang chỉ xem danh sách, không đổi câu.
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (transcript && !autoScroll) return;
    const row = rail.current;
    const item = row?.children[highlight] as HTMLElement | undefined;
    if (row && item)
      row.scrollTo({
        left: item.offsetLeft - (row.clientWidth - item.offsetWidth) / 2,
        behavior: "auto",
      });
  }, [highlight, transcript, autoScroll]);
  // Giữ đủ bài Anh và Pháp như danh sách cũ. Đánh số trước khi lọc từ khóa.
  const items = lessons;
  const number = items.findIndex((l) => l.id === selectedLesson.id) + 1;
  return (
    <div className="min-w-0 rounded-3xl bg-gradient-to-b from-[#f6f4ff] to-[#f0edff] text-[#15143e]">
      <div className="space-y-5 p-2 sm:p-4">
        <div className="flex flex-wrap items-center gap-3 md:gap-5">
          <LessonPicker
            items={items}
            current={selectedLesson}
            choose={selectLesson}
            back={back}
          />

          <h2 className="order-last w-full break-words text-xl font-bold md:order-none md:min-w-48 md:flex-1 md:border-l md:border-indigo-200 md:pl-5 xl:text-2xl">
            {/^bài\s+\d+/i.test(selectedLesson.title)
              ? ""
              : "Bài " + number + " · "}
            {selectedLesson.title}
          </h2>
          <div className="ml-auto flex items-center gap-3 text-sm font-semibold">
            <progress
              aria-label="Tiến độ đã chấm"
              className="hidden h-3 w-[15vw] max-w-64 overflow-hidden rounded-full accent-violet-600 sm:block"
              value={completed}
              max={segments.length || 1}
            />
            {completed}/{segments.length} câu
            <SaveButton compact item={{ kind: "listening", id: selectedLesson.id, title: selectedLesson.title }} />
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.18fr)_minmax(0,1fr)]">
          <section
            ref={videoPanel}
            aria-label="Video bài luyện nghe"
            className={card + " p-3 sm:p-4" + (transcript ? " self-start" : "")}
          >
            <div>
              <div className="aspect-video min-h-[200px] overflow-hidden rounded-xl bg-slate-950">
                <div
                  ref={mountRef}
                  className="h-full w-full"
                  aria-label="Video bài học"
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  className="rounded-full bg-violet-700 p-3 text-white disabled:opacity-50"
                  onClick={toggle}
                  disabled={!ready || (!transcript && !active)}
                  aria-label={playing ? "Tạm dừng" : "Nghe câu này"}
                >
                  {playing ? (
                    <Pause size={20} />
                  ) : (
                    <Play size={20} fill="currentColor" />
                  )}
                </button>
                {/* Các vạch biểu thị tiến độ, không phải dữ liệu phổ âm. */}
                <div
                  aria-hidden
                  className="hidden h-9 flex-1 items-center gap-[3px] sm:flex"
                >
                  {Array.from({ length: 42 }, (_, i) => (
                    <span
                      key={i}
                      className={`flex-1 rounded-full ${i * duration < elapsed * 42 ? "bg-violet-600" : "bg-indigo-100"}`}
                      style={{
                        height:
                          6 +
                          Math.round(
                            Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45)) *
                              25,
                          ),
                      }}
                    />
                  ))}
                </div>
                <span className="mr-auto text-xs tabular-nums sm:text-sm">
                  {formatMs(elapsed)} / {formatMs(duration)}
                </span>
                <button
                  type="button"
                  aria-label="Lặp lại câu"
                  aria-pressed={loop}
                  disabled={
                    !ready || (!loop && (highlight < 0 || !segments.length))
                  }
                  className={
                    btn +
                    " aria-pressed:bg-violet-100 aria-pressed:text-violet-700"
                  }
                  onClick={() => {
                    setRepeatIndex(loop ? null : highlight);
                  }}
                >
                  <Repeat size={17} />
                </button>
                <select
                  aria-label="Tốc độ phát"
                  value={speed}
                  disabled={!ready}
                  className="h-10 rounded-xl border border-indigo-100 px-1 text-sm"
                  onChange={(e) => {
                    const rate = Number(e.target.value);
                    playerRef.current?.setPlaybackRate(rate);
                    setSpeed(rate);
                  }}
                >
                  {rates.map((r) => (
                    <option key={r} value={r}>
                      {r}×
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {message && (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
              >
                {message}
              </p>
            )}
          </section>
          <section
            ref={practicePanel}
            className={card + " flex min-h-0 flex-col p-3 sm:p-5" + (transcript ? " overflow-hidden" : "")}
          >
            <div
              role="group"
              aria-label="Chế độ luyện nghe"
              className="grid grid-cols-2 border-b border-indigo-100"
            >
              {(
                [
                  ["Chép chính tả", PenLine, false],
                  ["Transcript", FileText, true],
                ] as const
              ).map(([name, Icon, value]) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={transcript === value}
                  onClick={() => changeMode(value)}
                  className="flex items-center justify-center gap-2 border-b-2 border-transparent pb-3 text-sm font-bold text-slate-500 aria-pressed:border-violet-700 aria-pressed:text-violet-700 sm:text-lg"
                >
                  <Icon size={19} />
                  {name}
                </button>
              ))}
            </div>
            {transcript ? (
              <ListeningTranscript
                segments={segments}
                activeIndex={playingIndex}
                autoScroll={autoScroll}
                onAutoScrollChange={setAutoScroll}
                onSelect={moveTo}
                ready={ready}
              />
            ) : (
              <>
                <div className="mt-4 flex items-center justify-between gap-2">
                  <label
                    htmlFor="dictation-answer"
                    className="text-sm font-medium"
                  >
                    Nội dung bạn nghe được
                  </label>
                  {active && (
                    <span className="rounded-full bg-violet-100 px-3 py-1 text-sm font-bold text-violet-700">
                      Câu {index + 1}/{segments.length}
                    </span>
                  )}
                </div>
                {active ? (
                  <>
                    <textarea
                      id="dictation-answer"
                      rows={3}
                      aria-label="Nội dung chép chính tả"
                      spellCheck={false}
                      lang={selectedLesson.language}
                      value={answer}
                      onChange={(event) => {
                        setAnswer(event.target.value);
                      }}
                      placeholder="Nhập câu bạn nghe được..."
                      className="my-4 min-h-28 w-full flex-1 resize-y rounded-xl border border-slate-200 p-4 text-base leading-7 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100"
                    />

                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={submit}
                        disabled={!answer.trim()}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-700 px-5 py-3 font-bold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-75 sm:px-10"
                      >
                        <Check size={19} />
                        Kiểm tra
                      </button>
                      <button
                        type="button"
                        className={btn}
                        onClick={() => {
                          setAnswer("");
                        }}
                      >
                        <RotateCcw size={17} />
                        Nhập lại
                      </button>
                    </div>
                    {grade && (
                      <div
                        className="mt-6 rounded-2xl border border-violet-100 bg-violet-50/50 p-5"
                        aria-live="polite"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="flex items-center gap-2 font-bold text-slate-900">
                            <CheckCircle2
                              className="h-5 w-5 text-violet-700"
                              aria-hidden="true"
                            />{" "}
                            Kết quả của bạn
                          </h4>
                          <strong className="text-xl text-violet-700">
                            {grade.percent}%
                          </strong>
                        </div>
                        <p className="mt-2 text-sm text-slate-600">
                          {grade.correctWords}/{grade.totalWords} từ đúng
                        </p>
                        <div className="mt-4">
                          <WordFeedback words={grade.words} />
                        </div>
                        <div className="mt-4 rounded-xl bg-white p-3 text-sm leading-7 text-slate-800">
                          <strong>Đáp án:</strong> {active.text}
                        </div>
                      </div>
                    )}

                    <div className="mt-5 flex flex-wrap justify-between gap-2 border-t border-indigo-100 pt-5">
                      <button
                        type="button"
                        className={btn}
                        disabled={!ready || !index}
                        onClick={() => moveTo(index - 1)}
                      >
                        <ArrowLeft size={17} />
                        Câu trước
                      </button>
                      <button
                        type="button"
                        className={btn}
                        disabled={!ready || index === segments.length - 1}
                        onClick={() => moveTo(index + 1)}
                      >
                        Câu tiếp
                        <ArrowRight size={17} />
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="py-6">Bài học chưa có câu luyện tập.</p>
                )}
              </>
            )}
          </section>
        </div>
        {!!segments.length && (
          <section className={card + " p-4 sm:p-5"}>
            <h3 className="mb-3 flex items-center gap-2 text-xl font-bold">
              <List className="text-violet-700" />
              Các câu trong bài
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={btn}
                aria-label="Cuộn về trước"
                onClick={() =>
                  rail.current?.scrollBy({ left: -rail.current.clientWidth })
                }
              >
                <ArrowLeft size={16} />
              </button>
              <div
                ref={rail}
                className="relative flex min-w-0 flex-1 snap-x gap-3 overflow-x-auto pb-1 motion-safe:scroll-smooth [scrollbar-width:thin]"
              >
                {segments.map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={i === highlight ? "step" : undefined}
                    disabled={!ready}
                    onClick={() => moveTo(i)}
                    className="min-w-28 shrink-0 snap-start rounded-xl border border-indigo-100 p-3 text-center hover:bg-indigo-50 aria-[current=step]:border-violet-600 aria-[current=step]:bg-violet-100 aria-[current=step]:text-violet-700 md:basis-[calc((100%-24px)/3)] lg:basis-[calc((100%-60px)/6)]"
                  >
                    <strong className="block">Câu {i + 1}</strong>
                    <span className="text-xs tabular-nums">
                      {formatMs(item.startMs)} – {formatMs(item.endMs)}
                    </span>
                    {results[item.id] !== undefined && (
                      <span className="block text-sm font-bold">
                        {results[item.id]}%
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={btn}
                aria-label="Cuộn về sau"
                onClick={() =>
                  rail.current?.scrollBy({ left: rail.current.clientWidth })
                }
              >
                <ArrowRight size={16} />
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// Tích hợp Transcript ngay trong file để chỉ cần thay một component.
function ListeningTranscript({
  segments,
  activeIndex,
  autoScroll,
  onAutoScrollChange,
  onSelect,
  ready,
}: {
  segments: DictationSegment[];
  activeIndex: number;
  autoScroll: boolean;
  onAutoScrollChange: (on: boolean) => void;
  onSelect: (i: number) => void;
  ready: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Chỉ cuộn vùng lời thoại, không kéo toàn trang.
    const el = box.current;
    if (!autoScroll || activeIndex < 0 || !el) return;
    const item = el.children[activeIndex] as HTMLElement | undefined;
    if (item)
      el.scrollTo({
        top: Math.max(
          0,
          item.offsetTop + (item.offsetHeight - el.clientHeight) / 2,
        ),
      });
  }, [activeIndex, autoScroll]);
  return (
    <>
      <div className="flex items-center justify-between border-b border-slate-100 py-3 text-sm">
        <span>{segments.length} câu</span>
        <button
          type="button"
          role="switch"
          aria-checked={autoScroll}
          onClick={() => onAutoScrollChange(!autoScroll)}
          className="flex items-center gap-2"
        >
          Tự động cuộn
          <span
            className={
              "flex h-6 w-11 items-center rounded-full px-1 " +
              (autoScroll ? "justify-end bg-violet-700" : "bg-slate-300")
            }
          >
            <span className="size-4 rounded-full bg-white" />
          </span>
        </button>
      </div>
      <div
        ref={box}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 motion-safe:scroll-smooth [scrollbar-width:thin]"
      >
        {!segments.length && <p className="py-6">Chưa có lời thoại.</p>}
        {segments.map((s, i) => (
          <button
            type="button"
            key={s.id}
            disabled={!ready}
            aria-current={activeIndex === i ? "step" : undefined}
            onClick={() => onSelect(i)}
            className="my-1 flex w-full items-start gap-3 rounded-xl px-2 py-3 text-left hover:bg-slate-50 aria-[current=step]:bg-violet-100 aria-[current=step]:font-bold aria-[current=step]:text-violet-700"
          >
            <span className="rounded-lg bg-indigo-100 px-2 py-1 text-xs tabular-nums">
              {formatMs(s.startMs)}
            </span>
            <span className="min-w-0 flex-1 break-words">{s.text}</span>
            {i === activeIndex && <AudioLines size={18} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </>
  );
}
