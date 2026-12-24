import { Suspense } from "react";
import { SkillTabs } from "./skill-tabs";

export default function SkillsHub() {
  // SkillTabs đọc URL trong Suspense để chọn đúng banner ngay khi mở liên kết.
  return (
    <div className="min-h-screen bg-gradient-to-b from-[#faf8ff] via-white to-white">
      <section
        className="mx-auto max-w-7xl px-4 pb-20 pt-4 sm:px-6 lg:px-8"
        aria-label="Luyện kỹ năng ngoại ngữ"
      >
        <Suspense fallback={<p role="status">Đang tải kỹ năng…</p>}>
          <SkillTabs />
        </Suspense>
      </section>
    </div>
  );
}
