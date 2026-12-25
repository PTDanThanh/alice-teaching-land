// ======================================================
// VISIT STREAK
// Thuật toán quản lý chuỗi ngày truy cập
// ======================================================

export type Streak = {
  // Ngày truy cập gần nhất theo định dạng YYYY-MM-DD
  lastDay: string;

  // Số ngày liên tiếp hiện tại
  current: number;

  // Kỷ lục chuỗi dài nhất từng đạt được
  longest: number;

  // Tổng số ngày truy cập khác nhau
  total: number;

  // Danh sách ngày đã truy cập trong 7 ngày gần nhất
  recent: string[];
};

// ======================================================
// 01. XÁC ĐỊNH NGÀY THEO MÚI GIỜ VIỆT NAM
// ======================================================

/*
  Sử dụng múi giờ Việt Nam để tính ngày.

  Ví dụ:

  UTC:       2026-12-24 17:00
  Việt Nam:  2026-12-25 00:00

  Khi đó hệ thống phải ghi nhận ngày 25/12.

  sv-SE giúp định dạng ngày thành YYYY-MM-DD.
*/

const vietnam = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function visitDay(now: Date): string {
  return vietnam.format(now);
}

// ======================================================
// 02. CỘNG HOẶC TRỪ NGÀY
// ======================================================

/*
  Ví dụ:

  shiftDay("2026-12-24", -1)
  => "2026-12-23"

  shiftDay("2026-12-31", 1)
  => "2027-01-01"

  Dùng UTC để thực hiện phép tính trên ngày lịch
  đã được chuyển sang giờ Việt Nam.
*/

export function shiftDay(
  day: string,
  offset: number,
): string {
  const date = new Date(
    day + "T00:00:00Z"
  );

  date.setUTCDate(
    date.getUTCDate() + offset
  );

  return date.toISOString().slice(0, 10);
}

// ======================================================
// 03. THUẬT TOÁN TÍNH CHUỖI
// ======================================================

/*
  old:
  Dữ liệu chuỗi hiện tại trong Database.

  day:
  Ngày truy cập hiện tại do server xác định.

  Trường hợp:

  1. Chưa từng truy cập
     => Chuỗi = 1

  2. Đã truy cập hôm nay
     => Giữ nguyên

  3. Lần gần nhất là hôm qua
     => Chuỗi + 1

  4. Bỏ lỡ ít nhất một ngày
     => Chuỗi = 1 khi quay lại
*/

export function recordVisit(
  old: Streak | null,
  day: string,
): Streak {

  // --------------------------------------------------
  // Không cộng trùng trong cùng một ngày.
  //
  // Đồng thời bỏ qua request cũ đến muộn
  // để tránh ghi đè dữ liệu của ngày mới.
  // --------------------------------------------------

  if (old && old.lastDay >= day) {
    return old;
  }

  // Xác định ngày hôm qua
  const yesterday = shiftDay(day, -1);

  // --------------------------------------------------
  // Kiểm tra tính liên tục của chuỗi
  // --------------------------------------------------

  const current =
    old && old.lastDay === yesterday
      ? old.current + 1
      : 1;

  // --------------------------------------------------
  // Chỉ lưu lịch sử của 7 ngày gần nhất.
  //
  // Hôm nay + 6 ngày trước đó.
  // --------------------------------------------------

  const cutoff = shiftDay(day, -6);

  const previousDays =
    old?.recent ?? [];

  const recent = previousDays.filter(
    (date) => date >= cutoff
  );

  return {
    // Cập nhật ngày truy cập cuối cùng
    lastDay: day,

    // Chuỗi hiện tại
    current,

    // Giữ nguyên kỷ lục dù chuỗi bị mất
    longest: Math.max(
      old?.longest ?? 0,
      current
    ),

    // Mỗi ngày chỉ tăng một lần
    total: (old?.total ?? 0) + 1,

    // Thêm ngày hiện tại vào lịch sử
    recent: [
      ...recent,
      day,
    ],
  };
}

// ======================================================
// 04. XỬ LÝ NHIỀU REQUEST ĐỒNG THỜI
// ======================================================

/*
  Ví dụ người dùng mở cùng lúc:

  - Tab Chrome thứ nhất
  - Tab Chrome thứ hai
  - Safari
  - Điện thoại

  Các thiết bị có thể đồng thời gửi request.

  Nếu chỉ đọc rồi ghi Database thông thường,
  nhiều request có thể cùng nhận mình là
  request đầu tiên trong ngày.

  Giải pháp:

  1. Đọc dữ liệu hiện tại.
  2. Tính dữ liệu mới.
  3. Chỉ lưu nếu lastDay chưa thay đổi.
  4. Nếu có request khác đã lưu trước,
     đọc lại dữ liệu và kiểm tra lại.

  Kỹ thuật này gọi là Optimistic Concurrency Control.
*/

export async function checkIn(
  day: string,

  // Hàm đọc Database
  read: () => Promise<Streak | null>,

  // Hàm lưu Database có điều kiện
  save: (
    expected: string | null,
    next: Streak,
  ) => Promise<boolean>,
) {

  // Giới hạn số lần thử để tránh vòng lặp vô hạn
  for (
    let attempt = 0;
    attempt < 5;
    attempt++
  ) {
    // Đọc dữ liệu hiện tại
    const old = await read();

    // Tính chuỗi mới
    const next = recordVisit(old, day);

    // ------------------------------------------------
    // Nếu recordVisit trả về cùng object,
    // nghĩa là hôm nay đã được ghi nhận.
    // ------------------------------------------------

    if (next === old) {
      return {
        streak: next,
        added: false,
      };
    }

    // ------------------------------------------------
    // Chỉ lưu khi dữ liệu Database vẫn đúng
    // với dữ liệu vừa đọc.
    // ------------------------------------------------

    const success = await save(
      old?.lastDay ?? null,
      next
    );

    if (success) {
      return {
        streak: next,
        added: true,
      };
    }

    // Nếu lưu thất bại vì request khác đã cập nhật,
    // tiếp tục vòng lặp để đọc lại Database.
  }

  throw new Error(
    "Không thể đồng bộ chuỗi truy cập"
  );
}