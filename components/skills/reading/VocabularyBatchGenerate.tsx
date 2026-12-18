"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

type Props = { materialId: string; chapterId: string; version?: number; dirty: boolean };
type Counts = { total: number; pending: number; processing: number; completed: number; failed: number };
type Definition = { meaningVi: string; partOfSpeechVi: string; ipa: string; example: string };
type Row = {
  id: string; word: string; context: string; positions: number[]; attachedPositions: number[];
  stage: string; processingStatus: string; reviewStatus: string; lastError?: string;
  dictionaryFieldCount?: number;
  dictionary?: { sourceUrl: string; candidates: { definition: Definition }[] };
  suggestion?: { definition: Definition; source: string };
};
type BatchView = {
  status: string; counts: Counts; page: number; pages: number; items: Row[];
};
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
const fields = {
  meaningVi: "Nghĩa tiếng Việt",
  partOfSpeechVi: "Từ loại",
  ipa: "IPA",
  example: "Ví dụ",
} as const;

async function json<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result?.error ?? "Chưa xử lý được lô từ vựng.");
  return result as T;
}

export function VocabularyBatchGenerate({ materialId, chapterId, version, dirty }: Props) {
  const base = `/api/admin/skills/reading/${encodeURIComponent(materialId)}/vocabulary-batches`;
  const progressId = useId();
  const active = useRef<AbortController | null>(null);
  const [batchId, setBatchId] = useState("");
  const [view, setView] = useState<BatchView | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [score, setScore] = useState("");
  const [review, setReview] = useState("");
  const [localVersion, setLocalVersion] = useState<number | undefined>(version);
  const [busy, setBusy] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [liveCounts, setLiveCounts] = useState<Counts | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ row: Row; candidateIndex?: number; manual?: boolean; definition: Definition } | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const enabled = !dirty && localVersion !== undefined;
  const canWrite = enabled && !busy && view?.status === "ready";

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

  async function load(id: string, signal: AbortSignal, page = 1, byScore = score, byReview = review) {
    const query = new URLSearchParams({ page: String(page), score: byScore, review: byReview });
    const result = await json<BatchView>(`${endpoint(id)}?${query}`, undefined, signal);
    if (result.page > result.pages) {
      return load(id, signal, result.pages, byScore, byReview);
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
      const result = await json<Seed>(base, { chapterId, version: localVersion }, signal);
      if (signal.aborted) return;
      if (result.status === "initializing") {
        setProgress({ label: "Chuẩn bị mục từ", done: result.initializedItems, total: result.totalItems });
      } else {
        setProgress(null);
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

  async function decide(signal: AbortSignal, action: "approve" | "reject", items: object[]) {
    const result = await json<{results: {id: string; error?: string}[]}>(
      endpoint(batchId), { action, items }, signal,
    );
    const errors = result.results.filter((item) => item.error);
    setMessage(`Đã cập nhật ${result.results.length - errors.length}/${result.results.length} mục.`);
    if (errors.length) setError(errors[0].error ?? "");
    else setEditing(null);
    setSelection([]);
    await load(batchId, signal, view?.page);
  }

  async function attach(signal: AbortSignal) {
    const positions = [...new Set((view?.items ?? [])
      .filter((row) => selection.includes(row.id) && row.reviewStatus === "approved")
      .flatMap((row) => row.positions.filter((position) => !row.attachedPositions.includes(position))))];
    let currentVersion = localVersion;
    for (let offset = 0; offset < positions.length; offset += 30) {
      const result = await json<{ version: number }>(endpoint(batchId), {
        action: "attach", version: currentVersion, positions: positions.slice(offset, offset + 30),
      }, signal);
      currentVersion = result.version;
      setLocalVersion(currentVersion);
      setMessage(`Đã gắn ${Math.min(offset + 30, positions.length)}/${positions.length} vị trí.`);
    }
    setSelection([]);
    await load(batchId, signal, view?.page);
  }

  const selectedRows = view?.items.filter((row) => selection.includes(row.id)) ?? [];
  const selectable = selectedRows.filter((row) => row.processingStatus === "completed" && row.reviewStatus === "unreviewed");
  const suggested = selectable.filter((row) => row.suggestion);
  const attachable = selectedRows.some((row) => row.reviewStatus === "approved" &&
    row.positions.some((position) => !row.attachedPositions.includes(position)));

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(Object.keys(fields).flatMap((key) => {
      const value = form.get(key);
      return typeof value === "string" && value.trim() ? [[key, value]] : [];
    }));
    void run((signal) => decide(signal, "approve", [{
      id: editing.row.id, candidateIndex: editing.candidateIndex, manual: editing.manual, fields: values,
    }]));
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
  const allSelected = Boolean(view?.items.length && selection.length === view.items.length);

  return (
    <section aria-label="Duyệt từ vựng" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <header className="space-y-4 border-b border-slate-200 bg-violet-50/50 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Duyệt từ vựng</h3>
            <p className="mt-1 text-sm text-slate-600">Phân tích cả chương, kiểm tra nghĩa theo ngữ cảnh rồi gắn vào bản nháp.</p>
          </div>
          {runningBatch ? (
            <button type="button" className={button} onClick={pause}>Tạm dừng</button>
          ) : canStartOrContinue && (
            <button type="button" className={primary} disabled={!enabled || busy || view?.status === "stale"}
              onClick={() => void run(batchId ? (signal) => process(batchId, signal) : start)}>
              {batchId || progress ? "Tiếp tục xử lý" : "Phân tích cả chương"}
            </button>
          )}
        </div>
        {!enabled && <p className="text-sm text-slate-600">Lưu bản nháp để bắt đầu xử lý.</p>}
        {meter && (
          <div className="space-y-2">
            <div id={progressId} className="flex justify-between gap-2 text-sm font-medium text-slate-700">
              <span>{meter.label}</span>
              <span className="tabular-nums">{meter.done}/{meter.total}</span>
            </div>
            <progress aria-labelledby={progressId} value={meter.done} max={Math.max(1, meter.total)}
              className="block h-2 w-full overflow-hidden rounded-full bg-violet-100 accent-violet-600 [&::-webkit-progress-bar]:bg-violet-100 [&::-webkit-progress-value]:bg-violet-600" />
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
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        {view?.status === "stale" && <p role="status" className="text-sm text-amber-900">Nội dung chương đã thay đổi. Mở lại bài để tạo lô mới.</p>}
        {localVersion !== version && (
          <p className="text-sm text-amber-900">
            Bản nháp đã có phiên bản mới.{" "}
            <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>
              Tải lại trang trước khi sửa hoặc xuất bản
            </button>
          </p>
        )}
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
                      await load(batchId, signal, 1, score, value);
                      if (!signal.aborted) setReview(value);
                    });
                  }}>
                  {reviewFilters.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="grid flex-1 gap-1 text-xs font-medium text-slate-600 sm:flex-none">
                Dữ liệu WiktAPI
                <select className={filterClass} disabled={busy} value={score}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelection([]); setEditing(null);
                    void run(async (signal) => {
                      await load(batchId, signal, 1, value, review);
                      if (!signal.aborted) setScore(value);
                    });
                  }}>
                  <option value="">Mọi mức độ đầy đủ</option>
                  {[0, 1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}/5 trường</option>)}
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
                <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                  <input type="checkbox" className="size-4 accent-violet-700" disabled={busy}
                    checked={allSelected} onChange={(event) => setSelection(event.target.checked ? view.items.map(({ id }) => id) : [])} />
                  Chọn cả trang
                </label>
                {selection.length > 0 && (
                  <>
                    <span className="mr-auto text-sm text-slate-600">Đã chọn {selection.length}</span>
                    {suggested.length > 0 && (
                      <button type="button" className={button} disabled={!canWrite}
                        onClick={() => void run((signal) => decide(signal, "approve", suggested.map(({ id }) => ({ id }))))}>
                        Duyệt gợi ý ({suggested.length})
                      </button>
                    )}
                    {selectable.length > 0 && (
                      <button type="button" className={button} disabled={!canWrite}
                        onClick={() => void run((signal) => decide(signal, "reject", selectable.map(({ id }) => ({ id }))))}>
                        Từ chối ({selectable.length})
                      </button>
                    )}
                    {attachable && (
                      <button type="button" className={primary} disabled={!canWrite}
                        onClick={() => void run(attach)}>Gắn từ đã duyệt</button>
                    )}
                  </>
                )}
              </div>
              <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200">
                {view.items.map((row) => {
                  const status = row.reviewStatus === "approved"
                    ? { text: "Đã duyệt", color: "bg-emerald-50 text-emerald-800" }
                    : row.reviewStatus === "rejected"
                      ? { text: "Đã từ chối", color: "bg-slate-100 text-slate-700" }
                      : row.processingStatus === "failed"
                        ? { text: "Lỗi xử lý", color: "bg-rose-50 text-rose-800" }
                        : row.processingStatus === "completed"
                          ? { text: "Chờ duyệt", color: "bg-amber-50 text-amber-900" }
                          : { text: row.processingStatus === "processing" ? "Đang xử lý" : "Chờ xử lý", color: "bg-slate-100 text-slate-700" };
                  const canEdit = row.reviewStatus === "unreviewed" && (row.processingStatus === "completed" ||
                    (row.stage === "ai" && row.processingStatus === "failed"));
                  const draftEdit = editing?.row.id === row.id ? editing : null;
                  return (
                    <li key={row.id} className="flex gap-3 p-3 text-sm sm:p-4">
                      <input type="checkbox" aria-label={`Chọn mục ${row.word}, vị trí ${row.positions[0] + 1}`}
                        className="mt-1 size-4 shrink-0 accent-violet-700" disabled={busy}
                        checked={selection.includes(row.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelection((previous) => checked ? [...previous, row.id] : previous.filter((id) => id !== row.id));
                        }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="break-words text-base text-slate-950">{row.word}</strong>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.color}`}>{status.text}</span>
                          {row.dictionaryFieldCount !== undefined && (
                            <span className="text-xs text-slate-600">WiktAPI {row.dictionaryFieldCount}/5</span>
                          )}
                          {row.reviewStatus === "approved" && (
                            <span className="text-xs text-slate-600">Đã gắn {row.attachedPositions.length}/{row.positions.length} vị trí</span>
                          )}
                        </div>
                        {row.reviewStatus === "unreviewed" && row.suggestion?.definition.meaningVi && (
                          <p className="mt-1 break-words text-slate-800">{row.suggestion.definition.meaningVi}</p>
                        )}
                        <p className="mt-1 break-words text-slate-600">
                          {row.context.split(/(\[\[[\s\S]*?\]\])/g).map((part, index) =>
                            index % 2 === 1
                              ? <mark key={index} className="rounded bg-violet-100 px-0.5 font-semibold text-violet-950">{part.slice(2, -2)}</mark>
                              : part,
                          )}
                        </p>
                        {row.lastError && <p className="mt-1 text-rose-800">{row.lastError}</p>}
                        {canEdit && (
                          <details className="mt-2">
                            <summary className="w-fit cursor-pointer font-semibold text-violet-800">Xem và chọn nghĩa</summary>
                            <div className="mt-2 space-y-2">
                              {row.suggestion && (
                                <button type="button" className={button} disabled={!canWrite}
                                  onClick={() => row.suggestion && setEditing({ row, definition: row.suggestion.definition })}>
                                  {row.suggestion.source === "approved" ? "Xem nghĩa đã có trong kho" : "Xem hoặc sửa gợi ý"}
                                </button>
                              )}
                              {row.dictionary && !row.dictionary.candidates.length && !row.suggestion && (
                                <button type="button" className={button} disabled={!canWrite}
                                  onClick={() => setEditing({ row, manual: true, definition: { meaningVi: "", partOfSpeechVi: "", ipa: "", example: "" } })}>
                                  Nhập nghĩa thủ công
                                </button>
                              )}
                              {row.dictionary?.candidates.map(({ definition }, candidateIndex) => (
                                <div key={candidateIndex} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2">
                                  <span className="min-w-0 break-words">{[definition.partOfSpeechVi, definition.meaningVi || "Thiếu nghĩa"].filter(Boolean).join(" · ")}</span>
                                  <button type="button" className={button} disabled={!canWrite}
                                    onClick={() => setEditing({ row, candidateIndex, definition })}>Chọn nghĩa này</button>
                                </div>
                              ))}
                              {row.dictionary?.sourceUrl && <a className="inline-block text-violet-800 underline" href={row.dictionary.sourceUrl} target="_blank" rel="noreferrer">Mở mục từ Wiktionary</a>}
                            </div>
                          </details>
                        )}
                        {draftEdit && (
                          <form key={draftEdit.candidateIndex ?? "definition"} onSubmit={submitEdit}
                            className="mt-3 space-y-3 rounded-lg border border-violet-200 bg-violet-50 p-3">
                            <h4 className="font-semibold text-slate-950">Duyệt nghĩa cho {row.word}</h4>
                            <div className="grid gap-3 sm:grid-cols-2">
                              {(Object.keys(fields) as (keyof Definition)[]).map((key) => (
                                <label key={key} className="grid min-w-0 gap-1 text-sm text-slate-700">
                                  {fields[key]}
                                  <input name={key} defaultValue={draftEdit.definition[key]}
                                    className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-slate-900" required />
                                </label>
                              ))}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button type="submit" className={primary} disabled={!canWrite}>Xác nhận duyệt</button>
                              <button type="button" className={button} onClick={() => setEditing(null)}>Đóng</button>
                            </div>
                          </form>
                        )}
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
                          setSelection([]); setEditing(null);
                          void run((signal) => load(batchId, signal, view.page + direction));
                        }}>{direction === -1 ? "Trang trước" : "Trang tiếp"}</button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="mt-4 rounded-lg border border-dashed border-slate-200 p-5 text-center text-sm text-slate-600">
              {view.counts.total === 0 ? "Chương này chưa có mục từ để duyệt." : "Không có mục từ khớp với bộ lọc."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
