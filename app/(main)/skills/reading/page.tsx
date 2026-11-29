import { Suspense } from "react";
import type { Metadata } from "next";
import ReadingPractice from "@/components/skills/reading-practice";

export const metadata: Metadata = {
    title: "Reading | Alice In Teachingland",
};

export default function Page() {
    return (
        <Suspense fallback={<p role="status">Đang tải bài luyện đọc…</p>}>
            <ReadingPractice />
        </Suspense>
    );
}