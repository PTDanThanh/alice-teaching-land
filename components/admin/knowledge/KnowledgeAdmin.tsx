"use client";

import { useEffect, useState, type FormEvent } from "react";
import { knowledgeColumns, type ImportPreview, type KnowledgeEntry, type KnowledgeSource } from "@/lib/knowledge/types";
import { WritingRulesPanel } from "./WritingRulesPanel";

const base = "/api/admin/knowledge";
const previewKey = "alice:knowledge:preview";
const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-45";
const primary = "rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-45";
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const section = "rounded-2xl border border-slate-200 bg-white p-4 sm:p-6";
const editFields = [
  ["meaningVi", "Nghĩa tiếng Việt"], ["ipa", "IPA"], ["example", "Câu ví dụ"],
  ["contextHint", "Gợi ý ngữ cảnh"], ["audioUrl", "URL audio"], ["sourceUrl", "URL nguồn"],
] as const;

type EntryList = { items: KnowledgeEntry[]; total: number; page: number; pages: number };

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `Không tải được dữ liệu (${response.status}).`);
  return data as T;
}

function entryUrl(term = "", language = "", page = 1) {
  return `${base}/entries?${new URLSearchParams({ term, language, page: String(page) })}`;
}

function readPreviewId() {
  try { return sessionStorage.getItem(previewKey); }
  catch { return null; }
}

function rememberPreview(id: string) {
  try { sessionStorage.setItem(previewKey, id); }
  catch { /* The current tab can still use the preview without storage. */ }
}

function Paging({ page, pages, busy, onPage }: {
  page: number; pages: number; busy: boolean; onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-end gap-2" aria-label="Phân trang">
      <button type="button" className={button} disabled={busy || page <= 1}
        onClick={() => onPage(page - 1)}>Trang trước</button>
      <span className="text-sm text-slate-600">{page}/{pages}</span>
      <button type="button" className={button} disabled={busy || page >= pages}
        onClick={() => onPage(page + 1)}>Trang sau</button>
    </div>
  );
}

export default function KnowledgeAdmin() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [excluded, setExcluded] = useState<number[]>([]);
  const [activeTab, setActiveTab] = useState<"entries" | "sources" | "rules">("entries");
  const [importOpen, setImportOpen] = useState(false);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [entries, setEntries] = useState<EntryList | null>(null);
  const [search, setSearch] = useState({ term: "", language: "" });
  const [applied, setApplied] = useState(search);
  const [editing, setEditing] = useState<KnowledgeEntry | null>(null);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const pending = readPreviewId();

    async function load() {
      try {
        const requests = await Promise.allSettled([
          fetchJson<EntryList>(entryUrl(), { signal }),
          fetchJson<{ items: KnowledgeSource[] }>(`${base}/imports`, { signal }),
          pending ? fetchJson<ImportPreview>(`${base}/imports/${pending}`, { signal }) : Promise.resolve(null),
        ]);
        if (signal.aborted) return;
        const [list, sourceList, restored] = requests;
        if (list.status === "fulfilled") setEntries(list.value);
        else setError(list.reason instanceof Error ? list.reason.message : "Chưa tải được kho.");
        if (sourceList.status === "fulfilled") setSources(sourceList.value.items);
        else setError(sourceList.reason instanceof Error ? sourceList.reason.message : "Chưa tải được nguồn tài liệu.");
        if (restored.status === "fulfilled") setPreview(restored.value);
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }

    void load();
    return () => controller.abort();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Thao tác chưa hoàn thành."); }
    finally { setBusy(false); }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    void run(async () => {
      if (file.size > 5 * 1024 * 1024) throw new Error("Tệp tối đa 5 MB.");
      const result = await fetchJson<ImportPreview>(`${base}/imports`, {
        method: "POST",
        body: file,
        headers: { "Content-Type": "application/octet-stream", "X-Knowledge-Filename": encodeURIComponent(file.name) },
      });
      rememberPreview(result.id);
      setExcluded([]);
      setPreview(result);
      setSources(await fetchJson<{ items: KnowledgeSource[] }>(`${base}/imports`).then((value) => value.items));
    });
  }

  async function commit() {
    if (!preview) return;
    let next = preview;
    while (next.status !== "completed") {
      next = await fetchJson<ImportPreview>(`${base}/imports/${preview.id}/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next.status === "preview" ? { excludedRows: excluded } : {}),
      });
      setPreview(next);
    }
    setMessage(`Đã lưu ${next.commit?.inserted ?? 0} mục mới. Bỏ qua ${next.commit?.skipped ?? 0} mục đã có.`);
    setEntries(await fetchJson<EntryList>(entryUrl(applied.term, applied.language)));
    setSources(await fetchJson<{ items: KnowledgeSource[] }>(`${base}/imports`).then((value) => value.items));
  }

  function saveRevision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const item = editing;
    void run(async () => {
      const changes = Object.fromEntries(editFields.map(([key]) => [key, item.data[key]]));
      await fetchJson<KnowledgeEntry>(`${base}/entries/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: item.version, changes }),
      });
      setEditing(null);
      setEntries(await fetchJson<EntryList>(entryUrl(applied.term, applied.language, entries?.page)));
      setMessage("Đã lưu dữ liệu đã duyệt.");
    });
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 text-slate-950 sm:px-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Kho học liệu AI</h1>
        <p className="mt-2 text-sm text-slate-600">Nhập từ vựng, nghĩa, IPA và ví dụ đã kiểm tra cho tiếng Anh và tiếng Pháp.</p>
      </header>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

      <div className="flex overflow-x-auto border-b border-slate-200">
        {([
          ["entries", `Học liệu đã duyệt${entries ? ` (${entries.total})` : ""}`],
          ["sources", `Nguồn tài liệu${sources.length ? ` (${sources.length})` : ""}`],
          ["rules", "Quy tắc Writing"]
        ] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={activeTab === value}
            onClick={() => setActiveTab(value)}
            className={`shrink-0 border-b-2 px-4 py-3 text-sm font-semibold ${activeTab === value
              ? "border-violet-700 text-violet-800"
              : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {label}
          </button>
        ))}
      </div>

      {activeTab === "sources" && <section className={section}>
        <h2 className="text-lg font-semibold">Nguồn tài liệu</h2>
        <div className="mt-6 border-t border-slate-200 pt-5">

          {sources.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">Chưa có tệp nguồn.</p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {sources.map((source) => (
                <article key={source.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="break-words font-semibold text-slate-900">{source.filename}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(source.createdAt))}
                  </p>
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div><dt className="text-slate-500">Hợp lệ</dt><dd className="mt-0.5 font-semibold">{source.counts.valid}</dd></div>
                    <div><dt className="text-slate-500">Đã nhập</dt><dd className="mt-0.5 font-semibold">{source.status === "completed" ? source.imported : "—"}</dd></div>
                    <div><dt className="text-slate-500">Trùng</dt><dd className="mt-0.5">{source.counts.duplicate}</dd></div>
                    <div><dt className="text-slate-500">Trạng thái</dt><dd className="mt-0.5">{source.status === "completed" ? "Hoàn tất" : source.status === "committing" ? "Đang nhập" : "Xem trước"}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>}

      {activeTab === "rules" && <section className={section}>
        <WritingRulesPanel />
      </section>}

      {activeTab === "entries" && <section className={section}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Học liệu đã duyệt{entries ? ` (${entries.total})` : ""}</h2>
          <button type="button" className={primary} onClick={() => setImportOpen(true)} disabled={busy}>
            Nhập học liệu
          </button>
        </div>
        <form className="my-4 flex flex-col gap-3" onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            setEntries(await fetchJson<EntryList>(entryUrl(search.term, search.language)));
            setApplied(search);
          });
        }}>
          <div className="flex flex-wrap gap-2" aria-label="Lọc theo ngôn ngữ">
            {([
              ["", "Tất cả"],
              ["en", "Tiếng Anh"],
              ["fr", "Tiếng Pháp"],
            ] as const).map(([language, label]) => (
              <button key={language} type="button" aria-pressed={search.language === language}
                onClick={() => setSearch((current) => ({ ...current, language }))}
                className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${search.language === language
                  ? "border-violet-700 bg-violet-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="knowledge-term">Từ cần tìm</label>
            <input id="knowledge-term" className={`${input} sm:max-w-md`} value={search.term} maxLength={180}
              placeholder="Tìm từ hoặc cụm từ..."
              onChange={(event) => setSearch({ ...search, term: event.target.value })} />
            <button className={button} disabled={busy}>Tìm</button>
          </div>
        </form>
        {busy && !entries && <p role="status" className="text-sm text-slate-600">Đang tải…</p>}
        {entries?.items.length === 0 && <p className="text-sm text-slate-600">Chưa có mục phù hợp.</p>}
        <div className="hidden md:block">
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-[13%] px-3 py-3">Từ</th>
                  <th className="w-[10%] px-3 py-3">Ngôn ngữ</th>
                  <th className="w-[13%] px-3 py-3">Từ loại</th>
                  <th className="w-[22%] px-3 py-3">Nghĩa</th>
                  <th className="w-[12%] px-3 py-3">IPA</th>
                  <th className="w-[20%] px-3 py-3">Ví dụ</th>
                  <th className="w-[10%] px-3 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries?.items.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/70">
                    <td className="break-words px-3 py-3 font-semibold text-slate-900">{item.data.term}</td>
                    <td className="px-3 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold">{item.data.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</span></td>
                    <td className="break-words px-3 py-3 text-slate-700">{item.data.partOfSpeech || "—"}</td>
                    <td className="break-words px-3 py-3 text-slate-700">{item.data.meaningVi}</td>
                    <td className="break-words px-3 py-3 text-slate-600">{item.data.ipa || "—"}</td>
                    <td className="break-words px-3 py-3 text-slate-600">{item.data.example || "—"}</td>
                    <td className="px-3 py-3 text-right"><button type="button" className={button} disabled={busy} onClick={() => setEditing(item)}>Sửa</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="grid gap-3 md:hidden">
          {entries?.items.map((item) => (
            <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-base font-bold text-slate-950">{item.data.term}</p>
                  <p className="mt-1 text-sm text-slate-600">{item.data.meaningVi}</p>
                </div>
                <button type="button" className={button} disabled={busy} onClick={() => setEditing(item)}>Sửa</button>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div><dt className="text-slate-500">Ngôn ngữ</dt><dd className="mt-0.5 font-semibold">{item.data.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</dd></div>
                <div><dt className="text-slate-500">Từ loại</dt><dd className="mt-0.5 font-semibold">{item.data.partOfSpeech || "—"}</dd></div>
                <div><dt className="text-slate-500">IPA</dt><dd className="mt-0.5 break-words">{item.data.ipa || "—"}</dd></div>
                <div><dt className="text-slate-500">Phiên bản</dt><dd className="mt-0.5">{item.version}</dd></div>
                {item.data.example && <div className="col-span-2"><dt className="text-slate-500">Ví dụ</dt><dd className="mt-0.5 break-words text-slate-700">{item.data.example}</dd></div>}
              </dl>
            </article>
          ))}
        </div>
        {entries && <Paging page={entries.page} pages={entries.pages} busy={busy}
          onPage={(page) => void run(async () => {
            setEntries(await fetchJson<EntryList>(entryUrl(applied.term, applied.language, page)));
          })} />}

        {editing && (
          <form className="mt-4 grid gap-3 rounded-xl bg-violet-50 p-4 sm:grid-cols-2" onSubmit={saveRevision}>
            <h3 className="font-semibold sm:col-span-2">Chỉnh sửa mục {editing.data.term}</h3>
            {editFields.map(([key, label]) => (
              <label key={key} className="grid min-w-0 gap-1 text-sm">
                {label}
                <input type={key === "sourceUrl" || key === "audioUrl" ? "url" : "text"} className={input}
                  value={editing.data[key]} required={key === "meaningVi"} disabled={busy}
                  onChange={(event) => setEditing({ ...editing, data: { ...editing.data, [key]: event.target.value } })} />
              </label>
            ))}
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" className={primary} disabled={busy}>Duyệt và lưu phiên bản</button>
              <button type="button" className={button} disabled={busy} onClick={() => setEditing(null)}>Đóng</button>
            </div>
          </form>
        )}
      </section>}

      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4"
          role="presentation" onMouseDown={(event) => {
            if (event.target === event.currentTarget) setImportOpen(false);
          }}>
          <section role="dialog" aria-modal="true" aria-labelledby="import-dialog-title"
            className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:max-w-5xl sm:rounded-2xl">
            <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-4 py-4 sm:px-6">
              <div>
                <h2 id="import-dialog-title" className="text-lg font-bold">Nhập học liệu</h2>
                <p className="mt-1 text-xs text-slate-600">Tệp CSV hoặc XLSX, tối đa 5 MB và 5.000 dòng.</p>
              </div>
              <button type="button" className={button} onClick={() => setImportOpen(false)}>Đóng</button>
            </header>

            <div className="space-y-4 p-4 sm:p-6">
              <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={upload}>
                <label className="grid min-w-0 flex-1 gap-1 text-sm">
                  Tệp CSV hoặc XLSX
                  <input type="file" accept=".csv,.xlsx" className={input} disabled={busy || preview?.status === "committing"}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
                </label>
                <button className={primary} type="submit" disabled={!file || busy || preview?.status === "committing"}>Xem trước</button>
              </form>

              <p className="text-xs text-slate-600">Bắt buộc: term, language, partOfSpeech, meaningVi.</p>
              <details className="text-sm">
                <summary className="cursor-pointer font-semibold text-violet-800">Tên các cột</summary>
                <code className="mt-2 block break-words text-xs">{knowledgeColumns.join(",")}</code>
              </details>

              {preview && (
                <div className="space-y-3">
                  <h3 className="font-semibold">{preview.filename}</h3>
                  <p className="text-sm text-slate-600">
                    {preview.counts.valid} hợp lệ · {preview.counts.duplicate} trùng · {preview.counts.invalid} lỗi
                  </p>
                  {preview.commit && (
                    <p role="status" className="text-sm text-slate-600">
                      {preview.status === "completed" ? "Hoàn tất" : "Đã xử lý"} {preview.commit.next}/{preview.commit.total} dòng ·
                      {" "}{preview.commit.inserted} đã lưu · {preview.commit.skipped} bỏ qua
                    </p>
                  )}
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr><th className="p-2">Chọn</th><th className="p-2">Dòng</th><th className="p-2">Từ</th><th className="p-2">Dữ liệu hoặc lý do</th></tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr key={row.line} className="border-b border-slate-100">
                            <td className="p-2">
                              {preview.status === "preview" && row.status === "valid" && (
                                <input type="checkbox" aria-label={`Nhập dòng ${row.line}`} disabled={busy}
                                  checked={!excluded.includes(row.line)}
                                  onChange={(event) => setExcluded((current) => event.target.checked
                                    ? current.filter((line) => line !== row.line)
                                    : [...current, row.line])} />
                              )}
                            </td>
                            <td className="p-2 text-slate-600">{row.line}</td>
                            <td className="p-2 font-semibold">{row.status === "valid" ? row.data.term : row.term || "—"}</td>
                            <td className="max-w-sm break-words p-2">
                              {row.status === "valid" ? (
                                <>
                                  <span>{row.data.language} · {row.data.partOfSpeech} · {row.data.meaningVi}</span>
                                  {(row.data.ipa || row.data.example) && (
                                    <p className="mt-1 text-xs text-slate-600">{[row.data.ipa, row.data.example].filter(Boolean).join(" · ")}</p>
                                  )}
                                </>
                              ) : <span className={row.status === "invalid" ? "text-rose-700" : "text-slate-500"}>{row.message}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Paging page={preview.page} pages={preview.pages} busy={busy}
                    onPage={(page) => void run(async () => {
                      setPreview(await fetchJson<ImportPreview>(`${base}/imports/${preview.id}?page=${page}`));
                    })} />
                  {preview.status !== "completed" && (
                    <button type="button" className={primary}
                      disabled={busy || (preview.status === "preview" && preview.counts.valid === excluded.length)}
                      onClick={() => void run(commit)}>
                      {preview.status === "preview" ? `Xác nhận lưu (${preview.counts.valid - excluded.length} dòng)` : "Tiếp tục lưu"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </main>

  );
}
