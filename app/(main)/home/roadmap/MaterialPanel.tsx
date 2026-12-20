"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { createPortal } from "react-dom";

import Image from "next/image";
import Link from "next/link";

import {
  X,
  ChevronRight,
  ArrowRight,
  FileText,
} from "lucide-react";

import {
  labels,
  type Language,
  type Station,
  type Material,
} from "./materials";

import s from "./Roadmap.module.css";

// ==========================================
// Khai báo dữ liệu đầu vào
// ==========================================

interface Props {
  id: string;
  type: Station;
  language: Language;
  rows: Material[];
  loading: boolean;
  failed: boolean;
  close: () => void;
}

// Hướng hiển thị của Popover
type Placement = "right" | "left" | "bottom";

// Tọa độ hiển thị
interface PanelPosition {
  top: number;
  left: number;
  placement: Placement;
  arrowOffset: number;
}

export default function MaterialPanel({
  id,
  type,
  language,
  rows,
  loading,
  failed,
  close,
}: Props) {

  // Tham chiếu đến khung danh sách
  const panelRef = useRef<HTMLDivElement>(null);

  // Quản lý tọa độ Popover
  const [position, setPosition] =
    useState<PanelPosition | null>(null);

  // Đảm bảo Portal chỉ chạy ở phía trình duyệt
  const [mounted, setMounted] = useState(false);



  // ==========================================
  // 1. Tính toán vị trí hiển thị Popover
  // ==========================================

  const updatePosition = useCallback(() => {

    // Tìm button Word hoặc PDF
    const station = document.getElementById(
      id + type
    );

    const panel = panelRef.current;

    if (!station || !panel) return;

    /*
        Lấy phần label bên dưới icon,
        ví dụ "Word - 2 tài liệu".

        Nếu không tìm thấy label,
        sử dụng toàn bộ button làm mốc.
    */
    const isMobile = window.innerWidth <= 768;
    const anchor =
      station.querySelector<HTMLElement>(
        isMobile
          ? "[data-station-label]"
          : "[data-station-button]"
      ) ?? station;

    // Lấy kích thước và vị trí thực tế
    const rect = anchor.getBoundingClientRect();

    const panelWidth = panel.offsetWidth;
    const panelHeight = panel.offsetHeight;

    // Khoảng cách giữa Popover và trạm
    const gap = 16;

    // Khoảng cách an toàn với mép màn hình
    const padding = 16;

    const screenWidth = window.innerWidth;
    const screenHeight = window.innerHeight;

    const anchorCenterX =
      rect.left + rect.width / 2;

    const anchorCenterY =
      rect.top + rect.height / 2;

    //cân giữa Popover theo chiểu cao của icon 
    let top = rect.top + rect.height / 2 - panelHeight / 2;

    
    // Đặt Popover bên phải icon
    let left = rect.right + gap;

    let placement: Placement = "right";

    /*
        Kiểm tra không gian còn lại
        ở hai bên trạm.
    */
    const hasRightSpace =
      rect.right + gap + panelWidth
      <= screenWidth - padding;

    const hasLeftSpace =
      rect.left - gap - panelWidth
      >= padding;

    // ======================================
    // MOBILE
    // Hiển thị bên dưới trạm
    // ======================================

    if (
      screenWidth <= 768 ||
      (!hasRightSpace && !hasLeftSpace)
    ) {

      placement = "bottom";

      top = rect.bottom + gap;

      left =
        anchorCenterX - panelWidth / 2;

    } else if (hasRightSpace) {

      // Desktop ưu tiên bên phải
      placement = "right";

      left = rect.right + gap;

    } else {

      // Chuyển sang trái khi thiếu không gian
      placement = "left";

      left = rect.left - panelWidth - gap;
    }

    // Giới hạn Popover trong chiều ngang màn hình
    left = Math.max(
      padding,
      Math.min(
        left,
        screenWidth - panelWidth - padding
      )
    );

    /*
        Desktop: nếu gần đáy màn hình
        thì đẩy Popover lên trên.
    */
    if (placement !== "bottom") {
      top = Math.max(
        padding,
        Math.min(
          top,
          screenHeight - panelHeight - padding
        )
      );
    }

    // Căn chỉnh mũi nhọn về phía trạm
    const arrowOffset =
      placement === "bottom"
        ? Math.max(
          20,
          Math.min(
            anchorCenterX - left,
            panelWidth - 20
          )
        )
        : Math.max(
          20,
          Math.min(
            anchorCenterY - top,
            panelHeight - 20
          )
        );

    setPosition({
      top: top + window.scrollY,
      left: left + window.scrollX,
      placement,
      arrowOffset,
    });

  }, [id, type]);

  // ==========================================
  // 2. Cập nhật khi thay đổi kích thước
  // ==========================================

  useLayoutEffect(() => {

    // Tính vị trí Popover trong frame tiếp theo
    const frame = requestAnimationFrame(
      updatePosition
    );

    // Theo dõi thay đổi kích thước Popover
    const observer = new ResizeObserver(
      updatePosition
    );

    if (panelRef.current) {
      observer.observe(panelRef.current);
    }

    // Theo dõi kích thước trạm Word hoặc PDF
    const station = document.getElementById(
      id + type
    );

    if (station) {
      observer.observe(station);
    }

    window.addEventListener(
      "resize",
      updatePosition
    );

    // Dọn dẹp khi component bị unmount
    return () => {

      cancelAnimationFrame(frame);

      observer.disconnect();

      window.removeEventListener(
        "resize",
        updatePosition
      );
    };

  }, [updatePosition, id, type]);

  // ==========================================
  // 3. Đóng khi click bên ngoài
  // ==========================================

  useEffect(() => {


    function handleOutsideClick(
      event: PointerEvent
    ) {

      const target = event.target;

      if (!(target instanceof Node)) return;

      // Click bên trong danh sách
      if (panelRef.current?.contains(target)) {
        return;
      }

      // Click vào chính trạm đang mở
      const station = document.getElementById(
        id + type
      );

      if (station?.contains(target)) {
        return;
      }

      close();
    }

    // Đóng bằng phím Escape
    function handleEscape(
      event: KeyboardEvent
    ) {

      if (event.key === "Escape") {

        close();

        // Trả focus về trạm hiện tại
        document.getElementById(
          id + type
        )?.focus();
      }
    }

    document.addEventListener(
      "pointerdown",
      handleOutsideClick
    );

    document.addEventListener(
      "keydown",
      handleEscape
    );

    return () => {

      document.removeEventListener(
        "pointerdown",
        handleOutsideClick
      );

      document.removeEventListener(
        "keydown",
        handleEscape
      );
    };

  }, [close, id, type]);

  // ==========================================
  // 4. Tiêu đề danh sách
  // ==========================================

  const languageLabel =
    language === "en"
      ? "tiếng Anh"
      : "tiếng Pháp";

  const heading =
    `Tài liệu ${labels[type]} ${languageLabel}`;

  // Tránh truy cập document khi render phía server
  if (typeof document === "undefined") {
    return null;
  }

  // ==========================================
  // 5. Render Popover ra ngoài Roadmap
  // ==========================================

  return createPortal(

    <div
      id={id}
      ref={panelRef}
      role="region"
      aria-label={heading}
      className={`
                ${s.panel}
                ${position
          ? s[position.placement]
          : ""}
            `}
      style={{
        position: "absolute",

        top: position?.top ?? 0,

        left: position?.left ?? 0,

        visibility: position
          ? "visible"
          : "hidden",
      }}
    >

      {/* Mũi nhọn chỉ về trạm */}
      {position && (
        <span
          aria-hidden="true"
          className={s.arrow}
          style={
            position.placement === "bottom"
              ? {
                left: position.arrowOffset,
              }
              : {
                top: position.arrowOffset,
              }
          }
        />
      )}

      {/* Nội dung bên trong */}
      <div className={s.content}>

        {/* Header */}
        <div className={s.header}>

          <h1 className={s.title}>
            {heading}
          </h1>

        </div>

        {/* Danh sách */}
        <div className={s.list}>

          {/* Trạng thái đang tải */}
          {loading && (
            <div className={s.message}>
              Đang tải tài liệu...
            </div>
          )}

          {/* Trạng thái lỗi */}
          {failed && (
            <div className={s.message}>
              Không thể tải tài liệu.
            </div>
          )}

          {/* Trạng thái chưa có tài liệu */}
          {!loading &&
            !failed &&
            rows.length === 0 && (
              <div className={s.empty}>

                <FileText size={28} />

                <span>
                  Chưa có tài liệu.
                </span>

              </div>
            )}

          {/* Dữ liệu thực tế từ API */}
          {!loading &&
            !failed &&
            rows.map((row) => (

              <Link
                key={row.id}
                href={`/materials/${encodeURIComponent(row.id)}`}
                prefetch={false}
                className={s.item}
              >

                {/* Icon Word hoặc PDF */}
                <Image
                  src={type === "word"
                    ? "/images/roadmap/word-v2.png"
                    : "/images/roadmap/pdf-v2.png"}
                  alt={type === "word" ? "Icon Word" : "Icon PDF"}
                  width={34}
                  height={34}
                  className={s.icon}
                />

                {/* Tên tài liệu */}
                <span className={s.itemTitle}>
                  {row.title}
                </span>

                {/* Mũi tên điều hướng */}
                <ChevronRight
                  size={17}
                  className={s.chevron}
                  aria-hidden="true"
                />

              </Link>
            ))}

        </div>

        {/* Footer */}
        <Link
          href={`/materials?type=${type}&language=${language}`}
          className={s.footer}
        >
          Xem trong thư viện

          <ArrowRight size={14} />
        </Link>

      </div>
    </div>,

    document.body
  );
}