"use client";

import { useEffect, useRef, useState } from "react";

import { roads } from "./roadPaths";

import type { Station } from "./materials";

import AliceRabbit from "./AliceRabbit";

import styles from "./Roadmap.module.css";

// ======================================================
// 1. KHAI BÁO DỮ LIỆU ĐẦU VÀO
// ======================================================

type Props = {
  // Trạm người dùng muốn di chuyển đến
  target: Station | null;

  // Thông báo cho component cha khi thỏ đến nơi
  arrive: (station: Station) => void;
};

// ======================================================
// 2. KHAI BÁO CÁC TƯ THẾ CỦA THỎ TRÊN MOBILE
// ======================================================

/*
  front = Nhìn chếch về phía trước
  back  = Quay lưng về phía người xem

  Desktop luôn sử dụng tư thế "side"
  nên không cần đưa vào MobilePose.
*/

type MobilePose = "front" | "back";

// ======================================================
// 3. CẤU HÌNH CHUYỂN ĐỘNG CỦA THỎ ALICE
// ======================================================

/*
  Thời gian chạy mỗi chặng.

  Đơn vị: milliseconds.

  1000 = 1 giây
  1500 = 1.5 giây
  1800 = 1.8 giây
  2000 = 2 giây
  2500 = 2.5 giây

  Tăng giá trị để thỏ chạy chậm hơn.
  Giảm giá trị để thỏ chạy nhanh hơn.
*/

const RUN_DURATION = 1800;

/*
  Độ cao nhún của cơ thể khi chạy.

  0 = Không nhún
  2 = Nhún nhẹ
  3 = Nhún tự nhiên
  5 = Nhún mạnh

  Đơn vị tính theo hệ tọa độ SVG.
*/

const BOUNCE_HEIGHT = 3;

/*
  Thời gian mỗi nhịp nhún.

  Giá trị càng nhỏ thì nhịp càng nhanh.
  Giá trị càng lớn thì nhịp càng chậm.
*/

const BOUNCE_INTERVAL = 210;

// ======================================================
// 4. CẤU HÌNH VỊ TRÍ ICON TRÊN MOBILE
// ======================================================

/*
  Hệ tọa độ SVG mobile hiện tại:

  viewBox = 360 × 600

  Word nằm bên phải:
  360 × 70% = 252

  PDF nằm bên trái:
  360 × 30% = 108

  Sử dụng tọa độ X để xác định hướng quay
  của toàn bộ nhân vật.

  Khi thay đổi vị trí icon trên mobile,
  nhớ cập nhật các giá trị này.
*/

const mobileStations = {
  word: {
    x: 252,
  },

  pdf: {
    x: 108,
  },
};

/*
  Khoảng cách ngang tối thiểu để đổi hướng.

  Tránh hiện tượng thỏ bị lật qua lại liên tục
  khi đứng gần chính giữa icon.
*/

const FACE_THRESHOLD = 2;

// ======================================================
// 5. COMPONENT ĐIỀU KHIỂN THỎ ALICE
// ======================================================

export default function AliceRunner({
  target,
  arrive,
}: Props) {
  // ==================================================
  // 6. KHAI BÁO REF VÀ STATE
  // ==================================================

  /*
    Tham chiếu đến vùng chứa toàn bộ SVG
    của desktop và mobile.
  */

  const layer = useRef<HTMLDivElement>(null);

  /*
    Lưu vị trí hiện tại của thỏ.

    0 = Start
    1 = Word
    2 = PDF

    Ví dụ:

    0.5 = Đang ở giữa Start và Word
    1.5 = Đang ở giữa Word và PDF

    Sử dụng useRef để cập nhật vị trí liên tục
    mà không khiến React render lại mỗi frame.
  */

  const progress = useRef(0);

  /*
    Ghi nhớ hướng quay gần nhất trên mobile.

     1 = Quay sang phải
    -1 = Quay sang trái
  */

  const mobileFace = useRef(1);

  /*
    Lưu callback arrive mới nhất.

    Hạn chế animation bị khởi động lại
    khi component cha render lại và tạo
    một callback arrive mới.
  */

  const arriveRef = useRef(arrive);

  /*
    Quản lý trạng thái chuyển động chân và tay.

    true  = Thỏ đang chạy
    false = Thỏ đang đứng nghỉ
  */

  const [isRunning, setIsRunning] = useState(false);

  // ==================================================
  // 7. QUẢN LÝ TƯ THẾ THỎ TRÊN MOBILE
  // ==================================================

  /*
    front:

    - Đứng tại Start
    - Chạy từ Start đến Word
    - Chạy từ Word đến PDF
    - Đứng tại Word
    - Đứng tại PDF

    back:

    - Chạy từ PDF ngược lên Word
    - Đang chạy xuống PDF nhưng người dùng
      chọn quay lại Word

    Tư thế mặc định là front.
  */

  const [mobilePose, setMobilePose] =
    useState<MobilePose>("front");

  // ==================================================
  // 8. CẬP NHẬT CALLBACK ARRIVE
  // ==================================================

  useEffect(() => {
    arriveRef.current = arrive;
  }, [arrive]);

  // ==================================================
  // 9. ĐIỀU KHIỂN HÀNH TRÌNH CỦA THỎ
  // ==================================================

  useEffect(() => {
    // Lấy vùng chứa SVG
    const root = layer.current;

    // Dừng nếu component chưa sẵn sàng
    if (!root) return;

    // ================================================
    // 10. XÁC ĐỊNH ĐIỂM XUẤT PHÁT VÀ ĐIỂM ĐẾN
    // ================================================

    // Vị trí hiện tại của thỏ
    const from = progress.current;

    /*
      Xác định trạm đích.

      null = Start
      word = Word
      pdf  = PDF
    */

    const to =
      target === "word"
        ? 1
        : target === "pdf"
          ? 2
          : 0;

    /*
      Tính khoảng cách cần di chuyển.

      Start → Word = 1
      Start → PDF  = 2
      Word → PDF   = 1
      PDF → Word   = -1
      PDF → Start  = -2
    */

    const delta = to - from;

    /*
      Xác định chiều di chuyển trên đường SVG.

       1 = Chạy về phía trước
      -1 = Chạy ngược trở lại
    */

    const direction = Math.sign(delta) || 1;

    // ================================================
    // 11. XÁC ĐỊNH TƯ THẾ QUAY LƯNG
    // ================================================

    /*
      Điều kiện để Alice quay lưng:

      1. Người dùng chọn Word.
      2. Vị trí hiện tại nằm phía sau trạm Word.

      Ví dụ:

      PDF → Word
      from = 2
      to   = 1

      Đang chạy xuống PDF → quay lại Word
      from = 1.5
      to   = 1

      Cả hai trường hợp đều sử dụng "back".

      Nếu từ Start → Word thì vẫn sử dụng
      tư thế "front".
    */

    const shouldTurnBack =
      target === "word" && from > 1;

    /*
      Xác định tư thế cần sử dụng
      trong suốt hành trình hiện tại.
    */

    const runningPose: MobilePose =
      shouldTurnBack ? "back" : "front";

    // ================================================
    // 12. CHUẨN BỊ SVG DESKTOP VÀ MOBILE
    // ================================================

    /*
      Chỉ lấy các SVG trực tiếp bên trong runner.

      Tránh lấy nhầm SVG con nếu sau này
      AliceRabbit có thêm SVG bên trong.
    */

    const svgElements =
      root.querySelectorAll<SVGSVGElement>(
        ":scope > svg"
      );

    /*
      Mỗi phần tử trong roads tương ứng
      với một đường di chuyển.

      Desktop: wide
      Mobile: chế độ còn lại

      Mỗi đường sẽ có một hàm draw riêng.
    */

    const tracks = roads.map(
      ({ stops, mode }, index) => {
        // Lấy SVG tương ứng với giao diện
        const svg = svgElements[index];

        // Lấy đường SVG dùng để tính tọa độ
        const path =
          svg?.querySelector<SVGPathElement>(
            "[data-motion-path]"
          );

        // Lấy nhóm chứa toàn bộ cơ thể thỏ
        const rabbit =
          svg?.querySelector<SVGGElement>(
            "[data-runner]"
          );

        // Tránh lỗi khi SVG chưa sẵn sàng
        if (!path || !rabbit) {
          return null;
        }

        /*
          Tính tổng chiều dài của đường SVG.

          Chỉ tính một lần khi bắt đầu hành trình
          để tránh tính lại mỗi frame.
        */

        const length = path.getTotalLength();

        /*
          Tọa độ xuất phát trên đường SVG.

          Sử dụng khi thỏ quay về Start.
        */

        const startX = path.getPointAtLength(
          length * stops[0]
        ).x;

        // ============================================
        // 13. HÀM CẬP NHẬT VỊ TRÍ THỎ
        // ============================================

        return (
          value: number,
          bounce: number,
          finished: boolean,
        ) => {
          /*
            Xác định thỏ đang ở chặng nào.

            Chặng 0: Start → Word
            Chặng 1: Word → PDF
          */

          const i = value < 1 ? 0 : 1;

          /*
            Nội suy vị trí giữa hai trạm.

            stops được khai báo trong roadPaths.ts.
          */

          const fraction =
            stops[i] +
            (stops[i + 1] - stops[i]) *
            (value - i);

          /*
            Chuyển tỷ lệ di chuyển thành
            khoảng cách thực tế trên đường SVG.
          */

          const distance = length * fraction;

          /*
            Lấy tọa độ hiện tại trên đường SVG.

            x = Vị trí theo chiều ngang
            y = Vị trí theo chiều dọc
          */

          const { x, y } =
            path.getPointAtLength(distance);

          // ==========================================
          // 14. DESKTOP - GIỮ NGUYÊN LOGIC BAN ĐẦU
          // ==========================================

          if (mode === "wide") {
            /*
              Lấy hai điểm nằm trước và sau
              vị trí hiện tại của thỏ.

              Dùng để xác định đường SVG
              đang hướng sang trái hay phải.
            */

            const dx =
              path.getPointAtLength(
                distance + 1
              ).x -
              path.getPointAtLength(
                distance - 1
              ).x;

            /*
               1 = Quay sang phải
              -1 = Quay sang trái
            */

            const face =
              dx * direction < 0 ? -1 : 1;

            /*
              translate:
              Di chuyển thỏ theo đường SVG.

              scale:
              Lật toàn bộ cơ thể khi chạy ngược.

              Desktop luôn sử dụng tư thế side.
            */

            rabbit.setAttribute(
              "transform",
              `
                translate(${x} ${y - bounce})
                scale(${face} 1)
              `
            );

            // Kết thúc xử lý desktop
            return;
          }

          // ==========================================
          // 15. MOBILE - XÁC ĐỊNH VỊ TRÍ ICON
          // ==========================================

          /*
            Trên mobile, Alice có hai tư thế:

            front = Nhìn về phía trước.
            back  = Quay lưng.

            Hướng trái hoặc phải được xác định
            độc lập với tư thế nhân vật.

            Không sử dụng rotate() để tránh
            làm nghiêng toàn bộ cơ thể.
          */

          /*
            Nếu chọn Word:
            Hướng về tọa độ X của Word.

            Nếu chọn PDF:
            Hướng về tọa độ X của PDF.

            Nếu trở về Start:
            Hướng về tọa độ xuất phát.
          */

          const goalX =
            target === "word"
              ? mobileStations.word.x
              : target === "pdf"
                ? mobileStations.pdf.x
                : startX;

          /*
            Tính khoảng cách ngang giữa
            vị trí thỏ và điểm đến.

            dx > 0: Điểm đến nằm bên phải.
            dx < 0: Điểm đến nằm bên trái.
          */

          const dx = goalX - x;

          // ==========================================
          // 16. MOBILE - QUAY TOÀN BỘ CƠ THỂ
          // ==========================================

          /*
            Chỉ thay đổi hướng khi khoảng cách
            ngang lớn hơn FACE_THRESHOLD.

            Hạn chế hiện tượng lật liên tục
            khi thỏ đứng gần tâm icon.
          */

          if (Math.abs(dx) > FACE_THRESHOLD) {
            mobileFace.current =
              dx < 0 ? -1 : 1;
          }

          // ==========================================
          // 17. TƯ THẾ KHI ĐỨNG TẠI START
          // ==========================================

          /*
            Khi trở về Start,
            Alice mặc định nhìn về phía Word.
          */

          if (finished && to === 0) {
            mobileFace.current = 1;
          }

          // Lấy hướng quay hiện tại
          const face = mobileFace.current;

          // ==========================================
          // 18. CẬP NHẬT NHÂN VẬT MOBILE
          // ==========================================

          /*
            translate:
            Cập nhật vị trí và hiệu ứng nhún.

            scale:
            Lật toàn bộ cơ thể, bao gồm:

            - Đầu
            - Tai
            - Thân
            - Balo
            - Tay
            - Chân
            - Đuôi

            Tư thế front hoặc back sẽ được
            AliceRabbit.tsx quyết định dựa vào
            thuộc tính pose.

            Không sử dụng rotate().
          */

          rabbit.setAttribute(
            "transform",
            `
              translate(${x} ${y - bounce})
              scale(${face} 1)
            `
          );
        };
      }
    );

    // ================================================
    // 19. KIỂM TRA CHẾ ĐỘ GIẢM CHUYỂN ĐỘNG
    // ================================================

    /*
      Hỗ trợ người dùng bật Reduce Motion
      trong cài đặt hệ điều hành.

      Nếu được bật:

      - Bỏ qua hiệu ứng chạy.
      - Không chuyển sang tư thế quay lưng.
      - Thỏ đến trạm ngay lập tức.
    */

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    );

    // ================================================
    // 20. TÍNH THỜI GIAN DI CHUYỂN
    // ================================================

    /*
      Với RUN_DURATION = 1800ms:

      Start → Word: 1.8 giây
      Start → PDF:  3.6 giây
      Word → PDF:   1.8 giây
      PDF → Word:   1.8 giây

      Nếu người dùng đổi trạm giữa hành trình,
      thời gian được tính theo phần chặng còn lại.
    */

    const duration =
      Math.abs(delta) * RUN_DURATION;

    // Thời điểm bắt đầu animation
    const start = performance.now();

    // ID dùng để hủy animation khi cần thiết
    let frame = 0;

    // ================================================
    // 21. VÒNG LẶP ANIMATION
    // ================================================

    function tick(now: number) {
      /*
        Tính tiến độ hành trình.

        t = 0   → Bắt đầu
        t = 0.5 → Đi được một nửa
        t = 1   → Hoàn thành
      */

      const t =
        !duration || reduced.matches
          ? 1
          : Math.min(
            1,
            Math.max(
              0,
              (now - start) / duration
            )
          );

      // ============================================
      // 22. HIỆU ỨNG TĂNG TỐC VÀ GIẢM TỐC
      // ============================================

      /*
        Sử dụng hàm cos để tạo chuyển động mượt.

        Khi xuất phát:
        Thỏ tăng tốc từ từ.

        Khi gần đến trạm:
        Thỏ giảm tốc từ từ.
      */

      const easing =
        (1 - Math.cos(Math.PI * t)) / 2;

      // Tính vị trí mới của thỏ
      const value =
        t === 1
          ? to
          : from + delta * easing;

      /*
        Ghi nhớ vị trí hiện tại.

        Nếu người dùng click sang trạm khác,
        thỏ sẽ tiếp tục từ vị trí này.
      */

      progress.current = value;

      // ============================================
      // 23. HIỆU ỨNG NHÚN TOÀN BỘ CƠ THỂ
      // ============================================

      /*
        Nhún nhẹ cơ thể trong khi chạy.

        Chuyển động tay và chân được điều khiển
        bởi AliceRabbit.module.css.

        Hiệu ứng nhún áp dụng cho cả ba tư thế:

        - side
        - front
        - back

        Khi đến trạm, bounce trở về 0
        để chân thỏ tiếp xúc với mặt đường.
      */

      const bounce =
        t === 1
          ? 0
          : BOUNCE_HEIGHT *
          Math.abs(
            Math.sin(
              t *
              Math.PI *
              Math.ceil(
                duration /
                BOUNCE_INTERVAL
              )
            )
          );

      // ============================================
      // 24. CẬP NHẬT DESKTOP VÀ MOBILE
      // ============================================

      /*
        Cập nhật cả hai SVG.

        Khi người dùng thay đổi kích thước
        màn hình, hai giao diện vẫn sử dụng
        chung tiến độ di chuyển.
      */

      tracks.forEach((draw) => {
        draw?.(
          value,
          bounce,
          t === 1
        );
      });

      // ============================================
      // 25. KIỂM TRA ĐÃ ĐẾN TRẠM CHƯA
      // ============================================

      if (t < 1) {
        // Chưa đến nơi, tiếp tục animation
        frame = requestAnimationFrame(tick);

      } else {
        // ========================================
        // 26. DỪNG CHUYỂN ĐỘNG KHI ĐẾN TRẠM
        // ========================================

        // Dừng chuyển động chân và tay
        setIsRunning(false);

        /*
          Khi đến trạm, Alice quay người lại.

          Nếu đang sử dụng tư thế back,
          chuyển về front để người dùng
          nhìn thấy khuôn mặt Alice.

          Nếu đang sử dụng front,
          tiếp tục giữ nguyên tư thế.
        */

        setMobilePose("front");

        // ========================================
        // 27. HIỂN THỊ DANH SÁCH TÀI LIỆU
        // ========================================

        /*
          Thông báo cho component cha
          khi Alice đã đến Word hoặc PDF.

          Component cha sẽ chịu trách nhiệm
          hiển thị MaterialPanel.

          Khi trở về Start thì không mở tài liệu.
        */

        if (target) {
          arriveRef.current(target);
        }
      }
    }

    // ================================================
    // 28. BẮT ĐẦU ANIMATION
    // ================================================

    frame = requestAnimationFrame((now) => {
      /*
        Chỉ bật animation khi:

        - Có khoảng cách cần di chuyển.
        - Người dùng không bật Reduce Motion.
      */

      const canRun =
        duration > 0 && !reduced.matches;

      if (canRun) {
        // Bật chuyển động chân và tay
        setIsRunning(true);

        // ============================================
        // 29. CHUYỂN ĐỔI TƯ THẾ KHI XUẤT PHÁT
        // ============================================

        /*
          Start → Word:
          runningPose = "front"

          Start → PDF:
          runningPose = "front"

          Word → PDF:
          runningPose = "front"

          PDF → Word:
          runningPose = "back"

          Chỉ cập nhật tư thế khi bắt đầu chạy.
          Không cần cập nhật state mỗi frame.
        */

        setMobilePose(runningPose);
      }

      // Bắt đầu cập nhật vị trí
      tick(now);
    });

    // ================================================
    // 30. CLEANUP ANIMATION
    // ================================================

    /*
      Khi người dùng chọn trạm khác
      hoặc component bị unmount:

      - Hủy animation đang chạy.
      - Giữ lại vị trí hiện tại trong progress.
      - Tính lại tư thế cho hành trình mới.
      - Tránh nhiều animation chạy cùng lúc.
    */

    return () => {
      cancelAnimationFrame(frame);
    };

    /*
      Chỉ khởi động lại hành trình
      khi trạm đích thay đổi.

      Callback arrive được quản lý
      riêng bằng arriveRef.

      Không đưa mobilePose hoặc isRunning
      vào dependency vì chúng là kết quả
      của quá trình animation.
    */

  }, [target]);

  // ==================================================
  // 31. RENDER GIAO DIỆN THỎ ALICE
  // ==================================================

  return (
    <div
      className={styles.runner}
      ref={layer}
      aria-hidden="true"
    >
      {roads.map(({
        mode,
        width,
        height,
        d,
        size,
      }) => {
        /*
          Nhân vật được thiết kế trong hệ
          tọa độ rộng 150 và cao khoảng 160.

          Điều chỉnh tỷ lệ nhân vật theo
          kích thước desktop và mobile.

          Giá trị size lấy từ roadPaths.ts.
        */

        const scale = size / 150;

        return (
          <svg
            key={mode}
            className={styles[mode]}
            viewBox={`0 0 ${width} ${height}`}
            overflow="visible"
          >
            {/* ======================================
                32. ĐƯỜNG SVG VÔ HÌNH
            ====================================== */}

            {/*
              Dùng để tính toán tọa độ chạy.

              Đường SVG hiển thị thực tế
              được vẽ trong RoadPath.tsx.
            */}

            <path
              data-motion-path
              d={d}
              fill="none"
              stroke="none"
            />

            {/* ======================================
                33. NHÓM ĐIỀU KHIỂN VỊ TRÍ
            ====================================== */}

            {/*
              Tọa độ xuất phát ban đầu.

              Desktop: x = 81, y = 320
              Mobile:  x = 50, y = 85

              Sau khi useEffect chạy, tọa độ
              sẽ được tính từ đường SVG.
            */}

            <g
              data-runner
              transform={
                mode === "wide"
                  ? "translate(81 320)"
                  : "translate(50 85)"
              }
            >
              {/* ==================================
                  34. ĐIỀU CHỈNH KÍCH THƯỚC THỎ
              ================================== */}

              <g transform={`scale(${scale})`}>

                {/*
                  Đưa tâm bàn chân về tọa độ (0,0).

                  X = -75:
                  Căn giữa nhân vật.

                  Y = -158:
                  Đặt chân lên mặt đường.

                  Cả ba tư thế side, front và back
                  đều sử dụng chung điểm neo này.
                */}

                <g transform="translate(-75 -158)">

                  {/* ==============================
                      35. LỰA CHỌN TƯ THẾ NHÂN VẬT
                  ============================== */}

                  {/*
                    DESKTOP:

                    pose = "side"

                    Luôn sử dụng nhân vật
                    nhìn ngang như thiết kế cũ.


                    MOBILE:

                    pose = "front"

                    Alice nhìn chếch về phía trước
                    khi chạy xuống hoặc đứng nghỉ.

                    pose = "back"

                    Alice quay lưng khi chạy
                    từ PDF ngược lên Word.


                    RUNNING:

                    true  = Chuyển động chân tay.
                    false = Đứng nghỉ.
                  */}

                  <AliceRabbit
                    running={isRunning}
                    pose={
                      mode === "wide"
                        ? "side"
                        : mobilePose
                    }
                  />

                </g>
              </g>
            </g>
          </svg>
        );
      })}
    </div>
  );
}