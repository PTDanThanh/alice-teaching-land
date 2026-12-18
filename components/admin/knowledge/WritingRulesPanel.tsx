"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ImportedTopic } from "@/lib/writing/import-types";
import { ruleCategories, ruleLanguages, ruleLevels, type WritingRuleView } from "@/lib/writing/rule-types";

const endpoint = "/api/admin/knowledge/writing-rules";
const blank: WritingRuleView = {
  id: "", version: 0, language: "en", level: "A2", category: "grammar",
  title: "", ruleVi: "", incorrect: "", corrected: "", searchable: false,
};
const labels = {
  grammar: "Ngữ pháp", spelling: "Chính tả",
  sentence_structure: "Cấu trúc câu", vocabulary: "Từ vựng", style: "Phong cách",
};
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50";

const primary = "rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50";

type SearchResult = {
  entryId: string;
  version: number;
  title: string;
  ruleVi: string;
  examples: { incorrect: string; corrected: string }[];
};

function WritingRuleSearch() {
  const [query, setQuery] = useState({
    language: "en", level: "A2", category: "grammar", sentence: "",
  });
  const [items, setItems] = useState<SearchResult[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setItems(null);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(query),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Chưa tìm được quy tắc.");
      setItems(data.items);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Chưa tìm được quy tắc.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <form onSubmit={search}>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-3">
          {([
            ["language", "Ngôn ngữ", ruleLanguages],
            ["level", "Trình độ", ruleLevels],
            ["category", "Nhóm phản hồi", ruleCategories],
          ] as const).map(([key, label, values]) => (
            <label key={key} className="text-sm">{label}
              <select className={input} value={query[key]}
                onChange={(event) => setQuery({ ...query, [key]: event.target.value })}>
                {values.map((value) => (
                  <option key={value} value={value}>
                    {value === "en" ? "Tiếng Anh" : value === "fr" ? "Tiếng Pháp" :
                      labels[value as keyof typeof labels] ?? value}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="text-sm sm:col-span-3">Câu thử
            <textarea className={input} required maxLength={1000} rows={2}
              placeholder="I has lunch with my family." value={query.sentence}
              onChange={(event) => setQuery({ ...query, sentence: event.target.value })} />
          </label>
          <div className="sm:col-span-3">
            <button className={button} type="submit" disabled={!query.sentence.trim()}>
              {busy ? "Đang tìm…" : "Tìm quy tắc"}
            </button>
          </div>
        </fieldset>
      </form>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {items && <p role="status" className="text-sm text-slate-600">
        {items.length ? `Tìm thấy ${items.length} quy tắc.` :
          "Không tìm thấy quy tắc đạt ngưỡng tương đồng trong bộ lọc đã chọn. Hãy kiểm tra ngôn ngữ, nhóm phản hồi và trạng thái embedding."}
      </p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-slate-200">
          {items.map((rule) => (
            <li key={rule.entryId} className="space-y-1 py-3 text-sm">
              <p className="font-semibold">{rule.title} · v{rule.version}</p>
              <p>{rule.ruleVi}</p>
              {rule.examples.map(({ incorrect, corrected }, index) => (
                <p key={index} className="text-slate-600">{incorrect ? `${incorrect} → ` : ""}{corrected}</p>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RulesDialog({ title, onClose, busy = false, children }: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={headingId}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-auto rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/40 sm:p-6"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h3 id={headingId} className="text-lg font-semibold">{title}</h3>
        <button type="button" className={button} disabled={busy} onClick={onClose}>Đóng</button>
      </header>
      {children}
    </dialog>
  );
}

type ImportCandidate = {
  key: string;
  topic: ImportedTopic;
  category: WritingRuleView["category"];
  incorrect: string;
  corrected: string;
  explanation: string;
};

function importCandidates(topics: ImportedTopic[]): ImportCandidate[] {
  const rows = new Map<string, ImportCandidate>();
  for (const topic of topics) {
    for (const note of topic.notes) {
      const { category, corrected } = note;
      if (note.kind === "strength" || category === "expression" || !corrected) continue;
      const key = JSON.stringify([topic.language, topic.level, category, note.original, corrected]);
      if (!rows.has(key)) rows.set(key, { key, topic, category, incorrect: note.original, corrected, explanation: note.explanation });
    }
  }
  return [...rows.values()];
}

async function importedId(key: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return "docx-" + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function WritingRulesImport({ onClose, onApproved }: { onClose: () => void; onApproved: () => void }) {
  const [file, setFile] = useState<File>();
  const [language, setLanguage] = useState<WritingRuleView["language"]>("en");
  const [topics, setTopics] = useState<ImportedTopic[] | null>(null);
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"preview" | "approve" | null>(null);
  const [error, setError] = useState("");

  function clearPreview() {
    setTopics(null);
    setCandidates([]);
    setSelected(new Set());
    setApproved(new Set());
    setFailures({});
    setError("");
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    clearPreview();
    if (!/\.docx$/i.test(file.name) || file.size > 4 * 1024 * 1024) {
      setError("Chọn tệp DOCX tối đa 4 MB.");
      return;
    }
    setBusy("preview");
    try {
      const response = await fetch(`/api/admin/skills/writing/import?language=${language}&mode=preview`, {
        method: "POST",
        headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
        body: file,
      });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.topics)) {
        throw new Error(payload.error ?? "Chưa đọc được tệp Word.");
      }
      setTopics(payload.topics);
      setCandidates(importCandidates(payload.topics));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Chưa đọc được tệp Word.");
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    if (busy || selected.size === 0) return;
    setBusy("approve");
    let saved = 0;
    try {
      for (const row of candidates.filter(({ key }) => selected.has(key))) {
        setFailures((current) => ({ ...current, [row.key]: "" }));
        try {
          const response = await fetch(endpoint, {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: await importedId(row.key),
              language: row.topic.language, level: row.topic.level, category: row.category,
              title: `${row.incorrect} → ${row.corrected}`.slice(0, 180),
              ruleVi: row.explanation.trim(), incorrect: row.incorrect, corrected: row.corrected, version: 0,
            }),
          });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error ?? "Chưa duyệt được quy tắc.");
          saved++;
          setApproved((current) => new Set(current).add(row.key));
          setSelected((current) => {
            const next = new Set(current);
            next.delete(row.key);
            return next;
          });
        } catch (error) {
          setFailures((current) => ({
            ...current, [row.key]: error instanceof Error ? error.message : "Chưa duyệt được quy tắc.",
          }));
        }
      }
      if (saved) onApproved();
    } finally {
      setBusy(null);
    }
  }

  return (
    <RulesDialog title="Nhập tệp Word" onClose={onClose} busy={busy !== null}>
      <form className="space-y-3" onSubmit={preview}>
        <fieldset disabled={busy !== null} className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 text-sm">Tệp DOCX (tối đa 4 MB)
            <input type="file" accept=".docx" required className={input} onChange={(event) => {
              setFile(event.target.files?.[0]);
              clearPreview();
            }} />
          </label>
          <label className="text-sm">Ngôn ngữ
            <select className={input} value={language} onChange={(event) => {
              setLanguage(event.target.value === "fr" ? "fr" : "en");
              clearPreview();
            }}>
              <option value="en">Tiếng Anh</option><option value="fr">Tiếng Pháp</option>
            </select>
          </label>
          <button type="submit" className={button} disabled={!file}>{busy === "preview" ? "Đang đọc…" : "Xem trước"}</button>
        </fieldset>
      </form>
      {error && <p className="mt-3 text-sm text-rose-700" role="alert">{error}</p>}
      {topics && <div className="mt-5 space-y-3">
        <p className="text-sm text-slate-600" role="status">
          {candidates.length} quy tắc có thể duyệt · {approved.size} đã duyệt
        </p>
        {topics.map((topic) => <details className="rounded-lg border border-slate-200 p-3 text-sm" key={`${topic.level}:${topic.title}`}>
          <summary className="cursor-pointer font-medium">{topic.title} · {topic.level}</summary>
          <p className="mt-2 whitespace-pre-wrap">{topic.original}</p>
          {topic.annotated && <p className="mt-2 whitespace-pre-wrap">{topic.annotated}</p>}
          {topic.notes.filter(({ kind }) => kind === "strength").map((note) => (
            <p key={note.index} className="mt-2 text-slate-600">{note.original} · {note.explanation}</p>
          ))}
        </details>)}
        {candidates.length > 0 && <fieldset disabled={busy !== null} className="space-y-2">
          <button type="button" className={button} disabled={approved.size === candidates.length}
            onClick={() => setSelected(new Set(candidates.filter(({ key }) => !approved.has(key)).map(({ key }) => key)))}>
            Chọn tất cả mục chưa duyệt
          </button>
          {candidates.map((item) => <div className="space-y-2 rounded-lg border border-slate-200 p-3" key={item.key}>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input type="checkbox" className="mt-1" disabled={approved.has(item.key)} checked={selected.has(item.key)}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((current) => {
                    const next = new Set(current);
                    if (checked) next.add(item.key);
                    else next.delete(item.key);
                    return next;
                  });
                }} />
              <span>{item.incorrect} → {item.corrected} <span className="font-normal text-slate-600">· {labels[item.category]} · {item.topic.level}</span></span>
            </label>
            {approved.has(item.key) ? (
              <p className="text-sm text-emerald-700">Đã duyệt</p>
            ) : (
              <label className="block text-sm">Giải thích
                <textarea className={input} rows={2} maxLength={2000} value={item.explanation}
                  onChange={(event) => {
                    const explanation = event.target.value;
                    setCandidates((current) => current.map((row) => row.key === item.key ? { ...row, explanation } : row));
                  }} />
              </label>
            )}
            {failures[item.key] && <p role="alert" className="text-sm text-rose-700">{failures[item.key]}</p>}
          </div>)}
          <button type="button" className={primary}
            disabled={!selected.size || candidates.some((row) => selected.has(row.key) && !row.explanation.trim())}
            onClick={() => void approve()}>
            {busy === "approve" ? "Đang duyệt…" : `Duyệt quy tắc đã chọn (${selected.size})`}
          </button>
        </fieldset>}
      </div>}
    </RulesDialog>
  );
}

const updateDateFormatter = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  timeZone: "Asia/Ho_Chi_Minh",
});

function RuleDate({ updatedAt }: { updatedAt?: string }) {
  if (!updatedAt) return <span className="text-slate-500">Chưa cập nhật</span>;
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return <span className="text-slate-500">Chưa cập nhật</span>;
  return <time dateTime={date.toISOString()}>{updateDateFormatter.format(date)}</time>;
}

function EmbeddingStatus({ searchable }: { searchable: boolean }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${searchable
    ? "bg-emerald-50 text-emerald-800"
    : "bg-amber-50 text-amber-800"}`}>
    {searchable ? "Có embedding" : "Chưa có embedding"}
  </span>;
}

function WritingRulesList({ items, saving, onEdit }: {
  items: WritingRuleView[];
  saving: boolean;
  onEdit: (rule: WritingRuleView) => void;
}) {
  if (!items.length) return <p className="text-sm text-slate-500">Chưa có quy tắc Writing.</p>;

  return <>
    <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
      <table aria-label="Danh sách quy tắc Writing" className="w-full min-w-[720px] text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
          <tr>
            {["Quy tắc", "Phiên bản", "Ngôn ngữ", "Cập nhật", "Trình độ", "Trạng thái", "Thao tác"].map((heading) => (
              <th key={heading} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {items.map((rule) => <tr key={rule.id} className="align-middle">
            <th scope="row" className="break-words px-3 py-3 font-medium">{rule.title}</th>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">v{rule.version}</td>
            <td className="whitespace-nowrap px-3 py-3">{rule.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</td>
            <td className="whitespace-nowrap px-3 py-3"><RuleDate updatedAt={rule.updatedAt} /></td>
            <td className="px-3 py-3">{rule.level}</td>
            <td className="px-3 py-3"><EmbeddingStatus searchable={rule.searchable} /></td>
            <td className="px-3 py-3">
              <button type="button" className={`${button} whitespace-nowrap`} disabled={saving}
                onClick={() => onEdit(rule)}>Chỉnh sửa</button>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <ul className="space-y-3 md:hidden" aria-label="Danh sách quy tắc Writing">
      {items.map((rule) => <li key={rule.id} className="space-y-3 rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="min-w-0 break-words font-semibold">{rule.title}</h3>
          <EmbeddingStatus searchable={rule.searchable} />
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-slate-600">Phiên bản</dt><dd className="mt-1 font-medium">v{rule.version}</dd></div>
          <div><dt className="text-slate-600">Ngôn ngữ</dt><dd className="mt-1 font-medium">{rule.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</dd></div>
          <div><dt className="text-slate-600">Cập nhật</dt><dd className="mt-1 font-medium"><RuleDate updatedAt={rule.updatedAt} /></dd></div>
          <div><dt className="text-slate-600">Trình độ</dt><dd className="mt-1 font-medium">{rule.level}</dd></div>
        </dl>
        <button type="button" className={`${button} w-full`} disabled={saving} onClick={() => onEdit(rule)}>Chỉnh sửa</button>
      </li>)}
    </ul>
  </>;
}

export function WritingRulesPanel() {
  const [panel, setPanel] = useState<"import" | "search" | null>(null);
  const [editError, setEditError] = useState("");
  const [form, setForm] = useState(blank);
  const [list, setList] = useState<{ items: WritingRuleView[]; page: number; pages: number } | null>(null);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${endpoint}?page=${page}`, { signal: controller.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Không tải được quy tắc Writing.");
        if (!controller.signal.aborted) {
          setList(data);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : "Không tải được quy tắc Writing.");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [page, reload]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setEditError("");
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Không lưu được quy tắc Writing.");
      setForm(blank);
      setPage(1);
      setReload((value) => value + 1);
      setMessage(`Đã lưu quy tắc phiên bản ${data.item.version}.`);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Không lưu được quy tắc Writing.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Quy tắc Writing</h2>
        <div className="flex flex-wrap gap-2">
          <button className={primary} type="button" onClick={() => setPanel("import")}>+ Nhập tệp Word</button>
          <button className={button} type="button" onClick={() => setPanel("search")}>Tìm thử quy tắc</button>
        </div>
      </header>
      {form.version > 0 && <RulesDialog title="Chỉnh sửa quy tắc" busy={saving} onClose={() => setForm(blank)}>
        <form onSubmit={save} className="space-y-3">
          <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-3">
            <label>Mã quy tắc
              <input className={input} value={form.id} required readOnly={form.version > 0}
                placeholder="present-have-agreement"
                onChange={(event) => setForm({ ...form, id: event.target.value })} />
            </label>
            <label>Ngôn ngữ
              <select className={input} value={form.language} disabled={form.version > 0}
                onChange={(event) => setForm({ ...form, language: event.target.value as WritingRuleView["language"] })}>
                {ruleLanguages.map((value) => <option key={value} value={value}>{value === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</option>)}
              </select>
            </label>
            <label>Trình độ
              <select className={input} value={form.level}
                onChange={(event) => setForm({ ...form, level: event.target.value as WritingRuleView["level"] })}>
                {ruleLevels.map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label>Nhóm phản hồi
              <select className={input} value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value as WritingRuleView["category"] })}>
                {ruleCategories.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
              </select>
            </label>
            {([
              ["title", "Tên quy tắc", 180], ["ruleVi", "Giải thích tiếng Việt", 2000],
              ["incorrect", "Ví dụ sai hoặc cách viết ban đầu", 500], ["corrected", "Ví dụ đã sửa", 500],
            ] as const).map(([key, label, limit]) => (
              <label key={key} className="sm:col-span-2">{label}
                <textarea rows={key === "ruleVi" ? 3 : 1} maxLength={limit} className={input}
                  required={key !== "incorrect"} value={form[key]}
                  onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
              </label>
            ))}
            <div className="flex gap-2 sm:col-span-3">
              <button type="submit" className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white">
                {saving ? "Đang lưu…" : "Lưu thay đổi"}
              </button>
              <button type="button" className={button} onClick={() => setForm(blank)}>Hủy</button>
            </div>
          </fieldset>
          {editError && <p className="text-sm text-rose-700" role="alert">{editError}</p>}
        </form>
      </RulesDialog>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
      {!list && !error && <p role="status" className="text-sm text-slate-600">Đang tải quy tắc…</p>}
      {list && (
        <div>
          <WritingRulesList items={list.items} saving={saving} onEdit={(rule) => {
            setEditError("");
            setMessage("");
            setForm(rule);
          }} />
          {list.pages > 1 && (
            <div className="mt-3 flex items-center gap-3">
              <button type="button" className={button} disabled={list.page <= 1} onClick={() => setPage(list.page - 1)}>Trước</button>
              <span>{list.page}/{list.pages}</span>
              <button type="button" className={button} disabled={list.page >= list.pages} onClick={() => setPage(list.page + 1)}>Sau</button>
            </div>
          )}
        </div>
      )}
      {panel === "search" && <RulesDialog title="Tìm thử quy tắc" onClose={() => setPanel(null)}>
        <WritingRuleSearch />
      </RulesDialog>}
      {panel === "import" && <WritingRulesImport onClose={() => setPanel(null)} onApproved={() => {
        setPage(1);
        setReload((value) => value + 1);
      }} />}
    </section>
  );
}



