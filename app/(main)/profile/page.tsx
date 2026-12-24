"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight, Bookmark, BookOpen, CirclePlay, FileText, Headphones,
  Layers3, Mic, PenLine, Search, UserRound, X,
} from "lucide-react";
import { useLibrary } from "@/components/profile/library";
import { labels, libraryHref, modeLabels, type Entry } from "@/lib/learning-library";

const icons = {
  material: FileText, reading: BookOpen, writing: PenLine,
  listening: Headphones, speaking: Mic, flashcard: Layers3,
};
const tabs = [
  { id: "progress", label: "Học tiếp", icon: CirclePlay },
  { id: "saved", label: "Đã lưu", icon: Bookmark },
] as const;
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-[#5143EF] px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700";
const formatDate = (date: string) => new Date(date).toLocaleDateString("vi-VN");

function detail(entry: Entry) {
  if (entry.list === "saved") return "Đã lưu ngày " + formatDate(entry.updatedAt);
  if (entry.kind === "flashcard") return modeLabels[entry.mode] ?? "Ôn tập";
  if (entry.kind === "writing") return "Bản nháp";
  const unit = entry.kind === "reading" ? "Chương" : entry.mode === "transcript" ? "Transcript · Câu" : "Câu";
  return entry.total ? `${unit} ${entry.position + 1}/${entry.total}` : "Đã mở";
}

export default function ProfilePage() {
  const { user, ready, entries, failed, change } = useLibrary();
  const [list, setList] = useState<Entry["list"]>("progress");
  const [query, setQuery] = useState("");

  if (user === undefined || (user && !ready && !failed)) {
    return <p role="status" className="min-h-96 py-28 text-center text-slate-500">Đang tải trang cá nhân…</p>;
  }
  if (!user || failed) {
    return <section className="mx-auto my-20 max-w-lg rounded-3xl bg-violet-50 p-10 text-center">
      <UserRound className="mx-auto size-9 text-violet-600" />
      <h1 className="mt-4 text-2xl font-bold">Trang cá nhân</h1>
      <p className="my-5 text-slate-600">{failed ? "Chưa tải được thư viện của bạn." : "Đăng nhập để xem các mục đã lưu và học tiếp từ lần trước."}</p>
      {failed ? <button className={primary} onClick={() => window.location.reload()}>Thử lại</button> : <Link className={primary} href="/login">Đăng nhập <ArrowRight size={16} /></Link>}
    </section>;
  }

  const initials = user.fullName.trim().split(/\s+/).slice(-2).map(word => word[0]).join("").toUpperCase();
  const items = entries.filter(entry => entry.list === list);
  const visible = items.filter(entry => (entry.title + " " + labels[entry.kind]).toLowerCase().includes(query.trim().toLowerCase()));
  const minutes = Math.floor(user.totalTimeOnSiteSeconds / 60);
  const saved = list === "saved";
  const progressById = new Map(entries.filter(e => e.list === "progress").map(e => [e.kind + ":" + e.id, e]));
  return (
    <div className="min-h-[70vh] bg-[#fafaff] px-4 py-8 text-slate-900 sm:px-6 lg:py-12">
      <div className="mx-auto max-w-6xl">
        <header className="relative flex items-center gap-5 overflow-hidden rounded-3xl border border-violet-100 bg-linear-to-r from-[#eee8ff] via-[#f5f2ff] to-[#e4efff] p-6 sm:p-9">
          <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full border-4 border-white bg-indigo-600 text-xl font-bold text-white shadow-md sm:size-20 sm:text-2xl">{initials}</span>
          <div className="relative min-w-0 sm:pr-36">
            <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">Trang cá nhân</p>
            <h1 className="mt-1 break-words text-2xl font-extrabold sm:text-3xl">{user.fullName}</h1>
            <p className="mt-1 break-all text-sm text-slate-600">{user.email}</p>
          </div>
          <Image src="/images/roadmap/rabbit.png" width={120} height={120} alt="" className="absolute right-10 hidden max-h-32 object-contain sm:block" />
        </header>
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-label="Thư viện cá nhân" className="min-w-0 rounded-3xl border border-violet-100 bg-white p-4 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap rounded-2xl bg-violet-50 p-1">
                {tabs.map(({ id, label, icon: Icon }) => (
                  <button key={id} aria-pressed={list === id} onClick={() => { setList(id); setQuery(""); }}
                    className="flex items-center gap-1.5 rounded-xl px-2 py-2.5 sm:px-3 text-sm font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm">
                    <Icon size={17} />{label}
                    <span className="text-xs tabular-nums">{entries.filter(e => e.list === id).length}</span>
                  </button>
                ))}
              </div>
              <label className="flex w-full items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus-within:ring-2 focus-within:ring-violet-300 sm:w-56">
                <Search className="size-4 shrink-0 text-slate-400" />
                <input type="search" aria-label="Tìm trong danh sách" placeholder="Tìm trong danh sách" value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 outline-none" />
              </label>
            </div>
            <ul className="mt-4 divide-y divide-slate-100">
              {visible.map(entry => {
                const Icon = icons[entry.kind];
                const progress = progressById.get(entry.kind + ":" + entry.id);
                const action = saved ? "Bỏ lưu" : "Bỏ khỏi danh sách học tiếp";
                return <li key={entry.kind + entry.id} className="flex items-center gap-2 py-4">
                  <Link href={libraryHref(progress ?? entry)} className="group flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                    <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-indigo-50 text-indigo-600"><Icon /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-violet-600">{labels[entry.kind]}</p>
                      <h2 className="my-1 break-words font-bold group-hover:text-indigo-600">{entry.title}</h2>
                      <p className="text-xs text-slate-500">{detail(entry)}{!saved && " · " + formatDate(entry.updatedAt)}</p>
                    </div>
                    <span className="flex items-center gap-2 text-sm font-bold text-indigo-600">
                      <span className="hidden sm:block">{progress ? "Học tiếp" : "Mở"}</span><ArrowRight size={17} />
                    </span>
                  </Link>
                  <button title={action} aria-label={action + " " + entry.title} onClick={() => change(entry, true)} className="rounded-full p-2 text-slate-500 hover:bg-violet-50 hover:text-violet-700">
                    {saved ? <Bookmark className="size-5 fill-violet-500 text-violet-500" /> : <X size={18} />}
                  </button>
                </li>;
              })}
            </ul>
            {!visible.length && <div className="grid justify-items-center gap-3 py-12 text-center">
              {saved ? <Bookmark className="size-9 text-violet-400" /> : <BookOpen className="size-9 text-violet-400" />}
              <h2 className="text-lg font-bold">{items.length ? "Không tìm thấy kết quả" : saved ? "Bạn chưa lưu nội dung nào" : "Bạn chưa có bài học dở dang"}</h2>
              {items.length ? <button onClick={() => setQuery("")} className="font-semibold text-indigo-600">Xóa từ khóa</button> : <>
                <p className="mb-2 max-w-sm text-sm leading-6 text-slate-500">{saved ? "Nhấn biểu tượng đánh dấu trên tài liệu hoặc bài học để xem lại tại đây." : "Khi bạn bắt đầu một bài luyện tập, vị trí học gần nhất sẽ được lưu tại đây."}</p>
                <Link href={saved ? "/materials" : "/skills"} className={primary}>{saved ? "Khám phá tài liệu" : "Luyện kỹ năng"} <ArrowRight size={16} /></Link>
              </>}
            </div>}
          </section>
          <aside className="rounded-3xl border border-violet-100 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 font-bold"><UserRound size={19} className="text-violet-600" />Thông tin tài khoản</h2>
            <dl className="mt-5 space-y-4 text-sm">
              {[
                ["Vai trò", user.role === "admin" ? "Quản trị viên" : "Học viên"],
                ["Đăng nhập gần nhất", user.lastLoginAt ? formatDate(user.lastLoginAt) : "Chưa ghi nhận"],
                ["Số lần đăng nhập", String(user.loginCount)],
                ["Thời gian trên web", minutes ? `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút` : "Dưới 1 phút"],
              ].map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
            </dl>
          </aside>
        </div>
      </div>
    </div>
  );
}
