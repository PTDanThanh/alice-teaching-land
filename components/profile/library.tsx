"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Bookmark } from "lucide-react";
import apiClient from "@/lib/http";
import type { Entry, Resource } from "@/lib/learning-library";
import type { SessionUser } from "@/lib/auth/session";

type Change = Resource & Pick<Entry, "list"> & Partial<Pick<Entry, "position" | "total" | "mode">>;
type Account = SessionUser | null | undefined;
const AccountContext = createContext<((user: Account) => void) | null>(null);
export const useAccountPublisher = () => useContext(AccountContext);
const LibraryContext = createContext<{
  user: Account;
  entries: Entry[];
  ready: boolean;
  failed: boolean;
  change: (item: Change, remove?: boolean) => void;
} | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Account>();
  const owner = user?.id;
  const [data, setData] = useState<{ owner: string; entries: Entry[]; failed?: boolean }>();
  const [notice, setNotice] = useState("");
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    apiClient.get("/api/me/library", { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.owner !== owner || !Array.isArray(data.entries)) {
        setData({ owner, entries: [], failed: true });
        return;
      }
      setData(data);
    }).catch(() => {
      if (!controller.signal.aborted) setData({ owner, entries: [], failed: true });
    });
    return () => controller.abort();
  }, [owner]);

  const ready = !!owner && data?.owner === owner && !data.failed;
  const change = useCallback((item: Change, remove = false) => {
    if (!ready || !owner) return;
    const entry = { position: 0, total: 0, mode: "", ...item, updatedAt: new Date().toISOString() };
    // Serialize changes so a slow response cannot overwrite a later sentence.
    queue.current = queue.current.then(async () => {
      await apiClient.request({ url: "/api/me/library", method: remove ? "DELETE" : "PUT", data: { ...entry, owner } });
      setData(previous => {
        if (!previous || previous.owner !== owner) return previous;
        const rest = previous.entries.filter(e => e.kind !== entry.kind || e.id !== entry.id || e.list !== entry.list);
        return { owner, entries: remove ? rest : [entry, ...rest] };
      });
    }).catch(() => setNotice("Chưa lưu được thay đổi. Vui lòng kiểm tra kết nối."));
  }, [owner, ready]);

  return <AccountContext.Provider value={setUser}>
    <LibraryContext.Provider value={{ user, ready, entries: ready ? data.entries : [], failed: !!owner && data?.owner === owner && !!data.failed, change }}>
      {children}
      {notice && <button role="alert" className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-slate-900 px-5 py-3 text-sm text-white" onClick={() => setNotice("")}>{notice} ×</button>}
    </LibraryContext.Provider>
  </AccountContext.Provider>;
}

export function useLibrary() {
  const value = useContext(LibraryContext);
  if (!value) throw new Error("Missing LibraryProvider");
  return value;
}

export function useProgress(kind: Resource["kind"], id: string, title: string, position = 0, total = 0, mode = "", completed = false) {
  const { change } = useLibrary();
  useEffect(() => {
    if (!id || !title || position < 0 || (!total && kind !== "flashcard" && kind !== "writing")) return;
    change({ kind, id, title, position, total, mode, list: "progress" }, completed);
  }, [change, kind, id, title, position, total, mode, completed]);
}

export function SaveButton({ item, compact = false }: { item: Resource; compact?: boolean }) {
  const router = useRouter();
  const { user, entries, change, ready, failed } = useLibrary();
  const saved = entries.some(e => e.list === "saved" && e.kind === item.kind && e.id === item.id);
  const label = saved ? "Bỏ lưu" : "Lưu";
  return <button type="button" aria-pressed={saved} aria-label={label + " " + item.title}
    disabled={user === undefined || (!!user && !ready)}
    title={failed ? "Không tải được mục đã lưu" : user ? label : "Đăng nhập để lưu"}
    onClick={() => {
      if (!user) { router.push("/login"); return; }
      change({ ...item, list: "saved" }, saved);
    }}
    className={compact ? "shrink-0 text-slate-400 hover:text-violet-600 aria-pressed:text-violet-600" : "inline-flex ml-auto shrink-0 items-center gap-2 rounded-full border border-violet-200 bg-white px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50"}>
    <Bookmark className={saved ? "size-5 fill-current" : "size-5"} />
    {!compact && (saved ? "Đã lưu" : "Lưu")}
  </button>;
}
