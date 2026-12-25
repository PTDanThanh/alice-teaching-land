"use client";

import styles from "./profile.module.css";

import Link from "next/link";

import {
  useState,
} from "react";

import {
  ArrowRight,
  Bookmark,
  BookOpen,
  Ellipsis,
  BriefcaseBusiness,
  CalendarDays,
  LockKeyhole,
  FileText,
  Headphones,
  Layers3,
  Mic,
  PenLine,
  Search,
  UserRound,
} from "lucide-react";

import {
  useLibrary,
} from "@/components/profile/library";

// NEW: Thống kê chuỗi
import {
  StreakStats,
} from "@/components/profile/visit-streak";

import {
  labels,
  libraryHref,
  modeLabels,
  type Entry,
} from "@/lib/learning-library";

// ======================================================
// 01. ICON THEO TỪNG LOẠI TÀI NGUYÊN
// ======================================================

const icons = {
  material: FileText,
  reading: BookOpen,
  writing: PenLine,
  listening: Headphones,
  speaking: Mic,
  flashcard: Layers3,
};

// ======================================================
// 02. TAB THƯ VIỆN
// ======================================================

const tabs = [
  {
    id: "progress",
    label: "Học tiếp",
  },
  {
    id: "saved",
    label: "Đã lưu",
  },
] as const;

// Style dùng chung cho nút chính

const primary = `
  inline-flex items-center
  justify-center gap-2
  rounded-xl bg-[#5143EF]
  px-5 py-3
  text-sm font-semibold
  text-white hover:bg-indigo-700
`;

// ======================================================
// 03. ĐỊNH DẠNG NGÀY
// ======================================================

const formatDate = (date: string) =>
  new Date(date).toLocaleDateString("vi-VN");

// ======================================================
// 04. HIỂN THỊ CHI TIẾT TIẾN ĐỘ
// ======================================================

function detail(entry: Entry) {

  if (entry.list === "saved") {
    return (
      "Đã lưu ngày " +
      formatDate(entry.updatedAt)
    );
  }

  if (entry.kind === "flashcard") {
    return (
      modeLabels[entry.mode] ??
      "Ôn tập"
    );
  }

  if (entry.kind === "writing") {
    return "Bản nháp";
  }

  const unit =
    entry.kind === "reading"
      ? "Chương"
      : entry.mode === "transcript"
        ? "Transcript · Câu"
        : "Câu";

  return entry.total
    ? `${unit} ${entry.position + 1}/${entry.total}`
    : "Đã mở";
}

// ======================================================
// 05. TRANG CÁ NHÂN
// ======================================================

export default function ProfilePage() {

  const {
    user,
    ready,
    entries,
    failed,
    change,
  } = useLibrary();

  // Tab mặc định
  const [list, setList] =
    useState<Entry["list"]>("progress");

  // Từ khóa tìm kiếm
  const [query, setQuery] =
    useState("");

  // ==================================================
  // 06. TRẠNG THÁI ĐANG TẢI
  // ==================================================

  if (
    user === undefined ||
    (user && !ready && !failed)
  ) {
    return (
      <p
        role="status"
        className="
          min-h-96 py-28
          text-center text-slate-500
        "
      >
        Đang tải trang cá nhân…
      </p>
    );
  }

  // ==================================================
  // 07. CHƯA ĐĂNG NHẬP HOẶC LỖI API
  // ==================================================

  if (!user || failed) {

    return (
      <section
        className="
          mx-auto my-20 max-w-lg
          rounded-3xl bg-violet-50
          p-10 text-center
        "
      >

        <UserRound
          className="
            mx-auto size-9 text-violet-600
          "
        />

        <h1 className="mt-4 text-2xl font-bold">
          Trang cá nhân
        </h1>

        <p className="my-5 text-slate-600">
          {failed
            ? "Chưa tải được thư viện của bạn."
            : "Đăng nhập để xem các mục đã lưu và học tiếp từ lần trước."}
        </p>

        {failed ? (

          <button
            type="button"
            className={primary}
            onClick={() =>
              window.location.reload()
            }
          >
            Thử lại
          </button>

        ) : (

          <Link
            className={primary}
            href="/login"
          >
            Đăng nhập
            <ArrowRight size={16} />
          </Link>

        )}

      </section>
    );
  }

  // ==================================================
  // 08. XỬ LÝ DỮ LIỆU TÀI KHOẢN
  // ==================================================

  // Lấy chữ cái đầu của hai từ cuối trong tên
  const initials = user.fullName
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();

  // Lọc dữ liệu theo tab đang chọn
  const items = entries.filter(
    (entry) => entry.list === list
  );

  // Lọc dữ liệu theo từ khóa
  const visible = items.filter(
    (entry) =>
      (
        entry.title +
        " " +
        labels[entry.kind]
      )
        .toLowerCase()
        .includes(
          query.trim().toLowerCase()
        )
  );

  // Chuyển tổng số giây sang phút
  const minutes = Math.floor(
    user.totalTimeOnSiteSeconds / 60
  );

  const saved = list === "saved";

  /*
    Tạo Map để tìm tiến độ tương ứng
    với tài nguyên đã lưu.

    Khi người dùng mở một bài đã lưu,
    có thể tiếp tục từ vị trí trước đó.
  */

  const progressById = new Map(
    entries
      .filter(
        (entry) => entry.list === "progress"
      )
      .map((entry) => [
        entry.kind + ":" + entry.id,
        entry,
      ])
  );

  return (
    <div className={styles.page}>
      <header className={styles.banner}>
        <div className={styles.identity}>
          <span aria-hidden="true">{initials}</span>
          <div>
            <strong>Trang cá nhân</strong>
            <h1>{user.fullName}</h1>
            <p>{user.email}</p>
          </div>
        </div>
        <StreakStats />
      </header>

      <div className={styles.columns}>
        <section className="min-w-0" aria-label="Thư viện cá nhân">
          <h2 className={styles.title}><BookOpen /> Thư viện của tôi</h2>
          <div className={styles.tools}>
            {tabs.map(({ id, label }) => (
              <button key={id} aria-pressed={id === list} onClick={() => { setList(id); setQuery(""); }}>
                {label} <span>{entries.filter(entry => entry.list === id).length}</span>
              </button>
            ))}
            <label>
              <Search />
              <input type="search" placeholder="Tìm bài học" aria-label="Tìm bài học" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
          </div>
          <ul>
            {visible.map(entry => {
              const Icon = icons[entry.kind];
              const key = entry.kind + ":" + entry.id;
              const progress = progressById.get(key);
              const percent = progress && progress.total > 0
                ? Math.min(100, Math.round(100 * (progress.position + 1) / progress.total))
                : null;
              return (
                <li key={key} className={styles.row}>
                  <Link href={libraryHref(progress ?? entry)}>
                    <span className={styles.icon} data-kind={entry.kind}><Icon /></span>
                    <div className="min-w-0">
                      <h3>{entry.title}</h3>
                      <p>{labels[entry.kind]} · {detail(entry)}{!saved && " · " + formatDate(entry.updatedAt)}</p>
                      {percent !== null && (
                        <div className={styles.progress}>
                          <progress aria-label={entry.title} value={percent} max="100" />{percent}%
                        </div>
                      )}
                    </div>
                    <span className={styles.resume}>{progress ? "Học tiếp" : "Mở"} <ArrowRight /></span>
                  </Link>
                  <details className="relative" onBlur={event => {
                    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                  }} onKeyDown={event => {
                    if (event.key === "Escape") event.currentTarget.open = false;
                  }}>
                    <summary aria-label={`Tùy chọn ${entry.title}`}><Ellipsis /></summary>
                    <button onClick={() => change(entry, true)}>{saved ? "Bỏ lưu" : "Bỏ khỏi danh sách học tiếp"}</button>
                  </details>
                </li>
              );
            })}
          </ul>
          {!visible.length && (

            <div
              className="
                  grid justify-items-center
                  gap-3 py-12 text-center
                "
            >

              {saved ? (

                <Bookmark
                  className="size-9 text-violet-400"
                />

              ) : (

                <BookOpen
                  className="size-9 text-violet-400"
                />

              )}

              <h2 className="text-lg font-bold">

                {items.length
                  ? "Không tìm thấy kết quả"
                  : saved
                    ? "Bạn chưa lưu nội dung nào"
                    : "Bạn chưa có bài học dở dang"}

              </h2>

              {items.length ? (

                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="
                      font-semibold text-indigo-600
                    "
                >
                  Xóa từ khóa
                </button>

              ) : (

                <>

                  <p
                    className="
                        mb-2 max-w-sm
                        text-sm leading-6
                        text-slate-500
                      "
                  >

                    {saved
                      ? "Nhấn biểu tượng đánh dấu trên tài liệu hoặc bài học để xem lại tại đây."
                      : "Khi bạn bắt đầu một bài luyện tập, vị trí học gần nhất sẽ được lưu tại đây."}

                  </p>

                  <Link
                    href={
                      saved
                        ? "/materials"
                        : "/skills"
                    }
                    className={primary}
                  >

                    {saved
                      ? "Khám phá tài liệu"
                      : "Luyện kỹ năng"}

                    <ArrowRight size={16} />

                  </Link>

                </>

              )}

            </div>

          )}

        </section>
        <aside className={styles.account}>
          <h2 className={styles.title}><UserRound /> Thông tin tài khoản</h2>
          <div><BriefcaseBusiness /><p>Vai trò<b>{user.role === "admin" ? "Quản trị viên" : "Học viên"}</b></p></div>
          <div><CalendarDays /><p>Đăng nhập gần nhất<b>{user.lastLoginAt ? formatDate(user.lastLoginAt) : "Chưa ghi nhận"}</b></p></div>
          <div><LockKeyhole /><p>Mật khẩu<b>••••••••</b></p>
            <button disabled title="Chưa hỗ trợ đổi mật khẩu" aria-label="Đổi mật khẩu (chưa hỗ trợ)">Đổi mật khẩu</button>
          </div>
        </aside>
      </div>

    </div>
  );
}
