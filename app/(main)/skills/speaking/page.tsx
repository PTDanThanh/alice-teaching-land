""
import type { Metadata } from "next";
import SpeakingPractice from "@/components/skills/speaking-practice";

export const metadata: Metadata = { title: "Speaking | Alice In Teachingland" };
export default function Page() {
  return <SpeakingPractice />;
}
