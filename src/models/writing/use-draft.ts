"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { writingRequest } from "@/lib/writing/client-api";

type WritingDraftContent = { text: string; contentHtml: string };
export type SavedWritingDraft = WritingDraftContent & { revision: number };

function hasChanges(current: WritingDraftContent, saved: WritingDraftContent) {
  return current.text !== saved.text || current.contentHtml !== saved.contentHtml;
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function textAsHtml(text: string) {
  return `<p>${escapeHtml(text).replace(/\r?\n/g, "<br>") || "<br>"}</p>`;
}

export function useWritingDraft(promptId: string) {
  const [content, setContent] = useState<WritingDraftContent>({ text: "", contentHtml: "<p></p>" });
  const [status, setStatus] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  const current = useRef<WritingDraftContent>({ text: "", contentHtml: "<p></p>" });
  const saved = useRef<SavedWritingDraft>({ text: "", contentHtml: "<p></p>", revision: 0 });
  const pending = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const restore = useCallback((draft: SavedWritingDraft | null | undefined, fallback: string, fallbackHtml?: string) => {
    const text = draft?.text ?? fallback;
    const contentHtml = draft?.contentHtml || (draft ? textAsHtml(text) : fallbackHtml || textAsHtml(text));
    saved.current = { text, contentHtml, revision: draft?.revision ?? 0 };
    current.current = { text, contentHtml };
    setContent({ text, contentHtml });
    setStatus(draft ? "saved" : "idle");
  }, []);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    if (pending.current) return pending.current;
    if (!hasChanges(current.current, saved.current)) return;
    setStatus("saving");
    setError("");
    const operation = async () => {
      try {
        while (hasChanges(current.current, saved.current)) {
          const value = { ...current.current };
          const { revision } = await writingRequest<{ revision: number }>(`/api/skills/writing/${promptId}/draft`, {
            method: "PUT", data: { ...value, revision: saved.current.revision },
          });
          saved.current = { ...value, revision };
        }
        setStatus("saved");
      } catch (error) {
        setStatus("error");
        setError(error instanceof Error ? error.message : "Chưa lưu được bản nháp.");
      } finally {
        pending.current = null;
      }
    };
    pending.current = operation();
    return pending.current;
  }, [promptId]);

  const edit = useCallback((value: WritingDraftContent) => {
    current.current = value;
    setContent(value);
    if (!pending.current) setStatus(hasChanges(current.current, saved.current) ? "pending" : "saved");
    setError("");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save(); }, 650);
  }, [save]);

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (!hasChanges(current.current, saved.current) && !pending.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      clearTimeout(timer.current);
    };
  }, []);

  const hasUnsavedDraft = () => hasChanges(current.current, saved.current) || pending.current !== null;

  return { ...content, status, error, restore, edit, save, hasUnsavedDraft };
}



