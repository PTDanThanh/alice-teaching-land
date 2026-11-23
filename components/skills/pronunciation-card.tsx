"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, Volume2 } from "lucide-react";
import type { PronunciationDetail } from "@/lib/skills/pronunciation-detail";

type Props = {
  detail: PronunciationDetail;
  score: number;
  recordingUrl?: string;
  onRetry: () => void;
};

// Tên ảnh tương ứng với bộ khẩu hình có sẵn trong OpenPronounce.
const mouthImages: Record<string, string> = {
  b: "B", p: "P", m: "M", f: "F", v: "V",
  t: "T", d: "D", n: "N", l: "L", s: "S", z: "Z",
  k: "K", g: "G", "ɡ": "G", h: "H", j: "Y", w: "W",
  "θ": "TH", "ð": "DH", "ʃ": "SH", "ʒ": "ZH",
  "tʃ": "CH", "dʒ": "JH", "ŋ": "NG", "ɲ": "N",
  r: "R", "ɹ": "R", "ʁ": "R",
  "ə": "AH", "ʌ": "AH", "ɐ": "AH",
  a: "AE", "æ": "AE", "ɑ": "AA", "ɒ": "AA",
  e: "EH", "ɛ": "EH", "ø": "EH", "œ": "EH",
  i: "IY", "ɪ": "IH", y: "IY",
  u: "UW", "ʊ": "UH", o: "AO", "ɔ": "AO",
  "ɜ": "ER", "ɚ": "ER", "ɝ": "ER",
  "eɪ": "EY", "aɪ": "AY", "ɔɪ": "OY",
  "oʊ": "OW", "əʊ": "OW", "aʊ": "AW",
};

function SignalChart({
  values,
  label,
}: {
  values: number[];
  label: string;
}) {
  if (values.length === 0) return null;

  let min = values[0];
  let max = values[0];

  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }

  const points = values.map((value, index) => {
    const x = (index / Math.max(values.length - 1, 1)) * 300;
    const y = max === min ? 30 : 55 - ((value - min) / (max - min)) * 50;
    return `${x},${y}`;
  });

  return (
    <figure className="mt-4 rounded-xl bg-white p-3">
      <figcaption className="mb-2 text-sm text-slate-600">
        {label} · {min.toFixed(1)} – {max.toFixed(1)}
      </figcaption>
      <svg
        viewBox="0 0 300 60"
        className="h-20 w-full"
        role="img"
        aria-label={label}
      >
        <polyline
          points={points.join(" ")}
          fill="none"
          stroke="#c2410c"
          strokeWidth="2"
        />
      </svg>
    </figure>
  );
}

export default function PronunciationCard({
  detail,
  score,
  recordingUrl,
  onRetry,
}: Props) {
  const [selectedIndex, setSelectedIndex] = useState(() => {
    const firstError = detail.words.findIndex((word) => word.flagged);
    return Math.max(firstError, 0);
  });

  const [mouth, setMouth] = useState("rest");
  const [notice, setNotice] = useState("");
  const replayRef = useRef<HTMLAudioElement>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechRef = useRef<SpeechSynthesisUtterance | null>(null);

  const selected = detail.words[selectedIndex];
  // Ưu tiên các âm OpenPronounce đã gắn trực tiếp với từ đang chọn.
  const heardFromPairs = (selected?.pairs ?? [])
    .map((pair) => pair.heard.trim())
    .filter(Boolean)
    .join(" ");

  // Một số kết quả chỉ có chuỗi IPA ở cấp từ trong trường actual.
  const selectedHeard = heardFromPairs || selected?.actual?.trim() || "";
  const flaggedCount = detail.words.filter((word) => word.flagged).length;

  // Dừng đọc từ và hoạt ảnh khi đổi từ, thu lại hoặc rời câu hiện tại.
  function stopWord() {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const speech = speechRef.current;
    if (speech) {
      speech.onstart = null;
      speech.onend = null;
      speech.onerror = null;
      speechRef.current = null;
      window.speechSynthesis.cancel();
    }
  }

  useEffect(() => {
    return () => stopWord();
  }, []);

  function resetPlayback() {
    stopWord();
    replayRef.current?.pause();
    setMouth("rest");
    setNotice("");
  }

  function hearWord() {
    resetPlayback();
    if (!selected) return;

    if (!("speechSynthesis" in window)) {
      setNotice("Trình duyệt chưa hỗ trợ đọc mẫu từng từ.");
      return;
    }

    const speech = new SpeechSynthesisUtterance(selected.word);
    speechRef.current = speech;
    speech.lang = detail.language === "fr" ? "fr-FR" : "en-US";
    speech.rate = 0.8;

    // Khẩu hình minh họa lần lượt theo các âm mục tiêu.
    speech.onstart = () => {
      let index = 0;

      function showNextPhone() {
        const phone = selected.expected[index++]?.replace(/[ːˈˌ]/g, "");
        setMouth(mouthImages[phone ?? ""] ?? "rest");

        if (index >= selected.expected.length && timerRef.current !== null) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
      }

      timerRef.current = setInterval(showNextPhone, 150);
      showNextPhone();
    };

    speech.onend = () => {
      stopWord();
      setMouth("rest");
    };

    speech.onerror = () => {
      stopWord();
      setMouth("rest");
      setNotice("Chưa phát được giọng mẫu cho từ này.");
    };

    window.speechSynthesis.speak(speech);
  }

  async function replayRecording() {
    resetPlayback();
    const player = replayRef.current;
    if (!player) return;

    player.currentTime = 0;
    try {
      await player.play();
    } catch {
      setNotice("Chưa phát được bản thu. Bạn hãy thử lại.");
    }
  }

  const ringColor = flaggedCount > 0 ? "#ef4444" : "#15803d";

  return (
    <section
      aria-label="Kết quả phát âm"
      className="w-full min-w-0 rounded-3xl p-5 text-left text-neutral-900 sm:p-8"
    >
      {/* Vòng điểm và danh sách từ */}
      <header className="flex flex-wrap items-center gap-5 sm:gap-8">
        <div
          aria-label={`Điểm phát âm ${Math.round(score)} trên 100`}
          className="grid size-28 shrink-0 place-items-center rounded-full p-2 sm:size-32"
          style={{
            background: `conic-gradient(${ringColor} ${score}%, #efefef 0)`,
          }}
        >
          <div className="grid size-full content-center rounded-full bg-white text-center">
            <strong className="text-4xl font-bold">{Math.round(score)}</strong>
            <span className="text-sm text-neutral-500">trên 100</span>
          </div>
        </div>

        <div className="min-w-0 flex-1 basis-56">
          <h3 className="text-[16px] font-bold">
            {flaggedCount > 0
              ? `${flaggedCount} từ cần luyện lại`
              : "Chưa phát hiện từ cần sửa"}
          </h3>
          <p className="mt-1 text-[13px] text-neutral-500">
            Chọn một từ để xem chi tiết phát âm.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            {detail.words.map((word, index) => (
              <button
                key={index}
                type="button"
                lang={detail.language}
                aria-pressed={selectedIndex === index}
                aria-label={`${word.word}${word.flagged ? ", cần luyện lại" : ""}`}
                onClick={() => {
                  resetPlayback();
                  setSelectedIndex(index);
                }}
                className={`rounded-lg border px-3 py-2 font-medium
                  aria-pressed:outline aria-pressed:outline-2
                  aria-pressed:outline-offset-2 aria-pressed:outline-yellow-600
                  ${word.flagged
                    ? "border-red-200 bg-red-50 text-yellow-700"
                    : "border-neutral-200 bg-white text-neutral-800"}`}
              >
                {word.word}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Chi tiết của từ đang chọn */}
      {selected && (
        <div className="my-6 flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-4 sm:p-5">
          <div className="min-w-0 flex-1 basis-52">
            <div className="flex flex-wrap items-baseline gap-3">
              <h4 lang={detail.language} className="text-2xl font-semibold">
                {selected.word}
              </h4>
              <span className={selected.flagged ? "text-red-700" : "text-green-700"}>
                {selected.flagged ? "Cần luyện lại" : "Chưa phát hiện lỗi"}
                {selected.confidence !== null &&
                  ` (chính xác ${Math.round(selected.confidence * 100)}%)`}
              </span>
            </div>

            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-neutral-500">Âm mục tiêu</dt>
              <dd className="break-words font-mono">
                {selected.pairs.length > 0 ? (
                  <>
                    /
                    {selected.pairs.map((pair, index) => (
                      <span
                        key={index}
                        className={
                          pair.expected !== pair.heard
                            ? "font-bold text-red-700 underline decoration-red-300 underline-offset-4"
                            : ""
                        }
                      >
                        {index > 0 ? " " : ""}
                        {pair.expected || "∅"}
                      </span>
                    ))}
                    /
                  </>
                ) : selected.expected.length ? (
                  `/${selected.expected.join(" ")}/`
                ) : "—"}
              </dd>

              <dt className="text-neutral-500">Âm nhận diện</dt>
              <dd className="min-w-0 break-words">
                {selectedHeard ? (
                  <span className="font-mono">/{selectedHeard}/</span>
                ) : (
                  <span className="text-sm text-neutral-500">
                    Chưa có dữ liệu IPA riêng cho từ này.
                  </span>
                )}
              </dd>
            </dl>

            <button
              type="button"
              onClick={hearWord}
              className="mt-5 inline-flex items-center gap-2 font-medium text-yellow-700 hover:underline"
            >
              <Volume2 size={18} aria-hidden="true" />
              Nghe từ và xem khẩu hình
            </button>
          </div>

          <figure className="w-24 shrink-0 text-center sm:w-28">
            <img
              src={`/speaking-mouths/${mouth}.png`}
              alt="Khẩu hình mẫu của âm đang phát"
              width={112}
              height={112}
              className="aspect-square w-full rounded-xl border object-contain"
            />
            <figcaption className="mt-1 text-xs text-neutral-500">
              Khẩu hình mẫu
            </figcaption>
          </figure>
        </div>
      )}

      {/* Transcript và chuỗi âm của cả bản thu */}
      {/* <dl className="grid gap-3 text-sm sm:grid-cols-[9rem_1fr]">
        <dt className="text-neutral-500">Hệ thống nghe được</dt>
        <dd lang={detail.language}>{detail.transcript || "—"}</dd>
        <dt className="text-neutral-500">Chuỗi âm của bạn</dt>
        <dd className="break-words font-mono">
          {detail.heardPhones.join(" ") || "—"}
        </dd>
      </dl> */}
      {/* 
      <details className="mt-5 border-t border-neutral-200 pt-4">
        <summary className="cursor-pointer font-medium text-neutral-700">
          Chi tiết âm, cao độ và năng lượng
        </summary>
        <p className="mt-3 text-sm text-neutral-500">Chuỗi âm mục tiêu</p>
        <p className="break-words font-mono">
          {detail.words.flatMap((word) => word.expected).join(" ") || "—"}
        </p>
        <SignalChart values={detail.pitch} label="Cao độ (Hz)" />
        <SignalChart values={detail.energy} label="Năng lượng" />
        {!detail.pitch.length && !detail.energy.length && (
          <p className="mt-2 text-sm text-neutral-500">
            Chưa có dữ liệu ngữ điệu cho lượt này.
          </p>
        )}
      </details> */}

      {recordingUrl && (
        <audio ref={replayRef} src={recordingUrl} preload="none" />
      )}


      <p role="status" className="mt-2 text-sm text-neutral-600">{notice}</p>
    </section>
  );
}