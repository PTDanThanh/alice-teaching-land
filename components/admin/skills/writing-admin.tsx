"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { writingRequest } from "@/lib/writing/client-api";
import type { AdminWritingTopic, ImportedTopic } from "@/lib/writing/import-types";
import type { WritingRuleView } from "@/lib/writing/rule-types";
import { WRITING_LEVELS, type WritingFeedback, type WritingLanguage, type WritingLevel } from "@/lib/writing/types";
import { WritingTrainingReview } from "./writingTrainingreview";

const endpoint = "/api/admin/skills/writing";
const input = "block w-full rounded-xl border border-slate-300 p-3";
const primary = "rounded-xl bg-violet-700 px-4 py-2 font-medium text-white disabled:opacity-50";
const button = "rounded-xl border border-slate-300 px-4 py-2 disabled:opacity-50";
const blankTopic = {
  title: "",
  language: "en" as WritingLanguage,
  level: "A1" as WritingLevel,
  instructions: "",
  sample: "",
};

type TopicSummary = Pick<AdminWritingTopic, "id" | "title" | "language" | "level" | "status" | "readers" | "submissions">;
type Topic = Omit<AdminWritingTopic, "readers" | "submissions">;
type TopicPage = { topics: TopicSummary[]; pages: number };
type Detail = {
  topic: Topic;
  pages: number;
  approved: WritingRuleView[];
  submissions: {
    id: string; text: string; submittedAt: string; promptVersion: number; assessmentStatus?: string; feedback: WritingFeedback[];
  }[];
};

function WritingUpload({ onSave }: { onSave: () => void }) {
  const [file, setFile] = useState<File>();
  const [language, setLanguage] = useState<WritingLanguage>("en");
  const [preview, setPreview] = useState<ImportedTopic[]>();
  const [processing, setProcessing] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function upload(save: boolean) {
    if (!file || processing) return;
    setProcessing(true);
    setError("");
    setNotice("");
    try {
      const url = `${endpoint}/import?language=${language}&mode=${save ? "save" : "preview"}`;
      const request = {
        method: "POST",
        headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
        data: file,
      };
      if (save) {
        const { saved } = await writingRequest<{ saved: { created: boolean }[] }>(url, request);
        const created = saved.filter(({ created }) => created).length;
        setNotice(`Đã lưu ${created} đề nháp. ${saved.length - created ? `${saved.length - created} đề đã có.` : ""}`);
        setPreview(undefined);
        onSave();
      } else {
        setPreview((await writingRequest<{ topics: ImportedTopic[] }>(url, request)).topics);
      }
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setProcessing(false);
    }
  }

  return (
    <section id="writing-upload" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-semibold">Nhập đề và học liệu</h2>
      <form onSubmit={(event) => { event.preventDefault(); void upload(false); }}>
        <fieldset disabled={processing} className="flex flex-wrap items-end gap-3">
          <label className="text-sm">Tệp Word
            <input type="file" accept=".docx" required className={input} onChange={(event) => {
              setFile(event.target.files?.[0]); setPreview(undefined); setNotice(""); setError("");
            }} />
          </label>
          <label className="text-sm">Ngôn ngữ
            <select className={input} value={language} onChange={(event) => {
              setLanguage(event.target.value === "fr" ? "fr" : "en"); setPreview(undefined); setNotice("");
            }}>
              <option value="en">Tiếng Anh</option><option value="fr">Tiếng Pháp</option>
            </select>
          </label>
          <button className={button} disabled={!file} type="submit">Xem trước</button>
        </fieldset>
      </form>
      {processing && <p role="status">Đang xử lý tệp…</p>}
      {notice && <p role="status" className="text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      {preview && <div className="space-y-3">
        <p className="text-sm text-slate-600">{preview.length} đề được nhận diện. Lưu bản nháp để chỉnh, duyệt học liệu và xuất bản.</p>
        {preview.map((topic) => <details key={`${topic.level}:${topic.title}`} className="rounded-xl border p-3">
          <summary className="cursor-pointer font-medium">{topic.level} · {topic.title} · {topic.notes.length} nhận xét</summary>
          <p className="mt-3 font-medium">{topic.instructions}</p>
          <p className="mt-2 whitespace-pre-wrap">{topic.sample}</p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{topic.notes.map((note) => <li key={note.index}>
            {note.original}{note.corrected && ` → ${note.corrected}`} · {note.explanation}
          </li>)}</ul>
        </details>)}
        <button type="button" className={primary} disabled={processing} onClick={() => void upload(true)}>Lưu đề nháp</button>
      </div>}
    </section>
  );
}

function CreateTopicDialog({ onCreated }: { onCreated: (id: string) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState(blankTopic);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");

    try {
      const { topic } = await writingRequest<{ topic: Topic }>(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        data: {
          title: form.title,
          language: form.language,
          level: form.level,
          instructions: form.instructions,
          sample: form.sample,
        },
      });
      setForm(blankTopic);
      dialogRef.current?.close();
      onCreated(topic.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Không tạo được đề Writing. Hãy thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return <>
    <button type="button" className={primary} onClick={() => {
      setError("");
      dialogRef.current?.showModal();
    }}>
      + Thêm đề luyện
    </button>
    <dialog
      ref={dialogRef}
      aria-labelledby="create-writing-topic-title"
      onCancel={(event) => {
        if (saving) event.preventDefault();
      }}
      className="fixed inset-0 m-auto max-h-[90vh] w-[min(42rem,calc(100%-2rem))] overflow-y-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/50"
    >
      <form onSubmit={create} className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="create-writing-topic-title" className="text-xl font-semibold">Thêm đề luyện</h2>
            <p className="mt-1 text-sm text-slate-600">Đề mới sẽ được lưu ở trạng thái nháp.</p>
          </div>
          <button type="button" className={button} disabled={saving} onClick={() => dialogRef.current?.close()}>
            Đóng
          </button>
        </div>
        <fieldset disabled={saving} className="space-y-3">
          <label className="block text-sm font-medium">Tên đề
            <input required maxLength={180} className={input} value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">Ngôn ngữ
              <select className={input} value={form.language}
                onChange={(event) => setForm({ ...form, language: event.target.value as WritingLanguage })}>
                <option value="en">Tiếng Anh</option>
                <option value="fr">Tiếng Pháp</option>
              </select>
            </label>
            <label className="block text-sm font-medium">Trình độ
              <select className={input} value={form.level}
                onChange={(event) => setForm({ ...form, level: event.target.value as WritingLevel })}>
                {WRITING_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-sm font-medium">Yêu cầu đề bài
            <textarea required maxLength={4000} rows={5} className={input} value={form.instructions}
              onChange={(event) => setForm({ ...form, instructions: event.target.value })} />
          </label>
          <label className="block text-sm font-medium">Bài mẫu <span className="font-normal text-slate-500">(tùy chọn)</span>
            <textarea maxLength={6000} rows={5} className={input} value={form.sample}
              onChange={(event) => setForm({ ...form, sample: event.target.value })} />
          </label>
        </fieldset>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={button} disabled={saving} onClick={() => dialogRef.current?.close()}>
            Hủy
          </button>
          <button type="submit" className={primary} disabled={saving}>
            {saving ? "Đang lưu…" : "Lưu nháp"}
          </button>
        </div>
      </form>
    </dialog>
  </>;
}

function TopicDetails({ id, onSave }: { id: string; onSave: () => void }) {
  const [topic, setTopic] = useState<Topic>();
  const [detail, setDetail] = useState<Detail>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    writingRequest<Detail>(`${endpoint}/${id}?page=${page}`, { signal: controller.signal }).then((data) => {
      setDetail(data);
      setTopic((current) => current ?? data.topic);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [id, page]);

  async function save(event: FormEvent<HTMLFormElement>, status: Topic["status"]) {
    event.preventDefault();
    if (!topic || saving) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const { title, instructions, sample, version } = topic;
      const result = await writingRequest<{ topic: Topic }>(`${endpoint}/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        data: JSON.stringify({ title, instructions, sample, version, status }),
      });
      setTopic(result.topic);
      setNotice(status === "draft" ? "Đã lưu bản nháp." : "Đã xuất bản đề.");
      onSave();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return <section className="space-y-5 rounded-2xl border border-violet-200 bg-white p-5">
    <h2 className="text-lg font-semibold">{topic?.title ?? "Chi tiết đề"}</h2>
    {loading && <p role="status">Đang tải dữ liệu…</p>}
    {error && <p role="alert" className="text-rose-700">{error}</p>}
    {notice && <p role="status" className="text-emerald-700">{notice}</p>}
    {topic && <>
      <form onSubmit={(event) => {
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        void save(event, submitter?.getAttribute("value") === "published" ? "published" : "draft");
      }}>
        <fieldset disabled={saving} className="space-y-3">
          <label className="block">Tên đề <input required className={input} maxLength={180} value={topic.title}
            onChange={(event) => setTopic({ ...topic, title: event.target.value })} /></label>
          <label className="block">Đề bài <textarea required className={input} maxLength={4000} value={topic.instructions}
            onChange={(event) => setTopic({ ...topic, instructions: event.target.value })} /></label>
          <label className="block">Bài mẫu <textarea rows={5} className={input} maxLength={6000} value={topic.sample ?? ""}
            onChange={(event) => setTopic({ ...topic, sample: event.target.value })} /></label>
          <div className="flex flex-wrap gap-2">
            <button className={primary} type="submit" value={topic.status}>
              {saving ? "Đang lưu…" : topic.status === "draft" ? "Lưu bản nháp" : "Lưu thay đổi"}
            </button>
            <button className={button} type="submit" value={topic.status === "draft" ? "published" : "draft"}>
              {topic.status === "draft" ? "Xuất bản đề" : "Gỡ xuất bản"}
            </button>
          </div>
        </fieldset>
      </form>
      {topic.training && detail && <WritingTrainingReview topicId={id} training={topic.training} approved={detail.approved} />}
    </>}
    <div className="space-y-3">
      <h3 className="font-semibold">Bài học viên đã nộp</h3>
      {detail && !detail.submissions.length && <p className="text-sm text-slate-600">Chưa có bài nộp.</p>}
      {detail?.submissions.map((item) => (
        <details key={item.id} className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {new Date(item.submittedAt).toLocaleString("vi-VN")} · Đề v{item.promptVersion} · {
              item.assessmentStatus === "failed" ? "AI chưa phản hồi" :
                item.assessmentStatus === "processing" ? "Đang kiểm tra" : "Đã kiểm tra"
            }
          </summary>
          <p className="mt-3 whitespace-pre-wrap">{item.text}</p>
          <ul className="mt-2 space-y-1 text-sm text-slate-700">
            {item.feedback.map((feedback) => <li key={feedback.id}>{feedback.explanationVi}</li>)}
          </ul>
        </details>
      ))}
      {!!detail && detail.pages > 1 && <Pagination page={page} pages={detail.pages} change={(next) => {
        setLoading(true); setPage(next);
      }} />}
    </div>
  </section>;
}

function Pagination({ page, pages, change }: { page: number; pages: number; change: (page: number) => void }) {
  return <nav aria-label="Phân trang" className="flex items-center gap-3">
    <button className={button} type="button" disabled={page <= 1} onClick={() => change(page - 1)}>Trước</button>
    <span>{page}/{pages}</span>
    <button className={button} type="button" disabled={page >= pages} onClick={() => change(page + 1)}>Sau</button>
  </nav>;
}

export function WritingAdmin() {
  const searchParams = useSearchParams();
  const [list, setList] = useState<TopicPage>();
  const [active, setActive] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const reload = () => setRefresh((current) => current + 1);
  const importingWord = searchParams.get("import") === "word";

  useEffect(() => {
    const controller = new AbortController();
    writingRequest<TopicPage>(`${endpoint}?page=${page}`, { signal: controller.signal }).then((data) => {
      setList(data); setError("");
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [page, refresh]);

  if (importingWord) {
    return <div className="space-y-4 text-slate-900">
      <Link className="inline-block font-medium text-violet-700 hover:underline" href="/admin/skills?tab=writing">
        ← Quay lại danh sách Writing
      </Link>
      <WritingUpload onSave={() => { setPage(1); reload(); }} />
    </div>;
  }

  return <div className="space-y-5 text-slate-900">
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Đề Writing</h2>
        <CreateTopicDialog onCreated={(id) => {
          setPage(1);
          setActive(id);
          reload();
        }} />
      </div>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      {!list && !error && <p role="status">Đang tải danh sách…</p>}
      {list && (list.topics.length ? <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead className="border-b"><tr>{["Đề bài", "Ngôn ngữ", "Trình độ", "Trạng thái", "Học viên đã mở", "Bài nộp"].map((label) => (
            <th key={label} scope="col" className="px-3 py-2 font-medium">{label}</th>
          ))}</tr></thead>
          <tbody>{list.topics.map((topic) => <tr key={topic.id} className="border-b border-slate-100">
            <td className="px-3 py-3"><button type="button" className="font-semibold text-violet-700 hover:underline"
              aria-expanded={active === topic.id} onClick={() => setActive(active === topic.id ? "" : topic.id)}>
              {topic.title}
            </button></td>
            <td className="px-3">{topic.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"}</td>
            <td className="px-3">{topic.level}</td>
            <td className="px-3">{topic.status === "published" ? "Đã xuất bản" : "Bản nháp"}</td>
            <td className="px-3 tabular-nums">{topic.readers}</td><td className="px-3 tabular-nums">{topic.submissions}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="text-sm text-slate-600">Chưa có đề Writing.</p>)}
      {!!list && list.pages > 1 && <Pagination page={page} pages={list.pages} change={setPage} />}
    </section>
    {active && <TopicDetails key={active} id={active} onSave={reload} />}
  </div>;
}
