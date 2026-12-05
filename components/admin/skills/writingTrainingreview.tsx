"use client";

import { useState } from "react";
import { writingRequest } from "@/lib/writing/client-api";
import { importedRuleId, type ImportedTopic } from "@/lib/writing/import-types";
import type { WritingRuleView } from "@/lib/writing/rule-types";

const categoryLabels = {
  spelling: "Chính tả", grammar: "Ngữ pháp", sentence_structure: "Cấu trúc câu",
  vocabulary: "Từ vựng", style: "Phong cách", expression: "Cách diễn đạt",
};

export function WritingTrainingReview({ topicId, training, approved }: { topicId: string; training: ImportedTopic; approved: WritingRuleView[] }) {
  const [notes, setNotes] = useState(training.notes);
  const [selected, setSelected] = useState<number[]>([]);
  const [messages, setMessages] = useState<Record<number, { approved: boolean; text: string }>>({});
  const [busy, setBusy] = useState(false);

  async function approve() {
    if (busy || !selected.length) return;
    setBusy(true);
    for (const note of notes.filter(({ index }) => selected.includes(index))) {
      if (!note.corrected || note.kind === "strength" || note.category === "expression") continue;
      try {
        await writingRequest(`/api/admin/skills/writing/${topicId}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          data: JSON.stringify({ index: note.index, explanation: note.explanation }),
        });
        setMessages((current) => ({ ...current, [note.index]: { approved: true, text: "Đã duyệt và lưu embedding." } }));
        setSelected((current) => current.filter((index) => index !== note.index));
      } catch (error) {
        setMessages((current) => ({ ...current, [note.index]: { approved: false, text: (error as Error).message } }));
      }
    }
    setBusy(false);
  }

  return <details className="rounded-xl border border-slate-200 p-4">
    <summary className="cursor-pointer font-semibold">Duyệt học liệu từ tệp</summary>
    <details className="mt-3">
      <summary className="cursor-pointer text-sm">Xem bài gốc và nhận xét trong Word</summary>
      <div className="mt-2 space-y-2 whitespace-pre-wrap text-sm text-slate-700">
        <p>{training.original}</p>
        {training.annotated && <p>{training.annotated}</p>}
        {training.rubricNotes.map((note, index) => <p key={index}>{note}</p>)}
      </div>
    </details>
    <fieldset disabled={busy} className="mt-3 space-y-3">
      {notes.map((note) => {
        const status = messages[note.index];
        const approvedRule = approved.find(({ id }) => id === importedRuleId(training.language, topicId, note.index));
        const selectable = note.kind !== "strength" && note.category !== "expression" && Boolean(note.corrected) && !status?.approved && !approvedRule;
        return <div key={note.index} className="space-y-2 rounded-lg border border-slate-200 p-3">
          <div className="flex gap-2 text-sm font-medium">
            {selectable && <input type="checkbox" checked={selected.includes(note.index)}
              aria-label={`Chọn nhận xét ${note.index}`}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelected((current) => checked ? [...current, note.index] : current.filter((index) => index !== note.index));
              }} />}
            <span>{note.original}{note.corrected && ` → ${note.corrected}`} · {note.kind === "strength" ? "Điểm mạnh" : categoryLabels[note.category]}</span>
          </div>
          {selectable
            ? <label className="block text-sm">Giải thích
                <textarea className="mt-1 block w-full rounded-lg border p-2" maxLength={2000} value={note.explanation}
                  onChange={(event) => setNotes((current) => current.map((item) =>
                    item.index === note.index ? { ...item, explanation: event.target.value } : item))} />
              </label>
            : <p className="text-sm">{approvedRule?.ruleVi ?? note.explanation}</p>}
          {!status && approvedRule && <p className="text-sm text-emerald-700">Đã duyệt</p>}
          {status && <p className={status.approved ? "text-sm text-emerald-700" : "text-sm text-rose-700"}>{status.text}</p>}
        </div>;
      })}
      <button type="button" disabled={!selected.length} onClick={() => void approve()}
        className="rounded-xl bg-violet-700 px-4 py-2 font-medium text-white disabled:opacity-50">
        {busy ? "Đang duyệt…" : `Duyệt ${selected.length} mục đã chọn`}
      </button>
    </fieldset>
  </details>;
}

