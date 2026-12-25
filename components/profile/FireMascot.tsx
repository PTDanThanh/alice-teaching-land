"use client";

import { useId } from "react";

import styles from "./FireMascot.module.css";

// ======================================================
// 01. KHAI BÁO CÁC TRẠNG THÁI CỦA MASCOT
// ======================================================

export type FireMascotMood =
  | "idle"        // Trạng thái bình thường
  | "happy"       // Trạng thái vui vẻ
  | "celebrate";  // Chúc mừng tăng chuỗi

// ======================================================
// 02. KHAI BÁO PROPS
// ======================================================

interface FireMascotProps {
  // Chiều rộng của mascot
  size?: number;

  // Trạng thái biểu cảm
  mood?: FireMascotMood;

  // Cho phép tùy chỉnh CSS từ component cha
  className?: string;

  // Bật hoặc tắt animation
  animated?: boolean;
}

// ======================================================
// 03. COMPONENT MASCOT NGỌN LỬA
// ======================================================

export default function FireMascot({
  size = 48,
  mood = "idle",
  className = "",
  animated = true,
}: FireMascotProps) {

  /*
    IMPORTANT:

    Mascot có thể xuất hiện đồng thời tại:

    - Header
    - Dropdown
    - Profile
    - Thông báo chúc mừng

    Nếu các SVG sử dụng cùng một ID gradient,
    trình duyệt có thể tham chiếu nhầm màu sắc
    giữa các SVG.

    useId() tạo ID riêng cho từng instance.
  */

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const fireId = `fire-${uid}`;
  const lightId = `light-${uid}`;
  const pawId = `paw-${uid}`;
  const irisId = `iris-${uid}`;
  const eyeId = `eye-${uid}`;

  // Kiểm tra trạng thái chúc mừng
  const celebrating = mood === "celebrate";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"

      // Hệ tọa độ gốc của nhân vật
      viewBox="0 0 200 220"

      // Giữ đúng tỷ lệ khi thay đổi kích thước
      width={size}
      height={size * 1.1}

      aria-hidden="true"
      focusable="false"

      className={`
        ${styles.mascot}
        ${animated ? styles.animated : ""}
        ${styles[mood]}
        ${className}
      `}
    >

      {/* ==============================================
          04. KHAI BÁO GRADIENT
      ============================================== */}

      <defs>

        {/* Màu sắc thân ngọn lửa */}

        <radialGradient
          id={fireId}
          cx="55%"
          cy="68%"
          r="61%"
        >

          <stop
            offset="0%"
            stopColor="#FFB927"
          />

          <stop
            offset="56%"
            stopColor="#FF7712"
          />

          <stop
            offset="86%"
            stopColor="#FF4220"
          />

          <stop
            offset="100%"
            stopColor="#F7262C"
          />

        </radialGradient>

        {/* Vùng màu sáng bên trong khuôn mặt */}

        <linearGradient
          id={lightId}
          x1="0%"
          y1="0%"
          x2="0%"
          y2="100%"
        >

          <stop
            offset="0%"
            stopColor="#FFE875"
          />

          <stop
            offset="100%"
            stopColor="#FF9416"
          />

        </linearGradient>

        {/* Màu tay và chân */}

        <linearGradient
          id={pawId}
          x1="0%"
          y1="0%"
          x2="30%"
          y2="100%"
        >

          <stop
            offset="0%"
            stopColor="#ED3020"
          />

          <stop
            offset="100%"
            stopColor="#FF9410"
          />

        </linearGradient>

        {/* Màu nâu của mắt */}

        <linearGradient
          id={irisId}
          x1="0%"
          y1="0%"
          x2="0%"
          y2="100%"
        >

          <stop
            offset="0%"
            stopColor="#291229"
          />

          <stop
            offset="72%"
            stopColor="#581624"
          />

          <stop
            offset="100%"
            stopColor="#BC461C"
          />

        </linearGradient>

        {/* ============================================
            THIẾT KẾ MỘT CON MẮT

            Dùng lại bằng thẻ <use>
            để hai mắt có cùng hình dạng.
        ============================================ */}

        <g id={eyeId}>

          {/* Lòng trắng */}

          <ellipse
            rx="18"
            ry="23"
            fill="#FFFDF6"
          />

          {/* Con ngươi */}

          <ellipse
            rx="13"
            ry="18"
            fill={`url(#${irisId})`}
          />

          {/* Ánh sáng lớn */}

          <ellipse
            cx="-4"
            cy="-7"
            rx="5.6"
            ry="6.6"
            fill="#FFFFFF"
          />

          {/* Ánh sáng nhỏ */}

          <circle
            cx="6"
            cy="6"
            r="3"
            fill="#FFFFFF"
          />

        </g>

      </defs>

      {/* ==============================================
          05. BÓNG DƯỚI CHÂN
          
          Bóng nằm ngoài nhóm jump để khi mascot
          nhảy lên thì bóng vẫn nằm dưới mặt đất.
      ============================================== */}

      <ellipse
        className={styles.shadow}
        cx="100"
        cy="204"
        rx="65"
        ry="6"
        fill="#702337"
        opacity="0.12"
      />

      {/* ==============================================
          06. HIỆU ỨNG CHÚC MỪNG
      ============================================== */}

      {celebrating && (

        <g
          fill="#FFB800"
          className={styles.sparkles}
        >

          {/* Tia sáng bên trái */}

          <path
            className={styles.sparkleLeft}
            d="
              M26 48
              L30 60
              L42 64
              L30 68
              L26 80
              L22 68
              L10 64
              L22 60
              Z
            "
          />

          {/* Tia sáng bên phải */}

          <path
            className={styles.sparkleRight}
            d="
              M173 28
              L177 40
              L189 44
              L177 48
              L173 60
              L169 48
              L157 44
              L169 40
              Z
            "
          />

          <circle
            cx="182"
            cy="87"
            r="4"
            fill="#FFCA28"
          />

          <circle
            cx="32"
            cy="24"
            r="3"
            fill="#FF9F1C"
          />

        </g>
      )}

      {/* ==============================================
          07. NHÓM ĐIỀU KHIỂN NHẢY

          Điều khiển toàn bộ nhân vật.
      ============================================== */}

      <g className={styles.jump}>

        {/* Nhóm điều khiển nhịp thở */}

        <g className={styles.breathe}>

          {/* ==========================================
              08. CHÂN TRÁI
          ========================================== */}

          <g className={styles.leftFoot}>

            <path
              fill={`url(#${pawId})`}
              d="
                M62 168
                H93
                V194
                Q93 203 84 203
                H59
                Q47 200 58 189
                Z
              "
            />

          </g>

          {/* ==========================================
              09. CHÂN PHẢI
          ========================================== */}

          <g className={styles.rightFoot}>

            <path
              fill={`url(#${pawId})`}
              d="
                M138 168
                H107
                V194
                Q107 203 116 203
                H141
                Q153 200 142 189
                Z
              "
            />

          </g>

          {/* ==========================================
              10. TAY TRÁI
          ========================================== */}

          <g className={styles.leftArm}>

            <path
              fill={`url(#${pawId})`}
              d="
                M39 111
                Q-5 168 33 174
                Q58 171 54 126
                Z
              "
            />

          </g>

          {/* ==========================================
              11. TAY PHẢI

              Tay này sẽ có animation vẫy chào.
          ========================================== */}

          <g className={styles.rightArm}>

            <path
              fill={`url(#${pawId})`}
              d="
                M150 126
                Q164 108 182 145
                C198 178 159 184 155 155
                Z
              "
            />

          </g>

          {/* ==========================================
              12. ĐỈNH NGỌN LỬA

              Tách riêng khỏi khuôn mặt
              để ngọn lửa có thể đung đưa.
          ========================================== */}

          <g className={styles.flameTip}>

            <path
              fill="#FF4820"
              d="
                M38 104
                Q40 81 54 46
                Q56 41 60 47
                L73 61

                C82 42 103 38 110 25
                Q114 19 118 27

                L132 61
                L146 48

                Q151 43 151 52
                Q150 73 165 104
                Z
              "
            />

            {/* Ánh sáng bên trong ngọn lửa */}

            <path
              fill="#FF9A23"
              d="
                M87 63
                Q107 45 112 34
                Q118 53 114 62
                Z
              "
            />

          </g>

          {/* ==========================================
              13. THÂN NHÂN VẬT
          ========================================== */}

          <path
            fill={`url(#${fireId})`}
            d="
              M34 97
              Q42 76 53 64
              Q66 71 75 68
              Q100 47 125 61
              Q137 63 149 58
              Q153 73 165 96

              C199 166 155 186 100 186
              S2 166 34 97
              Z
            "
          />

          {/* ==========================================
              14. VÙNG SÁNG TRÊN KHUÔN MẶT
          ========================================== */}

          <path
            fill={`url(#${lightId})`}
            d="
              M49 112

              Q56 98 78 92
              Q98 86 104 68
              Q119 80 121 91
              Q152 94 157 125

              C166 182 49 191 43 141

              Q41 124 49 112
              Z
            "
          />

          {/* ==========================================
              15. LÔNG MÀY
          ========================================== */}

          <g className={styles.eyebrows}>

            <path
              stroke="#952136"
              fill="none"
              strokeWidth="5"
              strokeLinecap="round"
              d="
                M58 94
                Q65 87 76 89

                M124 89
                Q135 87 142 94
              "
            />

          </g>

          {/* ==========================================
              16. ĐÔI MẮT

              CSS scaleY sẽ tạo hiệu ứng chớp mắt.
          ========================================== */}

          <g className={styles.eyes}>

            {/* Mắt trái */}

            <use
              href={`#${eyeId}`}
              x="73"
              y="120"
            />

            {/* Mắt phải */}

            <use
              href={`#${eyeId}`}
              x="127"
              y="120"
            />

          </g>

          {/* ==========================================
              17. MÁ HỒNG
          ========================================== */}

          <g fill="#FF6441">

            <ellipse
              cx="49"
              cy="142"
              rx="10"
              ry="5"
            />

            <ellipse
              cx="151"
              cy="142"
              rx="10"
              ry="5"
            />

          </g>

          {/* ==========================================
              18. MIỆNG CƯỜI
          ========================================== */}

          <g className={styles.mouth}>

            {/* Khoang miệng */}

            <path
              fill="#79172A"
              d="
                M87 144
                Q100 148 113 144
                C112 165 88 165 87 144
                Z
              "
            />

            {/* Lưỡi */}

            <path
              fill="#FF7580"
              d="
                M91 155
                Q99 148 109 155
                Q100 165 91 155
                Z
              "
            />

          </g>

        </g>

      </g>

    </svg>
  );
}