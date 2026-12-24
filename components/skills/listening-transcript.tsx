"use client";

import { useEffect, useRef } from "react";

import { AudioLines } from "lucide-react";

import {
  formatMs,
  type DictationSegment,
} from "@/lib/skills/dictation";

// ==================================================
// 1. KHAI BÁO PROPS
// ==================================================

type ListeningTranscriptProps = {
  // Toàn bộ câu thoại của bài học
  segments: DictationSegment[];

  // Vị trí câu video đang phát
  // -1 nghĩa là video đang nằm giữa hai câu
  activeIndex: number;

  // Trạng thái tự động cuộn
  autoScroll: boolean;

  // Thay đổi trạng thái tự động cuộn
  onAutoScrollChange: (value: boolean) => void;

  // Thông báo cho component cha khi chọn câu
  onSelect: (index: number) => void;
};

// ==================================================
// 2. COMPONENT TRANSCRIPT
// ==================================================

export default function ListeningTranscript({
  segments,
  activeIndex,
  autoScroll,
  onAutoScrollChange,
  onSelect,
}: ListeningTranscriptProps) {
  // Tham chiếu đến vùng chứa toàn bộ lời thoại
  const containerRef = useRef<HTMLDivElement>(null);

  // ==================================================
  // 3. TỰ ĐỘNG CUỘN ĐẾN CÂU ĐANG PHÁT
  // ==================================================

  useEffect(() => {
    // Không cuộn nếu người dùng đã tắt chức năng
    if (!autoScroll || activeIndex < 0) return;

    const container = containerRef.current;

    if (!container) return;

    // Tìm phần tử tương ứng với câu đang phát
    const activeElement =
      container.querySelector<HTMLButtonElement>(
        '[data-active="true"]',
      );

    if (!activeElement) return;

    // Đưa câu đang phát về gần giữa vùng transcript
    const targetTop =
      activeElement.offsetTop -
      container.clientHeight / 2 +
      activeElement.offsetHeight / 2;

    // Chỉ cuộn bên trong transcript
    // Tránh làm toàn bộ trang web bị cuộn theo
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: "auto",
    });
  }, [activeIndex, autoScroll]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ========================================== */}
      {/* THANH ĐIỀU KHIỂN TRANSCRIPT */}
      {/* ========================================== */}

      <div className="flex items-center justify-between border-b border-slate-200 py-4">
        <span className="text-sm font-medium text-slate-600">
          {segments.length} câu
        </span>

        <div className="flex items-center gap-3">
          <span className="text-sm font-medium text-slate-700">
            Tự động cuộn
          </span>

          {/* Switch bật / tắt Auto Scroll */}

          <button
            type="button"
            role="switch"
            aria-label="Tự động cuộn"
            aria-checked={autoScroll}
            onClick={() => onAutoScrollChange(!autoScroll)}
            className={`
              relative inline-flex h-6 w-11
              shrink-0 items-center rounded-full
              transition-colors duration-200
              focus-visible:outline-2
              focus-visible:outline-violet-500
              ${
                autoScroll
                  ? "bg-violet-700"
                  : "bg-slate-300"
              }
            `}
          >
            <span
              className={`
                inline-block h-4 w-4
                rounded-full bg-white shadow-sm
                transition-transform duration-200
                ${
                  autoScroll
                    ? "translate-x-6"
                    : "translate-x-1"
                }
              `}
            />
          </button>
        </div>
      </div>

      {/* ========================================== */}
      {/* DANH SÁCH LỜI THOẠI */}
      {/* ========================================== */}

      <div
        ref={containerRef}
        className="
          relative mt-2
          h-80 flex-auto
          space-y-1
          overflow-y-auto
          overscroll-contain
          pr-2
          motion-safe:scroll-smooth
          [scrollbar-width:thin]
          [scrollbar-color:#c4b5fd_transparent]
          lg:h-0 lg:min-h-56
        "
      >
        {segments.length === 0 && (
          <p className="py-10 text-center text-sm text-slate-500">
            Chưa có lời thoại cho bài học này.
          </p>
        )}

        {segments.map((segment, index) => {
          // Kiểm tra câu hiện tại có đang được phát không
          const isActive = index === activeIndex;

          return (
            <button
              key={segment.id}
              type="button"
              data-active={isActive}
              aria-current={isActive ? "step" : undefined}
              onClick={() => onSelect(index)}
              className={`
                group flex w-full
                items-start gap-3
                rounded-xl px-3 py-3
                text-left
                transition-colors duration-200
                focus-visible:outline-2
                focus-visible:outline-violet-500
                ${
                  isActive
                    ? "bg-violet-100 text-violet-800"
                    : "text-slate-800 hover:bg-violet-50"
                }
              `}
            >
              {/* Thời điểm bắt đầu câu */}

              <span
                className={`
                  shrink-0 rounded-lg
                  px-2 py-1
                  text-xs font-semibold
                  tabular-nums
                  ${
                    isActive
                      ? "bg-violet-200 text-violet-800"
                      : "bg-slate-100 text-slate-600"
                  }
                `}
              >
                {formatMs(segment.startMs)}
              </span>

              {/* Nội dung lời thoại */}

              <span
                className={`
                  min-w-0 flex-1
                  break-words text-sm
                  leading-6 sm:text-base
                  ${
                    isActive
                      ? "font-bold"
                      : "font-medium"
                  }
                `}
              >
                {segment.text}
              </span>

              {/* Biểu tượng câu hiện tại */}

              {isActive && (
                <AudioLines
                  className="
                    mt-1 h-5 w-5 shrink-0
                    text-violet-700
                  "
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}