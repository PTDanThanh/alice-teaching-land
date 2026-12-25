"use client";

import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";

import {
    CalendarDays,
    Check,
    Trophy,
    X,
} from "lucide-react";


import apiClient from "@/lib/http";

import {
    shiftDay,
    visitDay,
    type Streak,
} from "@/lib/visit-streak";

// NEW: Mascot ngọn lửa Lumi
import FireMascot from "./FireMascot";

// ======================================================
// 01. KHAI BÁO KIỂU DỮ LIỆU
// ======================================================

type Result = {
    // ID tài khoản
    owner: string;

    // Dữ liệu chuỗi
    streak: Streak;

    // true khi server vừa cộng thêm ngày mới
    added: boolean;
};

// ======================================================
// 02. CONTEXT DÙNG CHUNG
// ======================================================

const Context = createContext<Streak | null>(
    null
);

// ======================================================
// 03. VISIT PROVIDER
//
// Chịu trách nhiệm:
//
// - Gọi API ghi nhận truy cập.
// - Quản lý dữ liệu chuỗi.
// - Đồng bộ Header và Profile.
// - Hiển thị Lumi khi tăng chuỗi.
// ======================================================

type VisitProviderProps = {
    owner?: string;
    children: ReactNode;
};

export function VisitProvider({
    owner,
    children,
}: VisitProviderProps) {

    // Kết quả API mới nhất
    const [result, setResult] =
        useState<Result>();

    // Thông báo chúc mừng
    const [notice, setNotice] =
        useState<Result>();

    /*
      Chỉ cung cấp dữ liệu thuộc tài khoản hiện tại.
  
      Khi đăng xuất hoặc đổi tài khoản,
      dữ liệu của tài khoản trước sẽ bị ẩn.
    */

    const value =
        owner && result?.owner === owner
            ? result.streak
            : null;

    useEffect(() => {

        // Không ghi nhận nếu chưa đăng nhập
        if (!owner) return;

        const controller =
            new AbortController();

        // Ngăn gọi API đồng thời
        let busy = false;

        // Ngày đã đồng bộ
        let syncedDay = "";

        // Thời gian được phép gọi lại
        let retryAt = 0;

        // ==================================================
        // HÀM ĐỒNG BỘ CHUỖI
        // ==================================================

        async function sync() {

            /*
              Không gọi API khi:
      
              - Tab đang ẩn.
              - API trước chưa hoàn thành.
              - Chưa đến thời điểm thử lại.
              - Đã đồng bộ hôm nay.
            */

            if (
                document.hidden ||
                busy ||
                Date.now() < retryAt ||
                syncedDay === visitDay(new Date())
            ) {
                return;
            }

            busy = true;

            try {

                // Gọi Backend
                const { data } =
                    await apiClient.post<Result>(
                        "/api/me/streak",
                        {
                            owner,
                        },
                        {
                            signal: controller.signal,
                        }
                    );

                // Không cập nhật dữ liệu của request cũ
                if (
                    controller.signal.aborted ||
                    data.owner !== owner
                ) {
                    return;
                }

                // Ghi nhớ ngày server đã xác nhận
                syncedDay = data.streak.lastDay;

                retryAt = Date.now() + 1000;

                // Cập nhật dữ liệu toàn bộ Context
                setResult(data);

                // ==============================================
                // IMPORTANT:
                //
                // Chỉ bật hiệu ứng chúc mừng khi server
                // xác nhận đã ghi nhận thêm một ngày.
                //
                // Refresh trang trong cùng ngày sẽ không
                // làm Lumi chúc mừng lại.
                // ==============================================

                if (data.added) {
                    setNotice(data);
                }

            } catch {

                // Nếu mất mạng, cho phép thử lại sau 10 giây
                retryAt = Date.now() + 10000;

            } finally {

                busy = false;
            }
        }

        // ==================================================
        // THEO DÕI HOẠT ĐỘNG NGƯỜI DÙNG
        // ==================================================

        const options = {
            signal: controller.signal,
        };

        // Người dùng quay lại tab
        document.addEventListener(
            "visibilitychange",
            sync,
            options
        );

        // Tương tác sau khi chuyển sang ngày mới
        for (const event of [
            "focus",
            "pageshow",
            "pointerdown",
            "keydown",
            "wheel",
            "touchstart",
        ]) {
            window.addEventListener(
                event,
                sync,
                options
            );
        }

        // Ghi nhận ngay khi có tài khoản
        void sync();

        // Cleanup toàn bộ event listener và request
        return () => {
            controller.abort();
        };

    }, [owner]);

    // ======================================================
    // 04. TỰ ĐỘNG ĐÓNG THÔNG BÁO
    // ======================================================

    useEffect(() => {

        if (!notice) return;

        /*
          Lumi nhảy 3 lần.
    
          Mỗi lần 0.8 giây.
          Tổng thời gian animation khoảng 2.4 giây.
    
          Giữ thông báo 4.5 giây
          để người dùng đọc nội dung.
        */

        const timer = setTimeout(() => {
            setNotice(undefined);
        }, 4500);

        return () => {
            clearTimeout(timer);
        };

    }, [notice]);

    return (
        <Context.Provider value={value}>

            {children}

            {/* ==============================================
          THÔNG BÁO TĂNG CHUỖI
      ============================================== */}

            {notice &&
                notice.owner === owner &&
                notice === result && (

                    <div
                        role="status"
                        aria-live="polite"

                        className="
              fixed bottom-6 left-1/2 z-[100]
              flex w-[calc(100%-2rem)]
              max-w-sm -translate-x-1/2
              items-center gap-4
              rounded-3xl
              border border-orange-100
              bg-white
              px-5 py-4
              shadow-[0_12px_45px_rgba(249,115,22,0.18)]
            "
                    >

                        {/* NEW: Lumi nhảy lên chúc mừng */}

                        <FireMascot
                            size={76}
                            mood="celebrate"
                        />

                        <div className="min-w-0 flex-1">

                            <p
                                className="
                  text-base font-extrabold
                  text-slate-900
                "
                            >

                                {notice.streak.current === 1
                                    ? "Khởi đầu thật tuyệt!"
                                    : `${notice.streak.current} ngày liên tiếp!`}

                            </p>

                            <p
                                className="
                  mt-1 text-sm
                  leading-5 text-slate-500
                "
                            >

                                {notice.streak.current === 1
                                    ? "Bạn đã bắt đầu chuỗi cùng Alice."
                                    : "Bạn đã duy trì chuỗi thêm một ngày."}

                            </p>

                        </div>

                        {/* Cho phép người dùng đóng trước thời hạn */}

                        <button
                            type="button"
                            aria-label="Đóng thông báo"

                            onClick={() =>
                                setNotice(undefined)
                            }

                            className="
                absolute right-2 top-2
                rounded-full p-1
                text-slate-400
                transition-colors
                hover:bg-slate-100
                hover:text-slate-700
              "
                        >

                            <X size={16} />

                        </button>

                    </div>
                )}

        </Context.Provider>
    );
}

// ======================================================
// 05. COMPONENT LỊCH TRUY CẬP 7 NGÀY
//
// Tách riêng để có thể tái sử dụng
// tại Dropdown và Profile.
// ======================================================

function StreakCalendar({
    streak,
}: {
    streak: Streak;
}) {

    // Tên các ngày trong tuần theo JavaScript
    const weekdays = [
        "CN",
        "T2",
        "T3",
        "T4",
        "T5",
        "T6",
        "T7",
    ];

    return (
        <ol
            aria-label="Lịch truy cập 7 ngày gần nhất"
            className="
        grid grid-cols-7 gap-1
      "
        >

            {Array.from(
                { length: 7 },

                (_, index) => {

                    /*
                      Tạo danh sách 7 ngày gần nhất.
          
                      index = 0 => 6 ngày trước
                      index = 6 => ngày hiện tại đã ghi nhận
                    */

                    const day = shiftDay(
                        streak.lastDay,
                        index - 6
                    );

                    // Kiểm tra ngày đã truy cập
                    const visited =
                        streak.recent.includes(day);

                    // Ngày cuối cùng trong lịch
                    const isToday = index === 6;

                    // Chuyển ngày thành thứ trong tuần
                    const date = new Date(
                        `${day}T00:00:00Z`
                    );

                    const weekday =
                        weekdays[date.getUTCDay()];

                    return (
                        <li
                            key={day}

                            aria-label={`
                ${day}
                ${visited
                                    ? "Đã truy cập"
                                    : "Chưa ghi nhận"
                                }
              `}

                            className="
                flex flex-col
                items-center gap-2
              "
                        >

                            {/* Thứ trong tuần */}

                            <span
                                className={`
                  text-xs font-semibold
                  ${isToday
                                        ? "text-orange-600"
                                        : "text-slate-500"
                                    }
                `}
                            >
                                {weekday}
                            </span>

                            {/* Trạng thái truy cập */}

                            <span
                                className={`
                  grid size-8
                  place-items-center
                  rounded-full
                  text-xs font-bold
                  transition-colors

                  ${visited
                                        ? `
                        bg-linear-to-b
                        from-amber-400
                        to-orange-500
                        text-white
                        shadow-sm
                      `
                                        : `
                        bg-slate-100
                        text-slate-400
                      `
                                    }

                  ${isToday
                                        ? `
                        ring-2
                        ring-orange-200
                        ring-offset-2
                      `
                                        : ""
                                    }
                `}
                            >

                                {visited ? (

                                    <Check
                                        size={16}
                                        strokeWidth={3}
                                        aria-hidden="true"
                                    />

                                ) : (

                                    <span aria-hidden="true">
                                        –
                                    </span>

                                )}

                            </span>

                            {/* Ngày trong tháng */}

                            <span className="text-[11px] text-slate-400">
                                {day.slice(8)}
                            </span>

                        </li>
                    );
                }
            )}

        </ol>
    );
}

// ======================================================
// 06. STREAK BADGE TRÊN HEADER
// ======================================================

export function StreakBadge() {

    const streak = useContext(Context);

    const menu =
        useRef<HTMLDetailsElement>(null);

    // ==================================================
    // ĐÓNG DROPDOWN KHI CLICK RA NGOÀI
    // ==================================================

    useEffect(() => {

        function close(event: Event) {

            const el = menu.current;

            if (
                el?.open &&
                !el.contains(event.target as Node)
            ) {
                el.open = false;
            }
        }

        document.addEventListener(
            "pointerdown",
            close
        );

        document.addEventListener(
            "focusin",
            close
        );

        return () => {

            document.removeEventListener(
                "pointerdown",
                close
            );

            document.removeEventListener(
                "focusin",
                close
            );
        };

    }, []);

    // Chưa đăng nhập hoặc chưa tải dữ liệu
    if (!streak) return null;

    return (
        <details
            ref={menu}
            className="relative"

            onKeyDown={(event) => {

                // Cho phép đóng dropdown bằng Escape
                if (event.key === "Escape") {

                    event.currentTarget.open = false;

                    event.currentTarget
                        .querySelector("summary")
                        ?.focus();
                }
            }}
        >

            {/* ==========================================
          MASCOT TRÊN HEADER
      ========================================== */}

            <summary
                aria-label={`Chuỗi ${streak.current} ngày`}

                className="
          group flex cursor-pointer
          list-none items-center gap-1
          rounded-full
          px-2 py-1
          transition-colors
          hover:bg-orange-50
          focus-visible:outline-2
          focus-visible:outline-orange-400
          [&::-webkit-details-marker]:hidden
        "
            >

                {/* Thay thế icon Flame cũ bằng Lumi */}

                <FireMascot
                    size={32}
                    mood="idle"
                />

                <span
                    className="
            text-lg font-extrabold
            tabular-nums
            text-orange-600
          "
                >
                    {streak.current}
                </span>

            </summary>

            {/* ==========================================
          DROPDOWN CHI TIẾT CHUỖI
      ========================================== */}

            <div
                className="
          fixed inset-x-3 z-50 mt-4
          rounded-3xl
          border border-violet-100
          bg-white p-5
          text-slate-900
          shadow-[0_16px_50px_rgba(67,56,202,0.15)]
          sm:absolute
          sm:-right-12
          sm:left-auto
          sm:w-[350px]
        "
            >

                {/* Nút đóng */}

                <button
                    type="button"
                    aria-label="Đóng thông tin chuỗi"

                    onClick={() => {

                        if (menu.current) {
                            menu.current.open = false;

                            menu.current
                                .querySelector("summary")
                                ?.focus();
                        }
                    }}

                    className="
            absolute right-3 top-3
            rounded-full p-1.5
            text-slate-400
            hover:bg-slate-100
            hover:text-slate-700
          "
                >
                    <X size={17} />
                </button>

                {/* ========================================
            THÔNG TIN CHUỖI HIỆN TẠI
        ======================================== */}

                <div
                    className="
            flex items-center gap-4
            rounded-2xl
            bg-linear-to-r
            from-orange-50
            to-amber-50
            px-4 py-4
          "
                >

                    <FireMascot
                        size={80}
                        mood="happy"
                    />

                    <div>

                        <p
                            className="
                text-4xl font-extrabold
                text-orange-600
              "
                        >
                            {streak.current}
                        </p>

                        <p className="mt-1 text-sm font-bold">
                            Ngày liên tiếp
                        </p>

                        <p className="mt-1 text-xs text-slate-500">
                            Cùng Alice
                        </p>

                    </div>

                </div>

                {/* ========================================
            LỊCH TRUY CẬP
        ======================================== */}

                <div className="mt-5">

                    <div
                        className="
              mb-4 flex items-center gap-2
            "
                    >

                        <CalendarDays
                            size={18}
                            className="text-violet-600"
                        />

                        <h3 className="text-sm font-bold">
                            7 ngày gần nhất
                        </h3>

                    </div>

                    <StreakCalendar streak={streak} />

                </div>

                {/* ========================================
            KỶ LỤC
        ======================================== */}

                <div
                    className="
            mt-5 flex items-center
            justify-between
            border-t border-slate-100
            pt-4
          "
                >

                    <div className="flex items-center gap-2">

                        <Trophy
                            size={19}
                            className="text-amber-500"
                        />

                        <span className="text-sm text-slate-600">
                            Chuỗi dài nhất
                        </span>

                    </div>

                    <strong className="text-sm text-slate-900">
                        {streak.longest} ngày
                    </strong>

                </div>


            </div>

        </details>
    );
}

// ======================================================
// 07. THỐNG KÊ CHUỖI TRONG PROFILE
// ======================================================

export function StreakStats() {
    const streak = useContext(Context);

    if (!streak) {
        return <p role="status" className="self-center text-center text-slate-500 lg:col-span-2">Chưa có dữ liệu chuỗi truy cập</p>;
    }

    return (
        <>
            <section
                aria-label="Thống kê chuỗi truy cập"
                className="grid content-center gap-4 border-y border-purple-200 py-4 lg:border-x lg:border-y-0 lg:py-0"
            >
                <div className="flex items-center justify-center gap-3">
                    <FireMascot size={104} mood="happy" className="h-auto w-[clamp(4.5rem,8vw,6.5rem)]" />
                    <div>
                        <p className="text-[clamp(1.4rem,2.3vw,2rem)] font-extrabold leading-tight text-orange-600">
                            <span className="text-[1.4em]">{streak.current}</span> ngày
                        </p>
                        <p className="mt-1 text-slate-600">Truy cập liên tiếp</p>
                    </div>
                </div>
                <div className="flex flex-wrap justify-center gap-x-[clamp(.75rem,1.7vw,1.75rem)] gap-y-1 px-2 text-[.84em]">
                    <span className="flex items-center gap-1.5">
                        <Trophy className="size-[1.5em] text-amber-500" />
                        Chuỗi dài nhất <b className="text-[1.4em]">{streak.longest}</b>
                    </span>
                    <span className="flex items-center gap-1.5">
                        <CalendarDays className="size-[1.5em] text-violet-600" />
                        Tổng ngày truy cập <b className="text-[1.4em]">{streak.total}</b>
                    </span>
                </div>
            </section>
            <section className="grid content-center gap-4 text-center lg:pl-[clamp(1rem,2.4vw,2.2rem)] lg:text-left
                [&_li>span]:text-[.95em] [&_li>span:nth-child(2)]:size-[clamp(1.7rem,3vw,2.35rem)] [&_svg]:size-1/2">
                <h2 className="text-[1.4em] font-extrabold">7 ngày gần nhất</h2>
                <StreakCalendar streak={streak} />
            </section>
        </>
    );
}
