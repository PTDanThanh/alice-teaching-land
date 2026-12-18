"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { splitReadingSentences } from "@/lib/reading/sentences";

type Props = {
  materialId: string;
  chapterId: string;
  text: string;
  version?: number;
  dirty: boolean;
};

export function ChapterSpeech({
  materialId,
  chapterId,
  text,
  version,
  dirty,
}: Props) {
  const sentences = useMemo(() => splitReadingSentences(text), [text]);

  const [urls, setUrls] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => active.current?.abort();
  }, []);

  async function generate() {
    if (active.current || dirty || version === undefined) return;

    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    let position = 0;

    try {
      for (const sentence of sentences) {
        position += 1;
        setMessage(`Đang chuẩn bị câu ${position}/${sentences.length}…`);

        const response = await fetch(
          `/api/admin/skills/reading/${encodeURIComponent(materialId)}/sentence-audio`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chapterId,
              version,
              sentenceId: sentence.id,
            }),
            signal: controller.signal,
          },
        );

        const result = await response.json();

        if (!response.ok || typeof result.url !== "string") {
          throw new Error(result.error ?? "Máy chủ chưa trả về audio.");
        }

        if (controller.signal.aborted) return;

        setUrls((previous) => ({
          ...previous,
          [sentence.id]: result.url,
        }));
      }

      setMessage(`Đã chuẩn bị audio cho ${sentences.length} câu.`);
    } catch (error) {
      if (!controller.signal.aborted) {
        const reason = error instanceof Error ? error.message : "Hãy thử lại.";
        setMessage(`Câu ${position}: ${reason}`);
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <details>
        <summary className="cursor-pointer font-medium">
          Xem {sentences.length} câu
        </summary>

        <ol className="mt-2 list-decimal space-y-3 pl-6">
          {sentences.map((sentence, index) => (
            <li key={sentence.id}>
              <p>{sentence.text}</p>
              {urls[sentence.id] && !dirty && (
                <audio
                  controls
                  preload="none"
                  src={urls[sentence.id]}
                  aria-label={`Nghe câu ${index + 1}`}
                  className="mt-2 w-full max-w-md"
                />
              )}
            </li>
          ))}
        </ol>
      </details>

      <button
        type="button"
        disabled={dirty || version === undefined || busy || !sentences.length}
        onClick={() => void generate()}
        className="rounded-xl bg-violet-700 px-4 py-2 text-white disabled:opacity-50"
      >
        {busy ? "Đang tạo audio…" : "Tạo audio từng câu"}
      </button>

      <p role="status" className="text-sm text-slate-600">
        {dirty || version === undefined
          ? "Lưu bản nháp trước khi tạo audio."
          : message}
      </p>
    </section>
  );
}