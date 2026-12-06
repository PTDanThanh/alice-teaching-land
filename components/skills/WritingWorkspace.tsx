"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { writingRequest } from "@/lib/writing/client-api";
import { useWritingDraft, type SavedWritingDraft } from "@/src/models/writing/use-draft";
import type { WritingFeedback, WritingPromptSnapshot } from "@/lib/writing/types";
import ActivityEditor from "@/components/admin/activities/activity-editor";

type Prompt = Pick<WritingPromptSnapshot, "title" | "instructions" | "language" | "level" | "version" | "wordLimit"> & {
  sample?: string;
};
type Revision = {
  id: string;
  text: string;
  contentHtml?: string;
  feedback: WritingFeedback[];
  assessmentStatus?: "processing" | "completed" | "failed";
};

const category = {
  grammar: "Ngữ pháp", spelling: "Chính tả", sentence_structure: "Cấu trúc câu", vocabulary: "Từ vựng",
};

function htmlToText(html: string) {
  const container = document.createElement("div");
  container.innerHTML = html;
  return (container.innerText || container.textContent || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r/g, "")
    .trim();
}

function logWritingClient(event: string, metadata: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") {
    console.info(`[Writing Client] ${event}`, metadata);
  }
}

function FeedbackList({ feedback, revisionId, assessmentStatus }: {
  feedback: WritingFeedback[];
  revisionId: string;
  assessmentStatus: string;
}) {
  useEffect(() => {
    logWritingClient("Feedback Render", {
      revisionId,
      requestId: revisionId,
      assessmentStatus,
      feedbackCount: feedback.length,
    });
  }, [assessmentStatus, feedback.length, revisionId]);

  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5" aria-label="Phản hồi AI">
    <h2 className="font-semibold">Nhận xét bài viết</h2>
    {!feedback.length && <p className="text-slate-600">Chưa có nhận xét AI cho lần kiểm tra này.</p>}
    <ul className="space-y-3">{feedback.map((item) => {
      const label = item.kind === "language_error" ? category[item.category]
        : item.kind === "prompt_requirement" ? "Yêu cầu đề bài" : "Gợi ý phong cách";
      const verificationLabel = item.kind === "language_error"
        ? item.verificationStatus === "verified" ? "Đã xác minh"
          : item.verificationStatus === "unverified" ? "Chưa được xác minh"
            : item.verificationStatus === "unsafe" ? "Phạm vi sửa không an toàn" : undefined
        : undefined;
      return <li key={item.id} className="rounded-xl border border-slate-200 p-4">
        <p className="text-sm font-semibold text-violet-700">{label}</p>
        {verificationLabel && <p className={`mt-1 text-xs font-medium ${item.kind === "language_error" && item.verificationStatus === "unsafe" ? "text-red-700" : "text-amber-700"}`}>
          {verificationLabel}
          {item.kind === "language_error" && item.verificationStatus === "unsafe" && " — hãy xem lại thủ công."}
        </p>}
        {"anchor" in item && item.anchor && <p className="mt-1 font-medium">
          {item.anchor.quote}{!("verificationStatus" in item && item.verificationStatus === "unsafe") &&
            item.replacement !== undefined && (item.replacement ? ` → ${item.replacement}` : " → Bỏ cụm này")}
        </p>}
        <p className="mt-1">{item.explanationVi}</p>
        {"suggestionVi" in item && <p className="mt-1 text-slate-700">{item.suggestionVi}</p>}
      </li>;
    })}</ul>
  </section>;
}

export function WritingWorkspace({ id }: { id: string }) {
  return <WritingWorkspaceSession key={id} id={id} />;
}

function WritingWorkspaceSession({ id }: { id: string }) {
  const [prompt, setPrompt] = useState<Prompt>();
  const { text, contentHtml, status: draftStatus, error: draftError, restore, edit, save, hasUnsavedDraft } = useWritingDraft(id);
  const [revision, setRevision] = useState<Revision | null>(null);
  const [requestId, setRequestId] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    logWritingClient("State", {
      revisionId: revision?.id,
      requestId,
      assessmentStatus: revision?.assessmentStatus,
      feedbackCount: revision?.feedback?.length,
      busy,
    });
  }, [busy, requestId, revision]);

  useEffect(() => {
    const controller = new AbortController();
    writingRequest<{ prompt: Prompt; latest: Revision | null; draft?: SavedWritingDraft | null }>(`/api/skills/writing/${id}`, {
      method: "POST", signal: controller.signal,
    }).then(({ prompt, latest, draft }) => {
      if (controller.signal.aborted) return;
      setPrompt(prompt);
      restore(draft, latest?.text ?? "", latest?.contentHtml);
      if (!latest || (draft && draft.text !== latest.text)) return;
      setRequestId(latest.id);
      setRevision(latest);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [id, restore]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt || busy || !text.trim() || text.length > 6000) return;
    const requestKey = requestId ?? crypto.randomUUID();
    setRequestId(requestKey);
    setError("");
    setBusy(true);
    void save();
    try {
      const result = await writingRequest<{ revision: Revision }>(`/api/skills/writing/${id}/submissions`, {
        method: "POST",
        data: { text, contentHtml, requestId: requestKey, version: prompt.version },
      });
      logWritingClient("Response", {
        revisionId: result.revision?.id,
        requestId: requestKey,
        assessmentStatus: result.revision?.assessmentStatus,
        feedbackCount: result.revision?.feedback?.length,
      });

      setRevision(result.revision);
    } catch (error) {
      logWritingClient("Request Failed", {
        revisionId: requestKey,
        requestId: requestKey,
        busy: true,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!prompt) return error ? <p role="alert" className="text-rose-700">{error}</p> : <p role="status">Đang tải đề bài…</p>;
  const words = Array.from(new Intl.Segmenter(prompt.language, { granularity: "word" }).segment(text))
    .filter(({ isWordLike }) => isWordLike).length;

  return <div className="mx-auto max-w-7xl p-4 space-y-5">
    <Link className="text-sm font-medium text-violet-700 hover:underline" href="/skills/writing"
      onNavigate={(event) => {
        if (hasUnsavedDraft()) {
          event.preventDefault();
          void save();
        }
      }}>← Danh sách đề</Link>
    <header className="mt-4 space-y-2">
      <p className="whitespace-pre-wrap text-slate-700">{prompt.instructions}</p>
      {prompt.wordLimit && <p className="text-sm text-slate-600">{prompt.wordLimit.min}–{prompt.wordLimit.max} từ</p>}
    </header>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="mx-auto max-w-3xl p-4 space-y-5">
        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          <label id="writing-response-label" className="font-semibold">Bài viết của bạn</label>
          <div aria-labelledby="writing-response-label">
            <ActivityEditor
              ariaLabel="Bài viết của bạn"
              readOnly={busy}
              value={contentHtml}
              sourceText={text}
              feedback={revision?.feedback ?? []}
              onChange={(html) => {
                const nextText = htmlToText(html);
                const textChanged = nextText !== text;
                const previousFeedbackCount = revision?.feedback.length ?? 0;
                logWritingClient("Editor Change", {
                  revisionId: revision?.id,
                  requestId,
                  textChanged,
                  busy,
                  readOnly: busy,
                  previousFeedbackCount,
                  nextFeedbackCount: textChanged ? 0 : previousFeedbackCount,
                });
                if (busy) return;
                edit({ text: nextText, contentHtml: html });
                if (textChanged) {
                  setRequestId(undefined);
                  setRevision(null);
                  setError("");
                }
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="submit" disabled={busy || !text.trim() || text.length > 6000 || (revision?.text === text && (!revision.assessmentStatus || revision.assessmentStatus === "completed"))}
              className="rounded-xl bg-violet-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
              {busy ? "Đang kiểm tra…" : "Kiểm tra bài"}
            </button>
            <span className="text-sm tabular-nums text-slate-600">{words} từ</span>
          </div>
          {text.length > 6000 && <p role="alert" className="text-sm text-rose-700">Bài viết tối đa 6.000 ký tự.</p>}
          {draftStatus === "pending" || draftStatus === "saving" ? <p role="status" className="text-sm text-slate-600">Đang lưu bản nháp…</p> : null}
          {draftStatus === "saved" && <p role="status" className="text-sm text-slate-600">Đã lưu bản nháp</p>}
          {draftError && <div className="flex flex-wrap items-center gap-2 text-sm text-rose-700">
            <p role="alert">{draftError}</p>
            <button type="button" className="underline" onClick={() => void save()}>Thử lưu lại</button>
          </div>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          {!error && busy && <p role="status" className="sr-only">AI đang kiểm tra bài.</p>}
        </form>
        {revision && (!revision.assessmentStatus || revision.assessmentStatus === "completed") &&
          <FeedbackList feedback={revision.feedback} revisionId={revision.id} assessmentStatus={revision.assessmentStatus ?? "completed"} />}
        {revision?.assessmentStatus === "processing" && <p role="status">AI đang kiểm tra bài.</p>}
        {revision?.assessmentStatus === "failed" && <p role="alert">Chưa kiểm tra được bài.</p>}
      </div>
      <aside className="rounded-2xl border border-violet-200 bg-violet-50 p-5">
        <h2 className="mb-3 text-lg font-semibold">Bài mẫu tham khảo</h2>
        <p className="whitespace-pre-wrap leading-7 text-slate-800">{prompt.sample || "Đề này chưa có bài mẫu."}</p>
      </aside>
    </div>
  </div>;
}



