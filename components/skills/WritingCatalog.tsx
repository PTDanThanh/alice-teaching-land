"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { writingRequest } from "@/lib/writing/client-api";
import type { WritingLanguage, WritingLevel } from "@/lib/writing/types";

type Catalog = { topics: { id: string; title: string; language: WritingLanguage; level: WritingLevel }[]; pages: number };

export function WritingCatalog() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    writingRequest<Catalog>(`/api/skills/writing?page=${page}`, { signal: controller.signal }).then((data) => {
      setCatalog(data); setError("");
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [page]);

  if (error) return <p role="alert" className="text-rose-700">{error}</p>;
  if (!catalog) return <p role="status">Đang tải đề Writing…</p>;
  if (!catalog.topics.length) return <p>Chưa có đề Writing được xuất bản.</p>;

  return <>
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {catalog.topics.map((topic) => <li key={topic.id}>
        <Link href={`/skills/writing/${topic.id}`}
          className="block h-full rounded-2xl border border-slate-200 bg-white p-5 hover:border-violet-400 focus-visible:outline-violet-700">
          <span className="text-sm text-violet-700">{topic.language === "en" ? "Tiếng Anh" : "Tiếng Pháp"} · {topic.level}</span>
          <h2 className="mt-2 text-lg font-semibold">{topic.title}</h2>
        </Link>
      </li>)}
    </ul>
    {catalog.pages > 1 && <nav aria-label="Phân trang" className="flex items-center gap-4">
      <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={page <= 1}
        onClick={() => setPage(page - 1)}>Trước</button>
      <span>{page}/{catalog.pages}</span>
      <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={page >= catalog.pages}
        onClick={() => setPage(page + 1)}>Sau</button>
    </nav>}
  </>;
}
