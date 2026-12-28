"use client";

import Link from "next/link";
import ChangePasswordDialog from "@/components/profile/change-password-dialog";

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

const profilePageClass = `
  mx-auto mt-[clamp(20px,2.3vw,36px)] mb-10
  w-[min(95%,1248px)] text-[#070e30]
  text-[clamp(14px,calc(12px_+_0.2vw),15px)] leading-[1.45]
  [&_button:not(:disabled)]:cursor-pointer [&_summary]:cursor-pointer
  [&_h1]:[overflow-wrap:anywhere] [&_h3]:[overflow-wrap:anywhere]
  [&_p]:[overflow-wrap:anywhere]
  max-[1023px]:w-[93%]
`;

const bannerClass = `
  grid grid-cols-[29.5%_37%_minmax(0,1fr)]
  rounded-[1.35em] px-[2%] py-[clamp(20px,2.25vw,32px)]
  bg-[linear-gradient(105deg,#f0e4ff,#fcf4fa_48%,#fffcef)]
  max-[1023px]:grid-cols-[minmax(0,1fr)] max-[1023px]:gap-5
  max-[1023px]:p-[1.3em] max-[680px]:px-[.65em] max-[680px]:py-[1em]
  [&>section:last-child]:max-[1023px]:text-center
`;

const identityClass = `
  flex min-h-[clamp(165px,13vw,190px)] items-center gap-[1em]
  pr-[.7em] [&>span]:grid [&>span]:aspect-square [&>span]:w-[clamp(70px,7vw,96px)]
  [&>span]:shrink-0 [&>span]:place-items-center [&>span]:rounded-full
  [&>span]:border-[3px] [&>span]:border-white [&>span]:bg-[#3712ff]
  [&>span]:text-[1.85em] [&>span]:font-extrabold [&>span]:text-white
  [&_div]:min-w-0 [&_strong]:text-[.94em] [&_strong]:font-bold
  [&_strong]:uppercase [&_strong]:tracking-[.035em] [&_strong]:text-[#4700e5]
  [&_h1]:my-[.15em] [&_h1]:text-[1.5em] [&_h1]:font-extrabold [&_h1]:tracking-[-.035em]
  [&_p]:text-[#5d6988]
  max-[1023px]:min-h-0 max-[1023px]:justify-center
  max-[680px]:gap-[.75em] max-[680px]:text-[.9em]
  max-[680px]:[&>span]:w-[60px] max-[680px]:[&_h1]:text-[1.3em]
  min-[1024px]:max-[1199px]:gap-[.75em]
  min-[1024px]:max-[1199px]:[&_h1]:text-[1.42em]
`;

const titleClass = `
  flex items-center gap-[.55em] text-[1.4em] font-extrabold
  tracking-[-.035em] [&_svg]:size-[1.25em] [&_svg]:shrink-0
  [&_svg]:text-[#5800e6] [&_svg]:[stroke-width:1.65]
  max-[680px]:text-[1.3em]
`;

const toolsClass = `
  mt-[.4em] flex items-center gap-[.85em] border-b border-[#d4d8ef]
  text-[#5d6988] [&_button]:border-b-4 [&_button]:border-transparent
  [&_button]:px-[.7em] [&_button]:py-[.8em]
  [&_button]:font-bold [&_button_span]:ml-[.3em] [&_button_span]:rounded-[2em]
  [&_button_span]:bg-[#ededfa] [&_button_span]:px-[.55em] [&_button_span]:py-[.15em]
  [&_button[aria-pressed=true]]:border-b-4 [&_button[aria-pressed=true]]:border-[#8200ff]
  [&_button[aria-pressed=true]]:text-[#5800e6]
  [&_button[aria-pressed=true]_span]:bg-[#ebdbff]
  [&_label]:ml-auto [&_label]:flex [&_label]:w-[36%] [&_label]:items-center
  [&_label]:gap-[.7em] [&_label]:rounded-[.6em] [&_label]:border [&_label]:border-[#b7bfde]
  [&_label]:px-[.8em] [&_label]:py-[.45em] [&_label]:text-[.9em]
  [&_label:focus-within]:outline-2 [&_label:focus-within]:outline-[#5800e6]
  [&_input]:w-full [&_input]:min-w-0 [&_input]:outline-none
  max-[680px]:flex-wrap max-[680px]:gap-[.35em] max-[680px]:pb-[.65em]
  max-[680px]:[&_label]:w-full
`;

const rowClass = `
  flex items-center gap-[1em] px-[.2em] py-[1em] pl-[.75em]
  [&+li]:border-t [&+li]:border-[#d4d8ef]
  [&>a]:flex [&>a]:min-w-0 [&>a]:flex-1 [&>a]:items-center [&>a]:gap-[1.1em]
  [&_h3]:text-[1.18em] [&_h3]:font-[750]
  [&_p]:text-[#5d6988]
  [&_summary]:min-h-10 [&_summary]:min-w-10 [&_summary]:list-none
  [&_summary]:p-[.45em] [&_summary]:text-[#5d6988]
  [&_summary:hover]:text-[#5800e6] [&_summary::-webkit-details-marker]:hidden
  [&_details_button]:absolute [&_details_button]:right-0 [&_details_button]:z-[1]
  [&_details_button]:w-max [&_details_button]:rounded-[.6em] [&_details_button]:bg-white
  [&_details_button]:p-[.75em] [&_details_button]:text-[.85em] [&_details_button]:text-[#b42336]
  [&_details_button]:shadow-[0_4px_20px_#17164b22]
  max-[680px]:gap-[.2em] max-[680px]:px-0
  max-[680px]:[&>a]:grid max-[680px]:[&>a]:grid-cols-[auto_minmax(0,1fr)]
  max-[680px]:[&>a]:gap-[.55em] max-[680px]:[&>a]:text-[.88em]
  min-[1024px]:max-[1199px]:gap-[.75em]
  max-[380px]:[&_details_button]:max-w-[75vw]
  max-[380px]:[&_details_button]:whitespace-normal
`;

const accountClass = `
    min-w-0 rounded-[1.1em]
    bg-[linear-gradient(130deg,#f5f2ff,#efedff)]
    p-4

    [&>div]:mt-4
    [&>div]:flex
    [&>div]:flex-wrap
    [&>div]:items-center
    [&>div]:gap-2.5

    [&>div>svg]:size-[18px]
    [&>div>svg]:shrink-0
    [&>div>svg]:text-[#5800e6]
    [&>div>svg]:[stroke-width:1.65]

    [&>div>p]:text-[12px]
    [&>div>p]:text-[#5d6988]

    [&>div>p>b]:block
    [&>div>p>b]:text-[14px]
    [&>div>p>b]:font-semibold
    [&>div>p>b]:text-[#070e30]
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
    <div className={profilePageClass}>
      <header className={bannerClass}>
        <div className={identityClass}>
          <span aria-hidden="true">{initials}</span>
          <div>
            <strong>Trang cá nhân</strong>
            <h1>{user.fullName}</h1>
            <p>{user.email}</p>
          </div>
        </div>
        <StreakStats />
      </header>

      <div className="
    mt-[1.55em]
    grid grid-cols-[minmax(280px,28%)_minmax(0,1fr)]
    items-start gap-[2.6%]
    max-[1023px]:grid-cols-[minmax(0,1fr)]
    max-[1023px]:gap-5
">
        <aside className={accountClass}>
          <h2 className="
    flex items-center gap-2
    text-[16px] font-bold
    text-[#070e30]
    [&_svg]:size-[18px]
    [&_svg]:text-[#5800e6]
    [&_svg]:[stroke-width:1.65]
">
            <UserRound />
            Thông tin tài khoản
          </h2>
          <div><BriefcaseBusiness /><p>Vai trò<b>{user.role === "admin" ? "Quản trị viên" : "Học viên"}</b></p></div>
          <div><CalendarDays /><p>Đăng nhập gần nhất<b>{user.lastLoginAt ? formatDate(user.lastLoginAt) : "Chưa ghi nhận"}</b></p></div>
          <div>
            <LockKeyhole />

            <p>
              Mật khẩu
              <b>••••••••</b>
            </p>

            <ChangePasswordDialog />
          </div>
        </aside>
        <section className="min-w-0 px-[.2em] pt-[.55em]" aria-label="Thư viện cá nhân">
          <h2 className={titleClass}><BookOpen /> Thư viện của tôi</h2>
          <div className={toolsClass}>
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
                <li key={key} className={rowClass}>
                  <Link href={libraryHref(progress ?? entry)} className="group">
                    <span className={`grid aspect-square w-[3.5em] shrink-0 place-items-center rounded-[.85em] bg-[#f1e7ff] text-[#7900ff] [&_svg]:h-[62%] [&_svg]:w-[62%] [&_svg]:[stroke-width:1.7] data-[kind=listening]:bg-[#deecff] data-[kind=listening]:text-[#007aff] max-[680px]:w-[2.75em]`} data-kind={entry.kind}><Icon /></span>
                    <div className="min-w-0">
                      <h3>{entry.title}</h3>
                      <p>{labels[entry.kind]} · {detail(entry)}{!saved && " · " + formatDate(entry.updatedAt)}</p>
                      {percent !== null && (
                        <div className="mt-[.25em] flex items-center gap-[1em] font-bold text-[#5d6988]">
                          <progress className="h-[.65em] w-[min(19vw,250px)] overflow-hidden rounded-[1em] border-0 bg-[#ecebfa] accent-[#9500ff] [&::-webkit-progress-bar]:bg-[#ecebfa] [&::-webkit-progress-value]:rounded-[1em] [&::-webkit-progress-value]:bg-[#9500ff] max-[680px]:w-[60%]" aria-label={entry.title} value={percent} max="100" />{percent}%
                        </div>
                      )}
                    </div>
                    <span className="ml-auto flex items-center gap-[.3em] whitespace-nowrap rounded-[.65em] bg-[#f0e9ff] px-[1em] py-[.5em] font-bold text-[#5800e6] [&_svg]:size-4 group-hover:bg-[#e4d7ff] max-[680px]:col-start-2 max-[680px]:ml-0 max-[680px]:mr-auto max-[680px]:px-[.6em] max-[680px]:py-[.25em]">{progress ? "Học tiếp" : "Mở"} <ArrowRight /></span>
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

      </div>

    </div>
  );
}
