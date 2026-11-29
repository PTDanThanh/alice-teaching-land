"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { VocabularyFieldSources } from "@/lib/reading/vocabulary-types";

type Props = { materialId: string; chapterId: string; version?: number; dirty: boolean; onVersionChange?: (nextVersion: number) => void };
type Counts = { total: number; pending: number; processing: number; completed: number; failed: number };
type Definition = { meaningVi: string; partOfSpeechVi: string; ipa: string; example: string; audioUrl?: string; fieldSources?: VocabularyFieldSources; };
type Suggestion = { definition: Definition; source: string };
type Row = {
  id: string; word: string; context: string; positions: number[]; attachedPositions: number[];
  stage: string; processingStatus: string; reviewStatus: string; lastError?: string;
  wiktMissingFields?: WiktField[];
  dictionary?: { sourceUrl: string; candidates: { definition: Definition }[] };
  suggestion?: Suggestion;
  approvedDefinition?: Suggestion;
  knowledgeSource?: {
    id: string;
    version: number;
    fields: string[];
  }
};
type BatchView = {
  status: string; counts: Counts; page: number; pages: number; items: Row[], approvedCount: number;
};
type SavedBatch = { id: string; status: "initializing" | "ready" | "cancelled" };
type Seed =
  | { status: "initializing"; initializedItems: number; totalItems: number }
  | { status: "ready" | "cancelled"; batchId: string };

const button = "inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-violet-600 disabled:cursor-not-allowed disabled:opacity-40";
const primary = "inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 disabled:cursor-not-allowed disabled:opacity-45";
const filterClass = "min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 sm:w-auto";
const reviewFilters = [
  { value: "", label: "Tất cả" },
  { value: "unreviewed", label: "Chưa duyệt" },
  { value: "approved", label: "Đã duyệt" },
  { value: "rejected", label: "Đã từ chối" },
];
const wiktFields = {
  audio: "Audio",
  ipa: "IPA",
  meaningVi: "Nghĩa tiếng Việt",
  partOfSpeechVi: "Từ loại",
  example: "Ví dụ",
} as const;
type WiktField = keyof typeof wiktFields;

const fields = {
  meaningVi: "Nghĩa tiếng Việt",
  partOfSpeechVi: "Từ loại",
  ipa: "IPA",
  example: "Ví dụ",
  audioUrl: "Đường dẫn audio",
} as const;

type ReviewFields = Record<keyof typeof fields, string>;

const emptyDefinition: Definition = { meaningVi: "", partOfSpeechVi: "", ipa: "", example: "", audioUrl: "" };

function displayDefinition(row: Row) {
  return row.reviewStatus === "approved"
    ? row.approvedDefinition?.definition
    : row.suggestion?.definition ?? row.dictionary?.candidates[0]?.definition;
}

function canEditRow(row: Row) {
  return row.reviewStatus !== "rejected" &&
    (row.processingStatus === "completed" || (row.stage === "ai" && row.processingStatus === "failed"));
}

function canApproveRow(row: Row) {
  return row.reviewStatus === "unreviewed" && canEditRow(row) && Boolean(row.suggestion);
}

function canAttachRow(row: Row) {
  return row.reviewStatus === "approved" &&
    row.positions.some((position) => !row.attachedPositions.includes(position));
}

function isAudioUrl(value?: string): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function json<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result?.error ?? "Chưa xử lý được lô từ vựng.");
  return result as T;
}

type ReviewField = "meaningVi" | "partOfSpeechVi" | "ipa" | "example" | "audioUrl";

function getReviewFieldSource(
  field: ReviewField,
  definition?: Definition,
  knowledgeSource?: Row["knowledgeSource"],
) {
  if (knowledgeSource?.fields.includes(field)) {
    return `Kho học liệu · v${knowledgeSource.version}`;
  }

  const fieldKey = field === "audioUrl" ? "audio" : field;

  switch (definition?.fieldSources?.[fieldKey]) {
    case "dictionary":
      return "WiktAPI";
    case "ai":
      return "AI đề xuất";
    case "manual":
      return "Admin nhập";
    case "browser-tts":
      return "Giọng đọc trình duyệt";
    case "piper-tts":
      return "Giọng đọc Piper";
    case "espeak-ng":
      return "eSpeak NG";
    default:
      return null;
  }
}

export function VocabularyBatchGenerate({ materialId, chapterId, version, dirty, onVersionChange }: Props) {
  const base = `/api/admin/skills/reading/${encodeURIComponent(materialId)}/vocabulary-batches`;
  const progressId = useId();
  const dialogTitleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const activeAudio = useRef<HTMLAudioElement | null>(null);
  const active = useRef<AbortController | null>(null);
  const [batchId, setBatchId] = useState("");
  const [view, setView] = useState<BatchView | null>(null);
  const [selection, setSelection] = useState<Row[]>([]);
  const [missingField, setMissingField] = useState("");
  const [review, setReview] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoringSeed, setRestoringSeed] = useState(false);
  const [restoring, setRestoring] = useState(!dirty && version !== undefined);
  const [runningBatch, setRunningBatch] = useState(false);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [liveCounts, setLiveCounts] = useState<Counts | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{
    row: Row;
    candidateIndex?: number;
    manual?: boolean;
    definition: Definition;
  } | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
    activeAudio.current?.pause();
  }, []);

  useEffect(() => {
    if (dirty || version === undefined) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ chapterId });

    async function restore() {
      setRestoring(true);
      try {
        const { batch } = await json<{ batch: SavedBatch | null }>(`${base}?${query}`, undefined, controller.signal);
        if (!batch || controller.signal.aborted) return;

        if (batch.status === "initializing") {
          setRestoringSeed(true);
          setMessage("Lô đã được lưu. Bấm Tiếp tục xử lý để chuẩn bị các mục còn lại.");
          return;
        }

        const result = await json<BatchView>(`${base}/${encodeURIComponent(batch.id)}`, undefined, controller.signal);
        if (controller.signal.aborted || result.status === "stale") return;
        setBatchId(batch.id);
        setView(result);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Chưa tải được lô từ vựng đã lưu.");
        }
      } finally {
        if (!controller.signal.aborted) setRestoring(false);
      }
    }

    void restore();
    return () => controller.abort();
  }, [base, chapterId, dirty, version]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (editing && dialog && !dialog.open) dialog.showModal();
    if (!editing && dialog?.open) dialog.close();
  }, [editing]);

  const enabled = !dirty && version !== undefined;
  const canWrite = enabled && !restoring && !busy && view?.status === "ready";

  async function run(job: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      await job(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Chưa xử lý được lô.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
        setRunningBatch(false);
      }
    }
  }

  function endpoint(id: string) {
    return `${base}/${encodeURIComponent(id)}`;
  }

  async function load(id: string, signal: AbortSignal, page = 1, byMissingField = missingField, byReview = review) {
    const query = new URLSearchParams({ page: String(page), missingField: byMissingField, review: byReview });
    const result = await json<BatchView>(`${endpoint(id)}?${query}`, undefined, signal);
    if (result.page > result.pages) {
      return load(id, signal, result.pages, byMissingField, byReview);
    }
    if (!signal.aborted) {
      setView(result);
      setLiveCounts(null);
    }
  }

  async function process(id: string, signal: AbortSignal) {
    setRunningBatch(true);
    const current = await json<BatchView>(endpoint(id), undefined, signal);
    if (current.status === "cancelled") {
      await json(endpoint(id), { action: "resume" }, signal);
    } else if (current.status !== "ready") {
      throw new Error("Lô không còn khớp với bản nháp hiện tại. Hãy tải lại bài.");
    }

    let counts = current.counts;
    while (!signal.aborted && (counts.pending > 0 || counts.processing > 0)) {
      setLiveCounts(counts);
      setProgress(null);
      setMessage("Đang tra từ điển và chuẩn bị gợi ý.");
      ({ counts } = await json<{ counts: Counts }>(endpoint(id), { action: "process" }, signal));
      if (signal.aborted) return;
      setLiveCounts(counts);
      if (counts.pending || counts.processing) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    if (signal.aborted) return;
    await load(id, signal);
    if (signal.aborted) return;
    setProgress(null);
    setMessage(counts.failed ? "Đã xử lý xong. Bạn có thể thử lại các mục lỗi." : "Có thể bắt đầu duyệt từ vựng.");
  }

  async function start(signal: AbortSignal) {
    if (!enabled) return;
    setSelection([]);
    setEditing(null);
    setRunningBatch(true);
    setMessage("Đang chuẩn bị lô từ vựng…");
    while (!signal.aborted) {
      const result = await json<Seed>(base, { chapterId, version }, signal);
      if (signal.aborted) return;
      if (result.status === "initializing") {
        setProgress({ label: "Chuẩn bị mục từ", done: result.initializedItems, total: result.totalItems });
      } else {
        setProgress(null);
        setRestoringSeed(false);
        setBatchId(result.batchId);
        await process(result.batchId, signal);
        return;
      }
    }
  }

  function pause() {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setRunningBatch(false);
    setMessage("Đã tạm dừng gửi yêu cầu. Bấm Tiếp tục để xử lý các mục còn lại.");
  }
  async function reviewSelected(
    action: "approve" | "reject",
    rows: Row[],
    signal: AbortSignal,
  ) {
    const succeeded = new Set<string>();
    let error = "";
    for (let offset = 0; offset < rows.length && !signal.aborted; offset += 25) {
      const items = rows.slice(offset, offset + 25).map(({ id }) => ({ id }));
      try {
        const { results } = await json<{ results: { id: string; error?: string }[] }>(
          endpoint(batchId), { action, items }, signal,
        );
        for (const result of results) {
          if (result.error) error ||= result.error;
          else succeeded.add(result.id);
        }
      } catch (cause) {
        error ||= cause instanceof Error ? cause.message : "Chưa cập nhật được nhóm mục.";
        break;
      }
    }
    return { succeeded, error };
  }

  async function rejectSelected(signal: AbortSignal) {
    const { succeeded, error } = await reviewSelected("reject", rejectable, signal);
    if (signal.aborted) return;
    setSelection((rows) => rows.filter((row) => !succeeded.has(row.id)));
    setMessage(`Đã từ chối ${succeeded.size}/${rejectable.length} mục.`);
    await load(batchId, signal, view?.page);
    if (error) setError(error);
  }

  async function approveAndAttach(signal: AbortSignal) {
    const { succeeded, error: reviewError } = await reviewSelected("approve", approvable, signal);
    if (signal.aborted) return;

    const ready = selection.filter((row) => canAttachRow(row) || succeeded.has(row.id));
    const positions = [...new Set(ready.flatMap((row) =>
      row.positions.filter((position) => succeeded.has(row.id) || !row.attachedPositions.includes(position)),
    ))];

    let currentVersion = version;
    const attached = new Set<number>();
    let attachError = "";
    try {
      for (let offset = 0; offset < positions.length && !signal.aborted; offset += 30) {
        const chunk = positions.slice(offset, offset + 30);
        const result = await json<{ version: number }>(endpoint(batchId), {
          action: "attach", version: currentVersion, positions: chunk,
        }, signal);
        currentVersion = result.version;
        chunk.forEach((position) => attached.add(position));
      }
    } catch (cause) {
      attachError = cause instanceof Error ? cause.message : "Chưa gắn được các vị trí còn lại.";
    }

    if (signal.aborted) return;
    setSelection((rows) => rows.flatMap((row) => {
      if (!succeeded.has(row.id) && row.reviewStatus !== "approved") return [row];
      const done = [...new Set([
        ...(succeeded.has(row.id) ? [] : row.attachedPositions),
        ...row.positions.filter((position) => attached.has(position)),
      ])];
      if (row.positions.every((position) => done.includes(position))) return [];
      return [{ ...row, reviewStatus: "approved", attachedPositions: done }];
    }));
    setMessage(`Đã duyệt ${succeeded.size} mục mới và gắn ${attached.size}/${positions.length} vị trí vào bản nháp.`);
    try {
      await load(batchId, signal, view?.page);
      if (reviewError || attachError) setError([reviewError, attachError].filter(Boolean).join(" "));
    } finally {
      if (!signal.aborted && currentVersion !== undefined && currentVersion !== version) {
        onVersionChange?.(currentVersion);
      }
    }
  }

  const rejectable = selection.filter((row) => row.reviewStatus === "unreviewed" && canEditRow(row));
  const approvable = selection.filter(canApproveRow);
  const bulkCount = approvable.length + selection.filter(canAttachRow).length;

  async function selectAllPages(signal: AbortSignal) {
    if (!batchId || !view) return;

    const rows = new Map<string, Row>();

    for (let page = 1; page <= view.pages; page++) {
      const query = new URLSearchParams({
        page: String(page),
        missingField,
        review,
      });

      const result = await json<BatchView>(
        `${endpoint(batchId)}?${query}`,
        undefined,
        signal,
      );

      if (result.status === "stale") throw new Error("Nội dung chương đã thay đổi.");
      for (const row of result.items) {
        if ((row.reviewStatus === "unreviewed" && canEditRow(row)) || canAttachRow(row)) {
          rows.set(row.id, row);
        }
      }
    }

    if (!signal.aborted) {
      setSelection([...rows.values()]);
    }
  }

  function openWord(row: Row) {
    setError("");
    activeAudio.current?.pause();
    const definition = displayDefinition(row);
    const useFirstCandidate = row.reviewStatus !== "approved" &&
      !row.suggestion && Boolean(row.dictionary?.candidates.length);
    setEditing({
      row,
      definition: { ...emptyDefinition, ...definition },
      manual: !definition,
      candidateIndex: useFirstCandidate ? 0 : undefined,
    });
  }

  function playAudio(url: string) {
    if (!isAudioUrl(url)) return;
    activeAudio.current?.pause();
    const audio = new Audio(url);
    activeAudio.current = audio;
    void audio.play().catch(() => {
      if (activeAudio.current === audio) setError("Không phát được file audio từ đường dẫn đã lưu.");
    });
  }

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !canWrite || !canEditRow(editing.row)) return;
    const values = Object.fromEntries(
      (Object.keys(fields) as (keyof ReviewFields)[]).map((key) => [
        key, editing.definition[key]?.trim() ?? "",
      ]),
    ) as ReviewFields;
    if (values.audioUrl && !isAudioUrl(values.audioUrl)) {
      setError("Đường dẫn audio phải là liên kết HTTPS hợp lệ.");
      return;
    }

    const { row, candidateIndex, manual } = editing;
    void run(async (signal) => {
      const { results } = await json<{ results: { id: string; error?: string }[] }>(
        endpoint(batchId),
        { action: "save-edit", items: [{ id: row.id, candidateIndex, manual, fields: values }] },
        signal,
      );
      if (signal.aborted) return;
      const result = results.find((entry) => entry.id === row.id);
      if (!result || result.error) throw new Error(result?.error ?? "Chưa lưu được chỉnh sửa.");
      activeAudio.current?.pause();
      setEditing(null);
      setSelection((rows) => rows.filter((item) => item.id !== row.id));
      await load(batchId, signal, view?.page);
      setMessage("Đã lưu chỉnh sửa. Bạn có thể duyệt và gắn mục này.");
    });
  }

  const counts = liveCounts ?? view?.counts;
  const meter = progress ?? (counts && {
    label: "Xử lý mục từ",
    done: counts.completed + counts.failed,
    total: counts.total,
  });
  const canContinue = !view || view.status === "cancelled" ||
    Boolean(counts && (counts.pending > 0 || counts.processing > 0));
  const canStartOrContinue = !batchId || canContinue;
  const editorWritable = Boolean(editing && canEditRow(editing.row) && canWrite);


  return (
    <section aria-label="Duyệt từ vựng" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <header className="space-y-4 border-b border-slate-200 bg-violet-50/50 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-center gap-3">
          {restoring && (
            <p role="status" className="text-sm text-slate-600">
              Đang tải…
            </p>
          )}
        </div>
        {!enabled && <p className="text-sm text-slate-600">Lưu bản nháp để bắt đầu xử lý.</p>}
        {!restoring && enabled && view?.status !== "stale" && (runningBatch || canStartOrContinue) && (
          <div className="flex flex-wrap gap-2">
            {runningBatch ? (
              <button type="button" className={button} onClick={pause}>Tạm dừng</button>
            ) : (
              <button type="button" className={primary} disabled={busy}
                onClick={() => void run(batchId ? (signal) => process(batchId, signal) : start)}>
                {batchId || progress || restoringSeed ? "Tiếp tục xử lý" : "Phân tích cả chương"}
              </button>
            )}
          </div>
        )}

        {counts && (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: "Chờ xử lý", value: counts.pending },
              { label: "Đang xử lý", value: counts.processing },
              { label: "Đã xử lý", value: counts.completed },
              { label: "Lỗi", value: counts.failed },
            ].map(({ label, value }) => (
              <div key={label} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <dt className="text-xs text-slate-600">{label}</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums text-slate-950">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {meter && (
          <div className="space-y-2">
            <div id={progressId} className="flex justify-end gap-2 text-sm font-medium text-slate-700">
              <span>{meter.label}</span><span className="tabular-nums">{meter.done}/{meter.total}</span>
            </div>
            <progress aria-labelledby={progressId} value={meter.done} max={Math.max(1, meter.total)}
              className=" h-2 w-full overflow-hidden rounded-full bg-violet-100 accent-violet-600 [&::-webkit-progress-bar]:bg-violet-100 [&::-webkit-progress-value]:bg-violet-600" />
          </div>
        )}
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        {view?.status === "stale" && <p role="status" className="text-sm text-amber-900">Nội dung chương đã thay đổi. Mở lại bài để tạo lô mới.</p>}
      </header>

      {view && (
        <div aria-busy={busy} className="p-4 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex w-full flex-wrap gap-3 sm:w-auto">
              <label className="grid flex-1 gap-1 text-xs font-medium text-slate-600 sm:flex-none">
                Trạng thái duyệt
                <select className={filterClass} disabled={busy} value={review}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelection([]); setEditing(null);
                    void run(async (signal) => {
                      await load(batchId, signal, 1, missingField, value);
                      if (!signal.aborted) setReview(value);
                    });
                  }}>
                  {reviewFilters.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="grid flex-1 gap-1 text-xs font-medium text-slate-600 sm:flex-none">
                Trường thiếu từ WiktAPI
                <select className={filterClass} disabled={busy} value={missingField}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelection([]); setEditing(null);
                    void run(async (signal) => {
                      await load(batchId, signal, 1, value, review);
                      if (!signal.aborted) setMissingField(value);
                    });
                  }}>
                  <option value="">Tất cả từ</option>
                  {Object.entries(wiktFields).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
            </div>
            {view.counts.failed > 0 && (
              <button type="button" className={button} disabled={!canWrite} onClick={() =>
                void run(async (signal) => {
                  await json(endpoint(batchId), { action: "retry" }, signal);
                  await process(batchId, signal);
                })}>Thử lại mục lỗi ({view.counts.failed})</button>
            )}
          </div>

          {view.items.length ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                <button type="button" className={button} disabled={busy}
                  onClick={() => void run(selectAllPages)}>Chọn tất cả các trang</button>
                <span role="status"
                  className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-sm font-medium text-emerald-800"
                >
                  Đã duyệt ({view.approvedCount})
                </span>
                {selection.length > 0 && (
                  <>
                    <button type="button" className={button} disabled={busy}
                      onClick={() => setSelection([])}>Bỏ chọn tất cả</button>
                    <span className="mr-auto text-sm text-slate-600">Đã chọn {selection.length} mục</span>
                    {rejectable.length > 0 && (
                      <button type="button" className={button} disabled={!canWrite}
                        onClick={() => void run(rejectSelected)}>Từ chối ({rejectable.length})</button>
                    )}
                    {bulkCount > 0 && (
                      <button type="button" className={primary} disabled={!canWrite}
                        onClick={() => void run(approveAndAttach)}>Duyệt và gắn ({bulkCount})</button>
                    )}
                  </>
                )}
              </div>
              <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200">
                {view.items.map((row) => {
                  const definition = displayDefinition(row);
                  const audioUrl = definition?.audioUrl;
                  const status = row.reviewStatus === "approved"
                    ? { text: "Đã duyệt", color: "bg-emerald-50 text-emerald-800" }
                    : row.reviewStatus === "rejected"
                      ? { text: "Đã từ chối", color: "bg-slate-100 text-slate-700" }
                      : row.processingStatus === "failed"
                        ? { text: "Lỗi xử lý", color: "bg-rose-50 text-rose-800" }
                        : row.processingStatus === "completed"
                          ? { text: "Chờ duyệt", color: "bg-amber-50 text-amber-900" }
                          : { text: row.processingStatus === "processing" ? "Đang xử lý" : "Chờ xử lý", color: "bg-slate-100 text-slate-700" };
                  const selectable = (row.reviewStatus === "unreviewed" && canEditRow(row)) || canAttachRow(row);
                  const missingLabel = row.wiktMissingFields === undefined
                    ? "Chưa xác định"
                    : row.wiktMissingFields.length > 0
                      ? `Thiếu: ${row.wiktMissingFields.map((field) => wiktFields[field]).join(", ")}`
                      : "Đủ 5 trường";
                  return (
                    <li key={row.id} className="flex items-start gap-3 p-3 text-sm hover:bg-slate-50 sm:p-4">
                      <input type="checkbox" aria-label={`Chọn mục ${row.word}, vị trí ${row.positions[0] + 1}`}
                        className="mt-2 size-4 shrink-0 accent-violet-700" disabled={busy || !selectable}
                        checked={selection.some((item) => item.id === row.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelection((previous) => checked
                            ? [...previous.filter((item) => item.id !== row.id), row]
                            : previous.filter((item) => item.id !== row.id),
                          );
                        }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" aria-haspopup="dialog" disabled={busy}
                            className="cursor-pointer break-words text-left hover:underline disabled:cursor-not-allowed"
                            onClick={() => openWord(row)}>
                            <strong className="text-base text-slate-950">{row.word}</strong>
                            {definition?.meaningVi && <span className="ml-2 text-slate-700">{definition.meaningVi}</span>}
                          </button>
                          {isAudioUrl(audioUrl) && (
                            <button type="button"
                              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-violet-100 text-violet-800 hover:bg-violet-200"
                              aria-label={`Nghe phát âm ${row.word}`} onClick={() => playAudio(audioUrl)}>
                              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none"
                                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M11 5 6 9H3v6h3l5 4zM15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />
                              </svg>
                            </button>
                          )}
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.color}`}>{status.text}</span>
                        </div>
                        <button type="button" aria-label={`Xem chi tiết ${row.word}`} disabled={busy}
                          className="mt-1 block w-full cursor-pointer break-words text-left text-slate-600"
                          onClick={() => openWord(row)}>
                          Ví dụ: {definition?.example?.trim() || "Chưa có câu ví dụ."}
                        </button>
                        {row.lastError && <p className="mt-1 text-rose-800">{row.lastError}</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {view.pages > 1 && (
                <div aria-label="Phân trang từ vựng" className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-slate-600">Trang {view.page}/{view.pages}</span>
                  <div className="flex gap-2">
                    {[-1, 1].map((direction) => (
                      <button key={direction} type="button" className={button}
                        disabled={busy || view.page + direction < 1 || view.page + direction > view.pages}
                        onClick={() => {
                          void run((signal) => load(batchId, signal, view.page + direction));
                        }}>{direction === -1 ? "Trang trước" : "Trang tiếp"}</button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="mt-4 p-5 text-center text-sm text-slate-600">
              {view.counts.total === 0 ? "Chương này chưa có mục từ để duyệt." : "Không tìm thấy từ trong bộ lọc này."}
            </p>
          )}
        </div>
      )}
      <dialog ref={dialogRef} aria-labelledby={dialogTitleId}
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        onClose={() => {
          activeAudio.current?.pause();
          setEditing(null);
        }}
        className="m-auto max-h-[90vh] w-[min(36rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-950 backdrop:bg-slate-950/50">
        {editing && (
          <form className="space-y-4" onSubmit={submitEdit}>
            <div>
              <h3 id={dialogTitleId} className="text-xl font-semibold">{editing.row.word}</h3>
              <p className="mt-1 break-words text-sm text-slate-600">{editing.row.context.replace(/\[\[|\]\]/g, "")}</p>
            </div>

            <fieldset className="grid gap-3 sm:grid-cols-2" disabled={!editorWritable}>
              {editing.row.reviewStatus === "unreviewed" && Boolean(editing.row.dictionary?.candidates.length) && (
                <label className="grid gap-1 text-sm sm:col-span-2">
                  Nghĩa tham khảo từ WiktAPI
                  <select className={filterClass} value={editing.candidateIndex ?? ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      const candidate = editing.row.dictionary?.candidates[Number(value)];
                      if (value === "" || !candidate) return;
                      setEditing({ row: editing.row, candidateIndex: Number(value), definition: { ...emptyDefinition, ...candidate.definition } });
                    }}>
                    {editing.candidateIndex === undefined && <option value="">Dữ liệu đang chỉnh</option>}
                    {editing.row.dictionary?.candidates.map(({ definition }, index) => (
                      <option key={index} value={index}>
                        {[definition.partOfSpeechVi, definition.meaningVi || "Thiếu nghĩa"].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(Object.keys(fields) as (keyof ReviewFields)[]).map((key) => {
                const { row, candidateIndex, manual } = editing;
                const original = manual
                  ? undefined
                  : candidateIndex === undefined
                    ? displayDefinition(row)
                    : row.dictionary?.candidates[candidateIndex]?.definition;

                const changed = (editing.definition[key] ?? "") !== (original?.[key] ?? "");
                const source = changed
                  ? "Đã sửa · chưa lưu"
                  : getReviewFieldSource(
                    key,
                    original,
                    !manual && candidateIndex === undefined ? row.knowledgeSource : undefined,
                  );

                return (
                  <label key={key} className={`grid gap-1 text-sm ${key === "example" || key === "audioUrl" ? "sm:col-span-2" : ""}`}>
                    {fields[key]}
                    <input type={key === "audioUrl" ? "url" : "text"} name={key}
                      value={editing.definition[key] ?? ""}
                      placeholder={key === "audioUrl" ? "https://…" : undefined}
                      className="min-w-0 rounded-lg border border-slate-300 px-2 py-2"
                      onChange={(event) => {
                        const value = event.target.value;
                        setEditing((previous) => previous
                          ? { ...previous, definition: { ...previous.definition, [key]: value } }
                          : previous);
                      }} />
                  </label>
                );
              })}
            </fieldset>
            {isAudioUrl(editing.definition.audioUrl) && (
              <button type="button" className={button} onClick={() => {
                const url = editing.definition.audioUrl;
                if (url) { setError(""); playAudio(url); }
              }}>Nghe thử</button>
            )}
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={button} disabled={busy}
                onClick={() => {
                  activeAudio.current?.pause();
                  setEditing(null);
                }}>Đóng</button>
              {canEditRow(editing.row) && (
                <button type="submit" className={primary} disabled={!editorWritable}>
                  {busy ? "Đang lưu…" : "Lưu chỉnh sửa"}
                </button>
              )}
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}
