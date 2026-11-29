""
import { Suspense } from "react";
import type { Metadata } from "next";
import SpeakingPractice from "@/components/skills/speaking-practice";

export const metadata: Metadata = { title: "Speaking | Alice In Teachingland" };
export default function Page() {
  return (
    <Suspense fallback={<p role="status">Đang tải bài luyện nói…</p>}>
      <SpeakingPractice />
    </Suspense>
  );
}
