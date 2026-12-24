"use client";

import { SaveButton, useProgress } from "@/components/profile/library";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  LoaderCircle,
  Mic,
  RotateCcw,
  Search,
  Square,
} from "lucide-react";
import { createPortal } from "react-dom";

import PronunciationCard from "@/components/skills/pronunciation-card";
import type { PronunciationDetail } from "@/lib/skills/pronunciation-detail";
import { useDetailSelection, useResumePosition } from "./use-detail-selection";
type Language = "en" | "fr";
type Level = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

type SpeakingTopicSummary = {
  id: string;
  title: string;
  description: string;
  language: Language;
  level: Level;
  publishedAt: string | null;
  sectionCount: number;
  sentenceCount: number;
};

type SpeakingSentence = {
  id: string;
  text: string;
  ipa?: string;
  tip?: string;
  audioAvailable: boolean;
};

type SpeakingSection = {
  id: string;
  title: string;
  sentences: SpeakingSentence[];
};

type SpeakingTopic = Omit<SpeakingTopicSummary, "sectionCount" | "sentenceCount"> & {
  sections: SpeakingSection[];
};

type SpeakingAttemptResponse = {
  sentenceId: string;
  status: "empty-audio" | "scored" | "unavailable";
  savedAt?: string;
  pronunciation:
  | { status: "scored"; score: number; detail?: PronunciationDetail }
  | { status: "unavailable" }
  | null;
};

type RecordedAudio = {
  blob: Blob;
  url: string;
  topicId: string;
  sentenceId: string;
};

const languages: Record<Language, string> = { en: "English", fr: "Français" };
const levels: Level[] = ["A1", "A2", "B1", "B2", "C1", "C2"];
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const SAFE_AUDIO_BYTES = MAX_AUDIO_BYTES - 128 * 1024;
const RECORDING_DURATION_MS = 29_500;
const recordingMimeTypes = [
  "audio/webm;codecs=opus",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getApiError(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function isPronunciationDetail(value: unknown): value is PronunciationDetail {
  if (
    !isRecord(value)
    || (value.language !== "en" && value.language !== "fr")
    || typeof value.transcript !== "string"
    || !Array.isArray(value.heardPhones)
    || !value.heardPhones.every((phone) => typeof phone === "string")
    || !Array.isArray(value.pitch)
    || !value.pitch.every((sample) => typeof sample === "number")
    || !Array.isArray(value.energy)
    || !value.energy.every((sample) => typeof sample === "number")
    || !Array.isArray(value.words)
  ) {
    return false;
  }

  return value.words.every(
    (word) =>
      isRecord(word)
      && typeof word.word === "string"
      && typeof word.flagged === "boolean"
      && Array.isArray(word.expected)
      && word.expected.every((phone) => typeof phone === "string")
      && (typeof word.actual === "string" || word.actual === null)
      && (typeof word.confidence === "number" || word.confidence === null)
      && Array.isArray(word.pairs)
      && word.pairs.every(
        (pair) =>
          isRecord(pair)
          && typeof pair.expected === "string"
          && typeof pair.heard === "string",
      ),
  );
}

function isSpeakingAttemptResponse(
  value: unknown,
  sentenceId: string,
): value is SpeakingAttemptResponse {
  if (
    !isRecord(value)
    || value.sentenceId !== sentenceId
    || (value.status !== "empty-audio" && value.status !== "scored" && value.status !== "unavailable")
  ) {
    return false;
  }
  if (value.savedAt !== undefined && typeof value.savedAt !== "string") {
    return false;
  }
  if (value.status === "empty-audio") return value.pronunciation === null;
  if (!isRecord(value.pronunciation)) return false;
  if (value.status === "unavailable") {
    return value.pronunciation.status === "unavailable";
  }
  return value.pronunciation.status === "scored"
    && typeof value.pronunciation.score === "number"
    && Number.isFinite(value.pronunciation.score)
    && (
      value.pronunciation.detail === undefined
      || isPronunciationDetail(value.pronunciation.detail)
    );
}

function getMicrophoneError(error: unknown) {
  const name = isRecord(error) && typeof error.name === "string" ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Bạn chưa cấp quyền micro. Hãy cho phép truy cập micro rồi thử lại.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Không tìm thấy micro trên thiết bị này.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Micro đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.";
  }
  if (name === "NotSupportedError") {
    return "Trình duyệt không hỗ trợ định dạng audio để chấm. Hãy thử trình duyệt khác.";
  }
  return "Không mở được micro. Hãy kiểm tra quyền truy cập và thử lại.";
}

function getAttemptError(status: number, body: unknown) {
  if (status === 401) return "Bạn cần đăng nhập để chấm bài.";
  if (status === 413) return "Bản thu vượt quá giới hạn 4 MB hoặc 30 giây. Hãy thu lại câu ngắn hơn.";
  if (status >= 500) return getApiError(body, "Máy chủ chưa thể xử lý audio. Hãy thử gửi lại.");
  return getApiError(body, "Không chấm được bản thu. Hãy thử gửi lại.");
}

function isTopicSummary(value: unknown): value is SpeakingTopicSummary {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.title === "string"
    && typeof value.description === "string"
    && (value.language === "en" || value.language === "fr")
    && typeof value.level === "string"
    && levels.includes(value.level as Level)
    && (value.publishedAt === null || typeof value.publishedAt === "string")
    && typeof value.sectionCount === "number"
    && typeof value.sentenceCount === "number";
}

function isSpeakingTopic(value: unknown): value is SpeakingTopic {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.title === "string"
    && typeof value.description === "string"
    && (value.language === "en" || value.language === "fr")
    && typeof value.level === "string"
    && levels.includes(value.level as Level)
    && (value.publishedAt === null || typeof value.publishedAt === "string")
    && Array.isArray(value.sections)
    && value.sections.every((section) =>
      isRecord(section)
      && typeof section.id === "string"
      && typeof section.title === "string"
      && Array.isArray(section.sentences)
      && section.sentences.every((sentence) =>
        isRecord(sentence)
        && typeof sentence.id === "string"
        && typeof sentence.text === "string"
        && typeof sentence.audioAvailable === "boolean"
        && (sentence.ipa === undefined || typeof sentence.ipa === "string")
        && (sentence.tip === undefined || typeof sentence.tip === "string"),
      ),
    );
}

export default function SpeakingPractice() {
  const { selectedId, openDetail, closeDetail } = useDetailSelection("topicId");
  const [language, setLanguage] = useState<Language | "all">("all");
  const [topics, setTopics] = useState<SpeakingTopicSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadList, setReloadList] = useState(0);
  const [selectedTopic, setSelectedTopic] = useState<SpeakingTopic | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [reloadDetail, setReloadDetail] = useState(0);
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();

    return topics.filter(
      (topic) =>
        (language === "all" || topic.language === language)
        && (!normalized || topic.title.toLocaleLowerCase().includes(normalized)),
    );
  }, [topics, language, query]);



  useEffect(() => {
    const controller = new AbortController();

    async function loadTopics() {
      try {
        const response = await fetch("/api/skills/speaking", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data: unknown = await response.json();
        if (!response.ok) throw new Error(getApiError(data, "Không tải được danh sách Speaking."));
        if (!isRecord(data) || !Array.isArray(data.topics) || !data.topics.every(isTopicSummary)) {
          throw new Error("Dữ liệu danh sách Speaking không hợp lệ.");
        }
        if (!controller.signal.aborted) setTopics(data.topics);
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : "Không tải được danh sách Speaking.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadTopics();
    return () => controller.abort();
  }, [reloadList]);

  useEffect(() => {
    if (!selectedId) return;
    const topicId = selectedId;
    const controller = new AbortController();

    async function loadTopic() {
      try {
        const response = await fetch(`/api/skills/speaking/${encodeURIComponent(topicId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data: unknown = await response.json();
        if (!response.ok) throw new Error(getApiError(data, "Không tìm thấy chủ đề Speaking."));
        if (!isRecord(data) || !isSpeakingTopic(data.topic)) {
          throw new Error("Dữ liệu chủ đề Speaking không hợp lệ.");
        }
        if (!controller.signal.aborted) setSelectedTopic(data.topic);
      } catch (error) {
        if (!controller.signal.aborted) {
          setDetailError(error instanceof Error ? error.message : "Không tải được chủ đề Speaking.");
        }
      } finally {
        if (!controller.signal.aborted) setDetailLoading(false);
      }
    }

    void loadTopic();
    return () => controller.abort();
  }, [selectedId, reloadDetail]);

  function returnToTopics() {
    closeDetail();
    setSelectedTopic(null);
    setDetailError("");
  }

  function selectTopic(id: string) {
    openDetail(id);
    setSelectedTopic(null);
    setDetailError("");
    setDetailLoading(true);
  }

  function retryTopicList() {
    setLoadError("");
    setLoading(true);
    setReloadList((value) => value + 1);
  }

  function retryTopicDetail() {
    setDetailError("");
    setDetailLoading(true);
    setReloadDetail((value) => value + 1);
  }

  if (selectedId) {
    if (selectedTopic?.id === selectedId) {
      return <SpeakingRoom key={selectedTopic.id} topic={selectedTopic} onBack={returnToTopics} />;
    }

    return (
      <section className="space-y-5 rounded-3xl border border-violet-100 bg-violet-50/60 p-5 sm:p-7">
        <button type="button" onClick={returnToTopics} className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-800 hover:underline">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Tất cả chủ đề
        </button>
        {detailLoading ? (
          <p role="status" className="flex items-center gap-2 text-sm text-slate-600">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Đang tải chủ đề…
          </p>
        ) : (
          <div role="alert" className="rounded-2xl bg-white p-5">
            <p className="text-sm text-rose-700">{detailError || "Không tìm thấy chủ đề Speaking."}</p>
            <button type="button" onClick={retryTopicDetail} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-violet-800 hover:underline">
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Thử lại
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section aria-labelledby="speaking-title" className="space-y-5">
      {/* <header>
        <h2 id="speaking-title" className="text-2xl font-bold text-slate-950">Chủ đề luyện nói</h2>
        <p className="mt-1 text-sm text-slate-600">Chọn chủ đề để luyện nghe và nói theo từng câu.</p>
      </header> */}

      <div className="flex flex-col gap-4 sm:flex-row-reverse sm:items-center sm:justify-between">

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

        {/* Ô tìm kiếm - Bên phải */}
        <label className="relative block w-full sm:max-w-md">
          <span className="sr-only">Tìm chủ đề luyện nói</span>

          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />

          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm kiếm tên chủ đề..."
            className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
          />
        </label>
      </div>

      {loading ? (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-white p-5 text-sm text-slate-600">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Đang tải chủ đề Speaking…
        </p>
      ) : loadError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          <p>{loadError}</p>
          <button type="button" onClick={retryTopicList} className="mt-3 inline-flex items-center gap-2 font-semibold hover:underline">
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Thử tải lại
          </button>
        </div>
      ) : visible.length > 0 ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((topic) => (
            <li key={topic.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5">
              <p className="mb-3 text-sm font-semibold text-violet-700">{languages[topic.language]} · {topic.level}</p>
              <h3 className="break-words text-lg font-bold text-slate-950">{topic.title}</h3>
              <p className="mt-2 flex-1 text-sm text-slate-600">{topic.description}</p>
              <p className="mt-4 text-xs text-slate-500">{topic.sectionCount} phần {topic.sentenceCount} câu</p>
              <button type="button" onClick={() => selectTopic(topic.id)}
                className="mt-5 self-start rounded-xl bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-800 hover:bg-violet-100">
                Bắt đầu luyện <span className="sr-only">chủ đề {topic.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-600">
          {topics.length === 0
            ? "Hiện chưa có chủ đề Speaking được xuất bản."
            : "Không có chủ đề phù hợp với ngôn ngữ đã chọn."}
        </p>
      )}
    </section>
  );
}


function SpeakingRoom({
  topic,
  onBack,
}: {
  topic: SpeakingTopic;
  onBack: () => void;
}) {
  const sampleAudio = useRef<HTMLAudioElement>(null);
  const [microphoneSlot, setMicrophoneSlot] = useState<HTMLSpanElement | null>(null);

  const sentences = topic.sections.flatMap((section) =>
    section.sentences.map((sentence) => ({
      section,
      sentence,
    }))
  );

  const totalSentences = sentences.length;
  const resume = useResumePosition(totalSentences);
  const [sentenceIndex, setSentenceIndex] = useState(resume.index);
  useProgress("speaking", topic.id, topic.title, sentenceIndex, totalSentences);
  const resumedSentence = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (resume.index > 0) resumedSentence.current?.scrollIntoView({ block: "center" });
  }, [resume.index]);

  function stopSampleAudio() {
    if (!sampleAudio.current) return;
    sampleAudio.current.pause();
    sampleAudio.current.currentTime = 0;
  }

  function selectSentence(index: number) {
    stopSampleAudio();
    setSentenceIndex(index);
  }



  return (
    <section className="overflow-hidden rounded-3xl border border-violet-100 bg-white shadow-sm">
      {/* Header */}
      <header className="border-b border-slate-100 px-5 py-5 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-700 hover:text-violet-900"
          >
            <ChevronLeft className="h-4 w-4" />
            Tất cả chủ đề
          </button>
          <SaveButton item={{ kind: "speaking", id: topic.id, title: topic.title }} />
        </div>

        <div className="mt-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-950">
              {topic.title}
            </h2>

            {topic.description && (
              <p className="mt-2 max-w-2xl text-[18px] leading-6 text-slate-600">
                {topic.description}
              </p>
            )}
          </div>

          <span className="rounded-full bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700">
            {languages[topic.language]} - {topic.level}
          </span>
        </div>
      </header>

      {/* Practice */}
      <div className="space-y-7 p-4 sm:p-7">


        {totalSentences === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
            Chủ đề này chưa có câu luyện nói.
          </div>
        ) : (
          <div className="space-y-7">
            {topic.sections.map((section, sectionIndex) => {
              const sectionStart = topic.sections
                .slice(0, sectionIndex)
                .reduce(
                  (total, previous) => total + previous.sentences.length,
                  0
                );

              return (
                <section key={section.id} className="space-y-3">
                  <h4 className="flex items-center gap-3 text-2xl font-bold text-slate-800">
                    <span className="h-5 w-1 rounded-full bg-violet-500" />
                    {section.title}
                  </h4>

                  <div className="space-y-3 ">
                    {section.sentences.map((sentence, sentencePosition) => {
                      const index = sectionStart + sentencePosition;
                      const isActive = index === sentenceIndex;
                      const panelId =
                        `speaking-${topic.id}-${sentence.id}`;

                      return (
                        <div
                          key={sentence.id}
                          ref={index === resume.index ? resumedSentence : undefined}
                          className="
    grid min-w-0 grid-cols-1 gap-3
    lg:has-[[data-recorded=true]]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]
    lg:has-[[data-recorded=true]]:items-start
    lg:has-[[data-recorded=true]]:[&>.sentence-panel]:col-start-1
    lg:has-[[data-recorded=true]]:[&>.sentence-panel]:row-start-1
  "
                        >
                          {/* Khung câu: chiếm toàn hàng ban đầu, sang phải khi có bản thu. */}
                          <div
                            className={`sentence-panel min-w-0 overflow-hidden rounded-2xl border transition-colors ${isActive
                              ? "border-slate-300 bg-violet-50/40"
                              : "border-slate-200 bg-white hover:border-violet-200"
                              }`}
                          >
                            <button
                              type="button"
                              aria-expanded={isActive}
                              aria-controls={isActive ? panelId : undefined}
                              onClick={() => selectSentence(index)}
                              className="flex w-full cursor-pointer items-center gap-4 px-4 py-4 text-left focus-visible:outline-2 focus-visible:outline-violet-600 sm:px-5"
                            >
                              <span
                                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${isActive
                                  ? "bg-violet-600 text-white"
                                  : "bg-slate-100 text-slate-600"
                                  }`}
                              >
                                {String(index + 1).padStart(2, "0")}
                              </span>

                              <span
                                lang={topic.language}
                                className={`min-w-0 flex-1 break-words text-sm font-semibold leading-6 sm:text-base ${isActive ? "text-violet-950" : "text-slate-800"
                                  }`}
                              >
                                {sentence.text}
                              </span>

                              <span
                                className={`shrink-0 text-xs font-semibold ${isActive ? "text-violet-700" : "text-slate-400"
                                  }`}
                              >
                                {isActive ? "Đang chọn" : "Xem câu"}
                              </span>
                            </button>

                            {isActive && (
                              <div
                                id={panelId}
                                className="space-y-4 border-t border-violet-100 bg-white px-4 py-5 sm:px-5"
                              >
                                {sentence.ipa && (
                                  <div>
                                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                      Phiên âm IPA
                                    </p>
                                    <p className="mt-1 text-sm text-slate-700">
                                      {sentence.ipa}
                                    </p>
                                  </div>
                                )}

                                {sentence.tip && (
                                  <div className="rounded-xl bg-violet-50 p-4">
                                    <p className="text-xs font-semibold text-violet-700">
                                      Gợi ý phát âm
                                    </p>
                                    <p className="mt-1 text-sm leading-6 text-slate-700">
                                      {sentence.tip}
                                    </p>
                                  </div>
                                )}

                                {sentence.audioAvailable ? (
                                  <audio
                                    key={sentence.id}
                                    ref={sampleAudio}
                                    controls
                                    preload="none"
                                    src={`/api/skills/speaking/${encodeURIComponent(topic.id)}/audio?sentenceId=${encodeURIComponent(sentence.id)}`}
                                    aria-label={`Audio mẫu câu ${index + 1}`}
                                    className="w-full"
                                  />
                                ) : (
                                  <p className="text-sm text-slate-500">
                                    Chưa có audio mẫu cho câu này.
                                  </p>
                                )}

                                <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                                  <button
                                    type="button"
                                    disabled={index === 0}
                                    onClick={() => selectSentence(index - 1)}
                                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Câu trước
                                  </button>

                                  {/* Recorder đặt nút bắt đầu/dừng thu vào đây qua createPortal. */}
                                  <span
                                    ref={setMicrophoneSlot}
                                    className="inline-flex min-w-14 justify-center"
                                  />

                                  <button
                                    type="button"
                                    disabled={index === totalSentences - 1}
                                    onClick={() => selectSentence(index + 1)}
                                    className="rounded-xl bg-violet-700 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Câu tiếp
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Recorder thuộc về đúng câu đang chọn. */}
                          {isActive && (
                            <Recorder
                              topicId={topic.id}
                              sentenceId={sentence.id}
                              microphoneSlot={microphoneSlot}
                              onStartRecording={stopSampleAudio}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

      </div>
    </section>
  );
}


function Recorder({
  topicId,
  sentenceId,
  microphoneSlot,
  onStartRecording,
}: {
  topicId: string;
  sentenceId: string;
  microphoneSlot: HTMLSpanElement | null;
  onStartRecording: () => void;
}) {
  const [state, setState] = useState<"idle" | "requesting" | "recording" | "stopping">("idle");
  const [recording, setRecording] = useState<RecordedAudio | null>(null);
  const [error, setError] = useState("");
  const [scoreError, setScoreError] = useState("");
  const [scoreResult, setScoreResult] = useState<SpeakingAttemptResponse | null>(null);
  const [isScoring, setIsScoring] = useState(false);
  const [isLoadingSavedScore, setIsLoadingSavedScore] = useState(true);
  const [recordingNotice, setRecordingNotice] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recordingRef = useRef<RecordedAudio | null>(null);
  const mounted = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const recordingGeneration = useRef(0);
  const scoreRequestGeneration = useRef(0);
  const scoreController = useRef<AbortController | null>(null);
  const savedAttemptController = useRef<AbortController | null>(null);
  const savedAttemptGeneration = useRef(0);
  const scoringRef = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Khi đổi câu/chủ đề, dừng track, hủy request và thu hồi bản thu cũ.
      recordingGeneration.current += 1;
      scoreRequestGeneration.current += 1;
      savedAttemptGeneration.current += 1;
      window.clearTimeout(timer.current);
      scoreController.current?.abort();
      scoreController.current = null;
      savedAttemptController.current?.abort();
      savedAttemptController.current = null;
      if (recorder.current) {
        recorder.current.ondataavailable = null;
        recorder.current.onerror = null;
        recorder.current.onstop = null;
        if (recorder.current.state !== "inactive") recorder.current.stop();
        recorder.current = null;
      }
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
      if (recordingRef.current) URL.revokeObjectURL(recordingRef.current.url);
      recordingRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const generation = ++savedAttemptGeneration.current;
    savedAttemptController.current = controller;

    async function loadSavedAttempt() {
      try {
        const response = await fetch(
          `/api/skills/speaking/${encodeURIComponent(topicId)}/attempts?sentenceId=${encodeURIComponent(sentenceId)}`,
          { cache: "no-store", signal: controller.signal },
        );
        const data: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(getApiError(data, "Không tải được kết quả đã lưu."));
        }
        if (!isRecord(data) || !Object.hasOwn(data, "attempt")) {
          throw new Error("Máy chủ trả kết quả đã lưu không hợp lệ.");
        }
        const savedAttempt = data.attempt;
        if (
          savedAttempt !== null
          && !isSpeakingAttemptResponse(savedAttempt, sentenceId)
        ) {
          throw new Error("Máy chủ trả kết quả đã lưu không hợp lệ.");
        }

        if (mounted.current && generation === savedAttemptGeneration.current) {
          setScoreResult(savedAttempt);
        }
      } catch (cause) {
        if (
          controller.signal.aborted
          || (isRecord(cause) && cause.name === "AbortError")
        ) {
          return;
        }
        if (mounted.current && generation === savedAttemptGeneration.current) {
          setScoreError(
            cause instanceof Error
              ? cause.message
              : "Không tải được kết quả đã lưu.",
          );
        }
      } finally {
        if (generation === savedAttemptGeneration.current && mounted.current) {
          setIsLoadingSavedScore(false);
          savedAttemptController.current = null;
        }
      }
    }

    void loadSavedAttempt();
    return () => controller.abort();
  }, [topicId, sentenceId]);

  function clearRecording() {
    if (recordingRef.current) URL.revokeObjectURL(recordingRef.current.url);
    recordingRef.current = null;
    setRecording(null);
  }

  async function startRecording() {
    if (scoringRef.current) return;

    savedAttemptGeneration.current += 1;
    savedAttemptController.current?.abort();
    savedAttemptController.current = null;
    setIsLoadingSavedScore(false);

    // Chốt ID trước khi chờ quyền micro, tránh gắn bản thu vào câu kế tiếp.
    const target = { topicId, sentenceId };
    const generation = ++recordingGeneration.current;
    setError("");
    setScoreError("");
    setScoreResult(null);
    setRecordingNotice("");
    clearRecording();
    onStartRecording();

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("Thiết bị hoặc trình duyệt này chưa hỗ trợ thu âm. Hãy mở trang qua HTTPS hoặc localhost.");
      return;
    }

    setState("requesting");
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current || generation !== recordingGeneration.current) {
        input.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = input;
      const mimeType = recordingMimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) {
        input.getTracks().forEach((track) => track.stop());
        stream.current = null;
        setState("idle");
        setError("Trình duyệt không hỗ trợ định dạng audio để chấm. Hãy thử trình duyệt khác.");
        return;
      }

      const current = new MediaRecorder(input, { mimeType });
      const chunks: Blob[] = [];
      let totalBytes = 0;
      let failed = false;
      let sizeLimitReached = false;
      recorder.current = current;
      current.ondataavailable = ({ data }) => {
        if (!data.size) return;
        chunks.push(data);
        totalBytes += data.size;
        if (totalBytes >= SAFE_AUDIO_BYTES && current.state === "recording") {
          sizeLimitReached = true;
          setRecordingNotice("Đã tự dừng bản thu gần giới hạn 4 MB.");
          setState("stopping");
          current.stop();
        }
      };
      current.onerror = () => {
        failed = true;
        if (mounted.current && generation === recordingGeneration.current) {
          setError("Thu âm gặp lỗi. Hãy thử lại.");
          setState("stopping");
        }
        window.clearTimeout(timer.current);
        if (current.state !== "inactive") current.stop();
      };
      current.onstop = () => {
        window.clearTimeout(timer.current);
        input.getTracks().forEach((track) => track.stop());
        if (stream.current === input) stream.current = null;
        if (recorder.current === current) recorder.current = null;
        if (!mounted.current || generation !== recordingGeneration.current) return;
        setState("idle");
        if (failed) return;
        const blob = new Blob(chunks, { type: current.mimeType || mimeType });
        if (blob.size === 0) {
          setError("Bản thu trống. Hãy thử nói lại.");
          return;
        }
        if (blob.size > MAX_AUDIO_BYTES) {
          setError("Bản thu vượt quá 4 MB. Hãy thu lại câu ngắn hơn.");
          return;
        }
        const nextRecording: RecordedAudio = {
          blob,
          url: URL.createObjectURL(blob),
          ...target,
        };
        recordingRef.current = nextRecording;
        setRecording(nextRecording);
        if (sizeLimitReached) {
          setRecordingNotice("Bản thu đã được dừng gần giới hạn dung lượng.");
        }
      };
      current.start(1000);
      setState("recording");
      timer.current = window.setTimeout(() => {
        if (current.state === "recording") {
          setRecordingNotice("Đã tự dừng khi gần đến giới hạn 30 giây.");
          setState("stopping");
          current.stop();
        }
      }, RECORDING_DURATION_MS);
    } catch (cause) {
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
      if (!mounted.current || generation !== recordingGeneration.current) return;
      const activeRecorder = recorder.current;
      if (activeRecorder) {
        activeRecorder.ondataavailable = null;
        activeRecorder.onerror = null;
        activeRecorder.onstop = null;
        if (activeRecorder.state !== "inactive") activeRecorder.stop();
        recorder.current = null;
      }
      setError(getMicrophoneError(cause));
      setState("idle");
    }
  }

  function stopRecording() {
    const activeRecorder = recorder.current;
    if (activeRecorder?.state !== "recording") return;
    setState("stopping");
    activeRecorder.stop();
  }

  async function scoreRecording() {
    const currentRecording = recordingRef.current;
    if (!currentRecording || scoringRef.current || currentRecording.blob.size > MAX_AUDIO_BYTES) return;

    scoringRef.current = true;
    const generation = ++scoreRequestGeneration.current;
    const controller = new AbortController();
    scoreController.current = controller;
    setIsScoring(true);
    setScoreError("");
    setScoreResult(null);

    try {
      const form = new FormData();
      form.append("sentenceId", currentRecording.sentenceId);
      form.append(
        "audio",
        currentRecording.blob,
        `speaking.${currentRecording.blob.type.split("/")[1]?.split(";")[0] || "audio"}`,
      );
      const response = await fetch(
        `/api/skills/speaking/${encodeURIComponent(currentRecording.topicId)}/attempts`,
        { method: "POST", body: form, signal: controller.signal },
      );
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(getAttemptError(response.status, data));
      if (!isSpeakingAttemptResponse(data, currentRecording.sentenceId)) {
        throw new Error("Máy chủ trả kết quả chấm không hợp lệ. Hãy thử gửi lại.");
      }
      if (
        mounted.current
        && generation === scoreRequestGeneration.current
        && currentRecording.topicId === topicId
        && currentRecording.sentenceId === sentenceId
      ) {
        setScoreResult(data);
      }
    } catch (cause) {
      if (
        controller.signal.aborted
        || (isRecord(cause) && cause.name === "AbortError")
      ) {
        return;
      }
      if (mounted.current && generation === scoreRequestGeneration.current) {
        setScoreError(
          cause instanceof TypeError
            ? "Không kết nối được máy chủ chấm bài. Bản thu vẫn được giữ để gửi lại."
            : cause instanceof Error
              ? cause.message
              : "Không chấm được bản thu. Bản thu vẫn được giữ để gửi lại.",
        );
      }
    } finally {
      if (generation === scoreRequestGeneration.current) {
        scoringRef.current = false;
        scoreController.current = null;
        if (mounted.current) setIsScoring(false);
      }
    }
  }
  const microphoneLabel =
    state === "recording"
      ? "Dừng thu âm"
      : recording
        ? "Thu lại"
        : "Bắt đầu thu âm";

  const microphoneButton = (
    <button
      type="button"
      disabled={state === "requesting" || state === "stopping" || isScoring}
      onClick={state === "recording" ? stopRecording : startRecording}
      aria-label={microphoneLabel}
      title={microphoneLabel}
      className={`grid h-12 w-12 place-items-center rounded-full text-white transition
      focus-visible:outline-2 focus-visible:outline-offset-4
      focus-visible:outline-violet-600 disabled:opacity-60
      ${state === "recording"
          ? "bg-rose-600 hover:bg-rose-700"
          : "bg-violet-700 hover:bg-violet-800"
        }`}
    >
      {state === "recording" ? (
        <Square className="h-5 w-5 fill-current" aria-hidden="true" />
      ) : (
        <Mic className="h-5 w-5" aria-hidden="true" />
      )}
    </button>
  );
  return (
    <>
      {/* Khi chưa có bản thu, micro nằm giữa "Câu trước" và "Câu tiếp". */}
      {!recording &&
        microphoneSlot &&
        createPortal(microphoneButton, microphoneSlot)}

      {/* Khung điều khiển. Khi có bản thu, khung này nằm ở cột phải. */}
      {(state !== "idle" ||
        recording ||
        error ||
        scoreError ||
        scoreResult ||
        isLoadingSavedScore ||
        recordingNotice) && (
          <div
            data-recorded={recording ? "true" : undefined}
            className={`min-w-0 space-y-3 rounded-2xl px-4 font-bold text-center sm:px-5 ${recording
              ? "border-violet-200 lg:col-start-2 lg:row-start-1"
              : "border-slate-200"
              }`}
          >
            {recording && (
              <div className="flex justify-center">
                {microphoneButton}
              </div>
            )}

            {state === "requesting" && (
              <p role="status" className="text-sm">
                Đang mở micro…
              </p>
            )}

            {state === "recording" && (
              <p role="status" className="text-sm">
                Đang thu âm. Bấm nút micro để dừng.
              </p>
            )}

            {state === "stopping" && (
              <p role="status" className="text-sm">
                Đang hoàn tất bản thu…
              </p>
            )}

            {isLoadingSavedScore && (
              <p role="status" className="text-sm text-slate-600">
                Đang tải kết quả đã lưu…
              </p>
            )}

            {recordingNotice && (
              <p role="status" className="text-sm text-slate-600">
                {recordingNotice}
              </p>
            )}

            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}

            {recording && state === "idle" && (
              <div className="mx-auto max-w-sm space-y-3">
                <audio
                  controls
                  src={recording.url}
                  aria-label="Nghe lại bản thu"
                  className="w-full"
                />

                <button
                  type="button"
                  disabled={isScoring || scoreResult !== null}
                  onClick={() => void scoreRecording()}
                  className="rounded-xl bg-violet-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isScoring ? "Đang chấm…" : scoreResult ? "Đã chấm" : "Chấm điểm"}
                </button>
              </div>
            )}

            {scoreError && (
              <p role="alert" className="text-sm text-rose-700">
                {scoreError}
              </p>
            )}

            {scoreResult?.status === "empty-audio" && (
              <p
                role="status"
                className="mx-auto max-w-xl rounded-xl bg-amber-50 p-4 text-sm text-amber-900"
              >
                Không phát hiện đủ âm thanh để chấm phát âm. Bạn hãy thu lại câu này.
              </p>
            )}

            {scoreResult?.status === "unavailable" && (
              <p role="alert" className="mx-auto max-w-xl p-4 text-sm text-amber-900">
                API chấm phát âm hiện chưa trả kết quả. Bạn có thể thu lại và thử lần nữa.
              </p>
            )}

            {scoreResult?.status === "scored" && scoreResult.savedAt && (
              <p role="status" className="text-[14px] text-slate-500">
                Kết quả chấm phát âm mới nhất.
              </p>
            )}
          </div>
        )}

      {/* Hàng riêng cho kết quả, trải từ mép trái đến mép phải của grid. */}
      {scoreResult?.status === "scored" &&
        scoreResult.pronunciation?.status === "scored" &&
        scoreResult.pronunciation.detail && (
          <div className="col-span-full min-w-0">
            <PronunciationCard
              key={recording?.url ?? scoreResult.savedAt ?? `${topicId}:${sentenceId}`}
              detail={scoreResult.pronunciation.detail}
              score={scoreResult.pronunciation.score}
              recordingUrl={recording?.url}
              onRetry={() => void startRecording()}
            />
          </div>
        )}
    </>
  );
}
