"use client";
import { VocabularyBatchGenerate } from "./VocabularyBatchGenerate";
import { useEffect, useMemo, useRef, useState } from "react";
import { tokenizeReadingText } from "@/lib/reading/normalizer";
import { buildAnalysisTargets, selectBatch, ANALYSIS_LIMIT, type AnalysisTarget } from "@/lib/reading/vocabulary-analysis";
import type { ReadingAnnotation } from "@/lib/reading/annotation-utils";
import type {
  ReadingLanguage,
  VocabularySuggestion,
  VocabularyAnalysisResult,
  VocabularyDefinition,
  VocabularyCompleteness,
  VocabularyField,
  VocabularyFieldSource,
} from "@/lib/reading/vocabulary-types";
import {
  playPronunciation,
  stopPronunciation,
  getPronunciationErrorMessage,
  getPronunciationLocale,
  isPronunciationSupported,
} from "@/lib/reading/pronunciation";

type Row = {
  item?: VocabularySuggestion;
  dictionaryAvailable?: boolean;
  dictionarySourceUrl?: string;

  // [MỚI] Kết quả kiểm tra độ đầy đủ.
  completeness?: VocabularyCompleteness;

  error?: string;
  skipped?: boolean;
};

// =============================================================
// VOCABULARY FIELD LABELS
// =============================================================

const FIELD_LABELS: Record<VocabularyField, string> = {
  meaningVi: "Nghĩa tiếng Việt",
  partOfSpeechVi: "Từ loại",
  ipa: "Phiên âm IPA",
  example: "Ví dụ",
  audio: "Audio",
};

// =============================================================
// FIELD SOURCE LABELS
// =============================================================

const SOURCE_LABELS: Record<VocabularyFieldSource, string> = {
  dictionary: "WiktAPI",
  ai: "AI bổ sung",
  manual: "Nhập thủ công",
  "browser-tts": "Web Speech API",
  "piper-tts": "Piper TTS",
  "espeak-ng": "eSpeak NG",
};

const SOURCE_STYLES: Record<VocabularyFieldSource, string> = {
  dictionary: "text-emerald-700 bg-emerald-50",
  ai: "text-violet-700 bg-violet-50",
  manual: "text-blue-700 bg-blue-50",
  "browser-tts": "text-amber-700 bg-amber-50",
  "piper-tts": "text-indigo-700 bg-indigo-50",
  "espeak-ng": "text-cyan-700 bg-cyan-50",
};

// =============================================================
// URL VALIDATION
// =============================================================

function hasValidAudioUrl(value: string): boolean {
  if (!value.trim() || value.length > 2000) {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// =============================================================
// VOCABULARY COMPLETENESS
// =============================================================

function getDefinitionCompleteness(
  definition: VocabularyDefinition,
): VocabularyCompleteness {

  const availableFields: VocabularyField[] = [];
  const missingFields: VocabularyField[] = [];

  const textFields = [
    "meaningVi",
    "partOfSpeechVi",
    "ipa",
    "example",
  ] as const;

  for (const field of textFields) {
    if (definition[field]?.trim()) {
      availableFields.push(field);
    } else {
      missingFields.push(field);
    }
  }

  if (hasValidAudioUrl(definition.audioUrl)) {
    availableFields.push("audio");
  } else {
    missingFields.push("audio");
  }

  return {
    isComplete: missingFields.length === 0,
    availableFields,
    missingFields,
  };
}

// =============================================================
// APPROVAL VALIDATION
// =============================================================

function canApproveSuggestion(
  item?: VocabularySuggestion,
): boolean {

  if (!item || item.source === "approved") {
    return false;
  }

  const d = item.definition;

  return (
    !!item.lemma.trim() &&
    item.lemma.length <= 100 &&

    !!d.meaningVi.trim() &&
    d.meaningVi.length <= 1000 &&

    !!d.partOfSpeechVi.trim() &&
    d.partOfSpeechVi.length <= 100 &&

    !!d.ipa.trim() &&
    d.ipa.length <= 200 &&

    !!d.example?.trim() &&
    d.example.length <= 1000 &&

    d.accent.length <= 200 &&

    (
      d.audioUrl === "" ||
      hasValidAudioUrl(d.audioUrl)
    ) &&

    (
      d.sourceUrl === "" ||
      hasValidAudioUrl(d.sourceUrl)
    )
  );
}

function getRowStatus(row?: Row) {

  if (row?.error) {
    return "Lỗi";
  }

  if (row?.dictionaryAvailable) {
    if (
      row.completeness?.missingFields.includes("audio")
    ) {
      return "WiktAPI + Browser TTS";
    }

    return "Có trong WiktAPI";
  }

  if (row?.item?.source === "approved") {
    return "Đã duyệt";
  }

  if (row?.item) {
    return "Chờ duyệt";
  }

  if (row?.skipped) {
    return "Bỏ qua";
  }

  return "Chưa xử lý";
}
type AttachedState =
  | { key: string; status: "ready"; annotations: ReadingAnnotation[] }
  | { key: string; status: "error"; error: string };
const endpoint = "/api/admin/skills/reading/vocabulary";
class RequestError extends Error { constructor(message: string, public status: number) { super(message); } }
async function post(action: string, body: object, signal: AbortSignal) {
  const res = await fetch(`${endpoint}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = await res.json();
  if (!res.ok) throw new RequestError(data.error || "Không xử lý được từ.", res.status);
  return data;
}
type VocabularyPanelProps = {
  text: string; language: ReadingLanguage; materialId: string; chapterId: string; version?: number; dirty: boolean;
  onAttach: (positions: number[], action: "attach" | "remove" | "clear") => Promise<ReadingAnnotation[]>;
};

export function VocabularyPanel(props: VocabularyPanelProps) {
  const { materialId, chapterId, version, dirty } = props;
  const [showLegacy, setShowLegacy] = useState(false);

  return (
    <div className="space-y-4">
      <VocabularyBatchGenerate
        key={JSON.stringify([materialId, chapterId, version, dirty])}
        materialId={materialId}
        chapterId={chapterId}
        version={version}
        dirty={dirty}
      />
      <details className="rounded-xl border border-slate-200 bg-white" onToggle={(event) => {
        if (event.currentTarget.open) setShowLegacy(true);
      }}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">
          Mở công cụ từ vựng V5.2
        </summary>
        {showLegacy && <div className="border-t border-slate-200 p-4">
          <LegacyVocabularyPanel {...props} />
        </div>}
      </details>
    </div>
  );
}

function LegacyVocabularyPanel({
  text, language, materialId, chapterId, version, dirty, onAttach,
}: VocabularyPanelProps) {
  const tokens = useMemo(() => tokenizeReadingText(text), [text]);
  const targets = useMemo(() => buildAnalysisTargets(tokens), [tokens]);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // =============================================================
  // PRONUNCIATION STATE
  // =============================================================

  const [isPronouncing, setIsPronouncing] =
    useState(false); //theo dõi trạng thái phát âm

  const [pronunciationError, setPronunciationError] =
    useState(""); //hiển thị lỗi phát âm

  const [pronunciationMessage, setPronunciationMessage] =
    useState("");

  const pronunciationRequest = useRef(0);

  const ownsPronunciation = useRef(false);

  const [filter, setFilter] = useState("pending");
  const [attachedState, setAttachedState] = useState<AttachedState | null>(null);
  const attachmentKey = `${materialId}:${chapterId}:${version ?? "unsaved"}`;
  const currentAttachedState =
    !dirty && version !== undefined && attachedState?.key === attachmentKey
      ? attachedState
      : null;
  const attached =
    currentAttachedState?.status === "ready"
      ? currentAttachedState.annotations
      : [];
  const attachmentError =
    currentAttachedState?.status === "error" ? currentAttachedState.error : "";
  const loadingAttached =
    !dirty &&
    version !== undefined &&
    currentAttachedState === null;
  useEffect(() => {
    if (dirty || version === undefined) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/admin/skills/reading/${encodeURIComponent(materialId)}/annotations?chapterId=${encodeURIComponent(chapterId)}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || data.version !== version || !Array.isArray(data.annotations)) throw new Error(data.error || "Phiên bản đã thay đổi. Hãy mở lại bài.");
        if (!controller.signal.aborted) setAttachedState({ key: attachmentKey, status: "ready", annotations: data.annotations });
      } catch (e) {
        if (!controller.signal.aborted) {
          setAttachedState({
            key: attachmentKey,
            status: "error",
            error: e instanceof Error ? e.message : "Không tải được từ vựng đã gắn.",
          });
        }
      }
    })();
    return () => controller.abort();
  }, [materialId, chapterId, version, dirty, attachmentKey]);
  const attachedPositions = new Set(attached.map(a => a.wordIndex));
  async function attachPositions(positions: number[], action: "attach" | "remove" | "clear") {
    if (busy || dirty || version === undefined || loadingAttached || attachmentError) return;
    setBusy(true); setMessage("");
    try {
      setAttachedState({
        key: attachmentKey,
        status: "ready",
        annotations: await onAttach(positions, action),
      });
      setMessage("Đã lưu liên kết từ vựng vào bản nháp. Cần xuất bản phiên bản mới.");
    }
    catch (e) { setMessage(e instanceof Error ? e.message : "Không lưu được liên kết."); }
    finally { setBusy(false); }
  }
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const target = targets.find(t => t.id === selected);
  const item = target ? rows[target.id]?.item : undefined;
  useEffect(() => {
    return () => {
      pronunciationRequest.current += 1;

      if (ownsPronunciation.current) {
        ownsPronunciation.current = false;
        stopPronunciation();
      }
    };
  }, [selected, materialId, chapterId, language, text]);

  const selectedRow = target
    ? rows[target.id]
    : undefined;

  const currentCompleteness = item
    ? getDefinitionCompleteness(item.definition)
    : selectedRow?.completeness;

  const originalMissingFields =
    item?.missingFields ??
    selectedRow?.completeness?.missingFields ??
    [];
  const completed = new Set(
    targets
      .filter(t => {
        const row = rows[t.id];

        return (
          row &&
          !row.error &&
          (
            row.item ||
            row.dictionaryAvailable ||
            row.skipped
          )
        );
      })
      .map(t => t.id)
  );

  const dictionaryAvailable = targets.filter(
    t => rows[t.id]?.dictionaryAvailable
  ).length;

  const approved = targets.filter(
    t => rows[t.id]?.item?.source === "approved"
  ).length;

  const pending = targets.filter(
    t =>
      rows[t.id]?.item &&
      rows[t.id].item?.source !== "approved"
  ).length;

  const skipped = targets.filter(
    t => rows[t.id]?.skipped
  ).length;

  const remaining = targets.length - completed.size;

  function update(id: string, row: Row) { setRows(old => ({ ...old, [id]: row })); }


  function updateDefinition(
    id: string,
    suggestion: VocabularySuggestion,
    key: Exclude<
      keyof VocabularyDefinition,
      "language" | "audioProvider" | "fieldSources"
    >,
    value: string,
  ) {
    handleStopPronunciation();
    const fieldSources = {
      ...suggestion.definition.fieldSources,
    };

    const definition: VocabularyDefinition = {
      ...suggestion.definition,
      [key]: value,
      fieldSources,
    };

    if (
      key === "meaningVi" ||
      key === "partOfSpeechVi" ||
      key === "ipa" ||
      key === "example"
    ) {
      if (value.trim()) {
        fieldSources[key] = "manual";
      } else {
        delete fieldSources[key];
      }
    }

    if (key === "audioUrl") {

      if (!value.trim()) {

        definition.audioProvider = "browser-tts";
        fieldSources.audio = "browser-tts";

      } else if (hasValidAudioUrl(value)) {

        definition.audioProvider = "dictionary";
        fieldSources.audio = "manual";

      } else {

        delete definition.audioProvider;
        delete fieldSources.audio;
      }
    }

    update(id, {
      item: {
        ...suggestion,
        source:
          suggestion.source === "approved"
            ? "dictionary"
            : suggestion.source,

        definition,
      },

      completeness:
        getDefinitionCompleteness(definition),
    });
  }

  async function run(
    batch: AnalysisTarget[],
    forceAI = false
  ) {
    if (busy || active.current || !batch.length) {
      return;
    }

    const controller = new AbortController();
    active.current = controller;

    setBusy(true);
    setMessage("");

    let done = 0;

    try {
      for (const t of batch) {

        if (controller.signal.aborted) break;

        try {
          const data = await post(
            "suggest",
            {
              word: t.word,
              language,
              context: t.context,
              forceAI,
            },
            controller.signal
          );

          if (controller.signal.aborted) break;

          // API contract mới của V5.1
          const result =
            data.item as VocabularyAnalysisResult;

          // WiktAPI có đủ dữ liệu văn bản.
          if (result?.status === "dictionary_available") {

            update(t.id, {
              dictionaryAvailable: true,
              dictionarySourceUrl: result.sourceUrl,

              // [MỚI]
              completeness: result.completeness,
            });

          } else if (
            result?.status === "pending" ||
            result?.status === "approved"
          ) {

            update(t.id, {
              item: result.suggestion,

              // [MỚI]
              completeness: result.completeness,
            });

          } else if (result?.status === "error") {

            throw new Error(result.message);

          } else {

            throw new Error(
              "Kết quả phân tích không hợp lệ."
            );
          }

          done++;

          setMessage(
            `Đã xử lý ${done}/${batch.length} mục trong lượt này.`
          );

        } catch (error) {

          if (controller.signal.aborted) break;

          const msg =
            error instanceof Error
              ? error.message
              : "Lỗi xử lý.";

          // Giữ kết quả cũ nếu phân tích lại thất bại.
          setRows(old => ({
            ...old,
            [t.id]: {
              ...old[t.id],
              error: msg,
            },
          }));

          setMessage(
            `Tạm dừng tại ${t.word}: ${msg}. Có thể tiếp tục sau.`
          );

          return;
        }
      }

      if (controller.signal.aborted) {
        setMessage(
          "Đã dừng. Các kết quả đã nhận vẫn được giữ trong tab."
        );
      }

    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  async function handlePreviewPronunciation() {
    if (!target || !item || busy) {
      return;
    }

    const definition = item.definition;

    // Không phát nếu URL được nhập nhưng không hợp lệ.
    if (
      definition.audioUrl.trim() &&
      !hasValidAudioUrl(definition.audioUrl)
    ) {
      setPronunciationError(
        "Audio URL không hợp lệ. Hãy sửa hoặc xóa URL.",
      );

      return;
    }

    const requestId =
      ++pronunciationRequest.current;

    ownsPronunciation.current = true;

    setIsPronouncing(true);
    setPronunciationError("");
    setPronunciationMessage("");

    try {
      const result = await playPronunciation({
        word: target.word,
        language,
        accent: definition.accent,
        audioUrl: definition.audioUrl,
        audioProvider: definition.audioProvider,
      });

      // Bỏ qua kết quả từ request cũ.
      if (
        requestId !== pronunciationRequest.current
      ) {
        return;
      }

      if (result.provider === "browser-tts") {
        setPronunciationMessage(
          `Đã phát bằng Web Speech API${result.voiceName
            ? ` · ${result.voiceName}`
            : ""
          }${result.locale
            ? ` (${result.locale})`
            : ""
          }.`,
        );

      } else if (result.provider === "piper-tts") {

        setPronunciationMessage(
          "Đã phát bằng Piper TTS.",
        );

      } else {

        setPronunciationMessage(
          "Đã phát file audio thành công.",
        );
      }

    } catch (error) {

      if (
        requestId !== pronunciationRequest.current
      ) {
        return;
      }

      setPronunciationError(
        getPronunciationErrorMessage(error),
      );

    } finally {

      if (
        requestId === pronunciationRequest.current
      ) {
        ownsPronunciation.current = false;
        setIsPronouncing(false);
      }
    }
  }

  function handleStopPronunciation() {
    pronunciationRequest.current += 1;

    if (ownsPronunciation.current) {
      ownsPronunciation.current = false;
      stopPronunciation();
    }

    setIsPronouncing(false);
    setPronunciationError("");
    setPronunciationMessage("");
  }

  async function approve() {

    if (
      busy ||
      !target ||
      !item ||
      active.current ||
      !canApproveSuggestion(item)
    ) {
      return;
    }

    const controller = new AbortController();

    active.current = controller;

    setBusy(true);
    setMessage("");

    try {

      const hasAudio = hasValidAudioUrl(
        item.definition.audioUrl
      );

      const audioProvider = hasAudio
        ? item.definition.audioProvider === "piper-tts"
          ? "piper-tts"
          : "dictionary"
        : "browser-tts";

      const definition: VocabularyDefinition = {
        ...item.definition,

        audioProvider,

        audioUrl: hasAudio
          ? item.definition.audioUrl
          : "",

        fieldSources: {
          ...item.definition.fieldSources,

          ...(!hasAudio
            ? { audio: "browser-tts" as const }
            : {}),
        },
      };

      await post(
        "approve",
        {
          word: target.word,
          language,
          context: target.context,
          lemma: item.lemma,
          definition,
        },
        controller.signal
      );

      if (controller.signal.aborted) return;

      update(target.id, {
        item: {
          ...item,
          definition,
          source: "approved",
        },

        completeness:
          getDefinitionCompleteness(definition),
      });

      setMessage(
        "Đã lưu vào kho tri thức. Nhấn Gắn vào bản nháp để liên kết với bài đọc."
      );

    } catch (error) {

      if (!controller.signal.aborted) {
        setMessage(
          error instanceof Error
            ? error.message
            : "Lỗi lưu."
        );
      }

    } finally {

      active.current = null;
      setBusy(false);
    }
  }
  //bộ lọc danh sách từ
  const visible = targets.filter(t => {
    const row = rows[t.id];

    switch (filter) {
      case "pending":
        return (
          row?.item &&
          row.item.source !== "approved"
        );

      case "dictionary":
        return row?.dictionaryAvailable === true;

      case "approved":
        return row?.item?.source === "approved";

      case "remaining":
        return !completed.has(t.id);

      case "skipped":
        return row?.skipped === true;

      case "all":
      default:
        return true;
    }
  });
  const readyPositions = targets.filter(t => rows[t.id]?.item?.source === "approved").flatMap(t => t.positions).filter(p => !attachedPositions.has(p));
  const canAttach = !busy && !dirty && version !== undefined && !loadingAttached && !attachmentError;
  return <section className="space-y-4">
    <div className="rounded-xl border p-3 space-y-2 text-sm">
      <p className="font-semibold">Từ vựng đã gắn vào bản nháp: {attached.length} vị trí</p>
      {dirty || version === undefined ? <p>Hãy lưu bản nháp trước khi gắn từ vựng.</p> : loadingAttached ? <p>Đang tải liên kết đã lưu…</p> : attachmentError ? <p role="alert">{attachmentError}</p> : null}
      <button type="button" disabled={!canAttach || !readyPositions.length} onClick={() => void attachPositions(readyPositions.slice(0, 30), "attach")} className="rounded border px-3 py-2 disabled:opacity-40">Gắn mục đã duyệt (tối đa 30 vị trí/lượt)</button>{" "}
      <button type="button" disabled={!canAttach || !attached.length} onClick={() => { if (window.confirm("Bỏ tất cả liên kết từ vựng chương này? Kho tri thức và bài đã xuất bản không đổi.")) void attachPositions([], "clear"); }} className="rounded border px-3 py-2 disabled:opacity-40">Bỏ liên kết cả chương</button>
      {attached.length > 0 && <details><summary>Xem các nghĩa đã gắn</summary><ul className="max-h-48 overflow-auto">{attached.map(a => <li key={a.wordIndex}>{a.surfaceText} · #{a.wordIndex} — {a.definition.meaningVi}</li>)}</ul></details>}
    </div>
    <p className="text-sm text-slate-600">Phân tích tự động chương hiện tại, tối đa {ANALYSIS_LIMIT} mục/lượt, hệ thống chỉ gọi AI khi WiktAPI không tìm
      được nghĩa hoặc giáo viên yêu cầu phân tích lại.</p>

    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">

      {[
        ["Tổng mục", targets.length],
        ["Có trong WiktAPI", dictionaryAvailable],
        ["Chờ duyệt", pending],
        ["Đã duyệt", approved],
        ["Bỏ qua", skipped],
        ["Còn lại", remaining],
      ].map(([label, count]) => (

        <div
          key={label}
          className="rounded-lg border p-3"
        >
          <p className="text-slate-500">
            {label}
          </p>

          <strong className="text-lg">
            {count}
          </strong>
        </div>

      ))}

    </div>

    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || completed.size === targets.length} onClick={() => void run(selectBatch(targets, completed))} className="rounded-lg bg-violet-700 px-4 py-2 text-white disabled:opacity-40">{busy ? "Đang xử lý…" : "Phân tích tự động / tiếp tục"}</button>
      {busy && <button type="button" onClick={() => active.current?.abort()} className="rounded-lg border px-4 py-2">Dừng</button>}

      <select
        value={filter}
        onChange={e => setFilter(e.target.value)}
        className="rounded-lg border p-2"
      >
        <option value="pending">
          Chờ duyệt ({pending})
        </option>

        <option value="dictionary">
          Có trong WiktAPI ({dictionaryAvailable})
        </option>

        <option value="approved">
          Đã duyệt ({approved})
        </option>

        <option value="remaining">
          Chưa xử lý / lỗi ({remaining})
        </option>

        <option value="skipped">
          Đã bỏ qua ({skipped})
        </option>

        <option value="all">
          Tất cả ({targets.length})
        </option>
      </select>

    </div>
    <p role="status" className="text-sm">{message}</p>

    <div className="max-h-80 overflow-auto rounded-xl border divide-y">

      {visible.length === 0 && (
        <p className="p-4 text-center text-sm text-slate-500">
          {filter === "pending"
            ? "Không có từ vựng nào cần duyệt."
            : "Không có mục từ vựng phù hợp."}
        </p>
      )}

      {visible.map(t => {

        const row = rows[t.id];

        return (
          <button
            type="button"
            key={t.id}
            disabled={busy}
            onClick={() => {
              if (selected !== t.id) {
                handleStopPronunciation();
                setSelected(t.id);
              }
            }}
            aria-pressed={selected === t.id}
            className={`block w-full p-3 text-left ${selected === t.id
              ? "bg-violet-50"
              : ""
              }`}
          >

            <strong>{t.word}</strong>

            <span className="ml-2 text-xs text-slate-500">
              #{t.positions.join(", ")}
              {" · "}
              {getRowStatus(row)}
            </span>

            {row?.dictionaryAvailable ? (
              <p className="text-sm text-emerald-600">
                {row.completeness?.missingFields.includes("audio")
                  ? "Đủ dữ liệu văn bản. Phát âm bằng Browser TTS."
                  : "Đã có dữ liệu trong WiktAPI. Không cần kiểm duyệt."}
              </p>
            ) : (
              <div className="space-y-1">

                <p className="text-sm">
                  {row?.item?.definition.meaningVi ?? t.context}
                </p>

                {!!row?.item?.missingFields?.length && (
                  <p className="text-xs text-violet-600">
                    Thiếu ban đầu:{" "}
                    {row.item.missingFields
                      .map(field => FIELD_LABELS[field])
                      .join(", ")}
                  </p>
                )}

              </div>
            )}
            {row?.error && (
              <p className="text-xs text-red-600">
                {row.error}
              </p>
            )}

          </button>
        );
      })}

    </div>

    {target && <fieldset disabled={busy} className="space-y-2 rounded-xl border p-4"><p className="font-semibold">{target.word}</p><p className="text-sm">{target.context}</p>

      {selectedRow?.dictionaryAvailable && (
        <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">

          <p className="text-sm font-medium text-emerald-700">
            WiktAPI đã cung cấp đầy đủ dữ liệu văn bản.
          </p>

          {selectedRow.completeness?.missingFields.includes(
            "audio"
          ) ? (
            <p className="text-xs text-amber-700">
              Không có audio gốc. Hệ thống sẽ sử dụng
              Web Speech API làm phương thức phát âm dự phòng.
            </p>
          ) : (
            <p className="text-xs text-slate-600">
              Không cần bổ sung tri thức bằng AI.
            </p>
          )}

          <p className="text-xs text-slate-600">
            Bạn vẫn có thể yêu cầu AI phân tích lại nếu
            nghĩa chưa phù hợp với ngữ cảnh.
          </p>

          {selectedRow.dictionarySourceUrl && (
            <a
              href={selectedRow.dictionarySourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-violet-700 underline"
            >
              Xem trên Wiktionary
            </a>
          )}

        </div>
      )}
      {currentCompleteness && (
        <div className="space-y-3 rounded-lg border bg-slate-50 p-3">

          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">
              Độ đầy đủ dữ liệu
            </p>

            <strong className="text-sm">
              {currentCompleteness.availableFields.length}/5
            </strong>
          </div>

          <div className="h-2 overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-violet-600 transition-all"
              style={{
                width: `${currentCompleteness.availableFields.length * 20
                  }%`,
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">

            {Object.entries(FIELD_LABELS).map(
              ([field, label]) => {

                const available =
                  currentCompleteness.availableFields.includes(
                    field as VocabularyField
                  );

                const usesBrowserTTS =
                  field === "audio" &&
                  !available;

                return (
                  <div
                    key={field}
                    className={`rounded-md border p-2 text-xs ${available
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : usesBrowserTTS
                        ? "border-amber-200 bg-amber-50 text-amber-700"
                        : "border-red-200 bg-red-50 text-red-700"
                      }`}
                  >
                    <p className="font-medium">{label}</p>

                    <p>
                      {available
                        ? "Đầy đủ"
                        : usesBrowserTTS
                          ? "Dùng TTS dự phòng"
                          : "Còn thiếu"}
                    </p>
                  </div>
                );
              }
            )}

          </div>

          {item && originalMissingFields.length > 0 && (
            <p className="text-xs text-violet-700">
              Thiếu trước khi bổ sung:{" "}
              {originalMissingFields
                .map(field => FIELD_LABELS[field])
                .join(", ")}
            </p>
          )}

        </div>
      )}


      <div className="flex flex-wrap gap-2">

        <button
          type="button"
          onClick={() => void run([target])}
          className="rounded border p-2"
        >
          Tra cứu
        </button>

        <button
          type="button"
          onClick={() => void run([target], true)}
          className="rounded border p-2"
        >
          Yêu cầu AI phân tích lại
        </button>

        <button
          type="button"
          onClick={() => update(target.id, {
            skipped: true,
          })}
          className="rounded border p-2"
        >
          Bỏ qua
        </button>

        <button
          type="button"
          onClick={() =>
            update(target.id, {
              item: {
                lemma: target.word,
                source: "dictionary",

                definition: {
                  language,
                  meaningVi: "",
                  partOfSpeechVi: "",
                  ipa: "",
                  accent: "",
                  example: "",
                  audioUrl: "",
                  sourceUrl: "",

                  audioProvider: "browser-tts",

                  fieldSources: {
                    audio: "browser-tts",
                  },
                },
              },
            })
          }
          className="rounded border p-2"
        >
          Nhập thủ công
        </button>

      </div>

      {target.positions.some(p => attachedPositions.has(p)) && <button type="button" disabled={!canAttach} onClick={() => void attachPositions(target.positions.filter(p => attachedPositions.has(p)).slice(0, 30), "remove")} className="rounded border p-2">Bỏ liên kết các vị trí đã gắn (tối đa 30)</button>}
      {item?.source === "approved" && <button type="button" disabled={!canAttach} onClick={() => void attachPositions(target.positions.slice(0, 30), "attach")} className="rounded border p-2">Gắn / cập nhật nghĩa đã duyệt (tối đa 30 vị trí)</button>}

      {item && (
        <div className="space-y-4">

          {/* 1. Thông tin nguồn tri thức */}

          <p className="text-xs text-slate-500">
            {item.source === "approved"
              ? "Kho tri thức Alice"
              : item.aiProvider
                ? `${item.aiProvider} · ${item.aiModel ?? ""}`
                : "Nhập hoặc chỉnh sửa thủ công"}
          </p>

          {/* 2. Từ gốc */}

          <label className="block space-y-1 text-sm">

            <span className="font-medium">
              Từ gốc
            </span>

            <input
              className="block w-full rounded-lg border p-2"
              value={item.lemma}
              maxLength={100}
              onChange={e =>
                update(target.id, {
                  item: {
                    ...item,
                    lemma: e.target.value,
                    source: "dictionary",
                  },
                  completeness:
                    getDefinitionCompleteness(item.definition),
                })
              }
            />

          </label>

          {/* 3. Các trường tri thức */}

          {([
            ["meaningVi", "Nghĩa tiếng Việt", 1000],
            ["partOfSpeechVi", "Từ loại", 100],
            ["ipa", "Phiên âm IPA", 200],
            ["accent", "Giọng", 200],
            ["example", "Câu ví dụ", 1000],
            ["audioUrl", "Audio URL", 2000],
            ["sourceUrl", "URL nguồn", 2000],
          ] as const).map(([key, label, maxLength]) => {

            const field =
              key === "audioUrl"
                ? "audio"
                : key === "accent" || key === "sourceUrl"
                  ? undefined
                  : key;

            const source = field
              ? item.definition.fieldSources?.[field]
              : undefined;

            const required =
              key === "meaningVi" ||
              key === "partOfSpeechVi" ||
              key === "ipa" ||
              key === "example";

            return (
              <label
                key={key}
                className="block space-y-1 text-sm"
              >

                <div className="flex flex-wrap items-center justify-between gap-2">

                  <span className="font-medium">
                    {label}

                    {required && (
                      <span className="ml-1 text-red-500">
                        *
                      </span>
                    )}
                  </span>

                  {source && (
                    <span
                      className={`rounded-md px-2 py-1 text-xs ${SOURCE_STYLES[source]}`}
                    >
                      {SOURCE_LABELS[source]}
                    </span>
                  )}

                </div>

                {key === "example" ? (
                  <textarea
                    rows={3}
                    maxLength={maxLength}
                    className="block w-full rounded-lg border p-2"
                    value={item.definition[key] ?? ""}
                    onChange={e =>
                      updateDefinition(
                        target.id,
                        item,
                        key,
                        e.target.value
                      )
                    }
                  />
                ) : (
                  <input
                    maxLength={maxLength}
                    className="block w-full rounded-lg border p-2"
                    value={item.definition[key] ?? ""}
                    onChange={e =>
                      updateDefinition(
                        target.id,
                        item,
                        key,
                        e.target.value
                      )
                    }
                  />
                )}

              </label>
            );
          })}

          {/* 4. Phương thức phát âm */}

          <div className="space-y-2 rounded-lg border bg-slate-50 p-3">

            <p className="text-sm font-medium">
              Phương thức phát âm
            </p>

            {hasValidAudioUrl(item.definition.audioUrl) ? (

              <>
                <p className="text-xs text-emerald-700">
                  {item.definition.audioProvider === "piper-tts"
                    ? "Piper TTS Audio"
                    : "File audio"}
                </p>


                {/* 4. Phương thức phát âm — V5.2 */}

                <div className="space-y-3 rounded-lg border bg-slate-50 p-3">

                  <p className="text-sm font-semibold">
                    Phương thức phát âm
                  </p>

                  {/* PROVIDER INFORMATION */}

                  {hasValidAudioUrl(item.definition.audioUrl) ? (

                    <div className="space-y-1">

                      <p className="text-sm font-medium text-emerald-700">
                        {item.definition.audioProvider === "piper-tts"
                          ? "Piper TTS Audio"
                          : "File audio"}
                      </p>

                      <p className="text-xs text-slate-600">
                        Ưu tiên phát file audio hiện có.
                        Nếu phát thất bại, hệ thống sẽ thử
                        sử dụng Web Speech API.
                      </p>

                    </div>

                  ) : item.definition.audioUrl.trim() ? (

                    <p className="text-xs text-red-600">
                      Audio URL không hợp lệ.
                      Hãy sửa hoặc xóa URL.
                    </p>

                  ) : (

                    <div className="space-y-1">

                      <p className="text-sm font-medium text-amber-700">
                        Web Speech API
                      </p>

                      <p className="text-xs text-slate-600">
                        Không có file audio gốc.
                        Sử dụng giọng đọc cục bộ của thiết bị
                        nếu có hỗ trợ.
                      </p>

                    </div>

                  )}

                  {/* LANGUAGE & LOCALE */}

                  <div className="space-y-1 rounded-md border bg-white p-3 text-xs">

                    <div className="flex items-center justify-between gap-2">

                      <span className="text-slate-500">
                        Ngôn ngữ
                      </span>

                      <span className="font-medium">
                        {language === "fr" ? "French" : "English"}
                      </span>

                    </div>

                    <div className="flex items-center justify-between gap-2">

                      <span className="text-slate-500">
                        Giọng TTS ưu tiên
                      </span>

                      <span className="font-medium">
                        {getPronunciationLocale(
                          language,
                          item.definition.accent,
                        )}
                      </span>

                    </div>

                  </div>

                  {/* AUDIO CONTROLS */}

                  <div className="flex flex-wrap gap-2">

                    <button
                      type="button"
                      disabled={
                        busy ||
                        isPronouncing ||
                        (
                          !!item.definition.audioUrl.trim() &&
                          !hasValidAudioUrl(item.definition.audioUrl)
                        )
                      }
                      onClick={() =>
                        void handlePreviewPronunciation()
                      }
                      className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {isPronouncing
                        ? "Đang phát âm…"
                        : "Nghe thử phát âm"}
                    </button>

                    <button
                      type="button"
                      disabled={!isPronouncing}
                      onClick={handleStopPronunciation}
                      className="rounded-lg border bg-white px-4 py-2 text-sm disabled:opacity-40"
                    >
                      Dừng
                    </button>

                  </div>

                  {/* BROWSER COMPATIBILITY */}

                  {!hasValidAudioUrl(item.definition.audioUrl) &&
                    !item.definition.audioUrl.trim() &&
                    !isPronunciationSupported() && (

                      <p className="text-xs text-amber-700">
                        Trình duyệt hiện tại không hỗ trợ
                        Web Speech API.
                      </p>

                    )}

                  {/* PLAYBACK SUCCESS */}

                  {pronunciationMessage && (

                    <p
                      role="status"
                      className="rounded-md bg-emerald-50 p-2 text-xs text-emerald-700"
                    >
                      {pronunciationMessage}
                    </p>

                  )}

                  {/* PLAYBACK ERROR */}

                  {pronunciationError && (

                    <p
                      role="alert"
                      className="rounded-md bg-red-50 p-2 text-xs text-red-600"
                    >
                      {pronunciationError}
                    </p>

                  )}
 
                </div>

              </>

            ) : item.definition.audioUrl.trim() ? (

              <p className="text-xs text-red-600">
                Audio URL không hợp lệ. Hãy sửa hoặc xóa URL.
              </p>

            ) : (

              <>
                <p className="text-sm font-medium text-amber-700">
                  Web Speech API
                </p>

                <p className="text-xs text-slate-600">
                  Không có file audio gốc. Hệ thống sẽ sử dụng
                  giọng đọc của trình duyệt nếu có hỗ trợ.
                </p>
              </>

            )}

          </div>

          {/* 5. Kiểm tra dữ liệu trước khi lưu */}

          {item.source !== "approved" &&
            !canApproveSuggestion(item) && (
              <p className="text-xs text-red-600">
                Hãy nhập đầy đủ từ gốc, nghĩa tiếng Việt,
                từ loại, IPA và câu ví dụ. Audio URL phải
                hợp lệ hoặc để trống.
              </p>
            )}

          {/* 6. Xác nhận tri thức */}

          <button
            type="button"
            disabled={
              busy ||
              !canApproveSuggestion(item)
            }
            onClick={() => void approve()}
            className="w-full rounded-lg bg-violet-700 px-4 py-2 text-white disabled:opacity-40 sm:w-auto"
          >
            {item.source === "approved"
              ? "Đã xác nhận"
              : "Xác nhận vào kho tri thức"}
          </button>

        </div>
      )}

    </fieldset>}

    <p className="text-xs text-slate-500">Kết quả chưa duyệt chỉ tồn tại trong tab hiện tại; đổi chương, sửa nội dung hoặc tải lại trang sẽ mất. Tri thức đã duyệt được lưu MongoDB.</p>
  </section>;
}
