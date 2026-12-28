// Chỉ dùng thời gian đã trôi qua trên thiết bị. Đồng hồ hệ thống
// giúp phát hiện máy ngủ khi performance.now() tạm dừng.
export function createVisitSync(
  signal: AbortSignal,
  visible: () => boolean,
  request: () => Promise<number>,
) {
  let busy = false;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 2000;
  let due = () => true;

  function cancelRetry() {
    clearTimeout(retry);
    retry = undefined;
  }

  signal.addEventListener("abort", cancelRetry, { once: true });

  async function sync() {
    if (signal.aborted || stopped || busy || retry !== undefined || !visible() || !due()) return;

    busy = true;
    const start = performance.now();
    const wall = Date.now();
    try {
      const remaining = await request();
      if (signal.aborted) return;
      if (!Number.isFinite(remaining) || remaining <= 0) throw new Error("Invalid visit interval");

      // Không đặt timer cộng ngày mới. Chờ tương tác tiếp theo.
      due = () => performance.now() - start >= remaining || Date.now() - wall >= remaining;
      delay = 2000;
    } catch (error) {
      if (signal.aborted) return;
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        stopped = true;
        return;
      }
      // Sau 5 lần thử tự động, chờ tương tác hoặc sự kiện online
      // để tránh một tab bỏ quên gửi yêu cầu suốt đêm.
      const automatic = delay < 60000;
      retry = setTimeout(() => {
        retry = undefined;
        if (automatic) void sync();
      }, delay);
      delay = Math.min(delay * 2, 60000);
    } finally {
      busy = false;
    }
  }

  function online() {
    cancelRetry();
    void sync();
  }

  return { sync, online };
}
