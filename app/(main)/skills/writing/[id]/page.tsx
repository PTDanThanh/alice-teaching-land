import type { Metadata } from "next";
import { WritingWorkspace } from "@/components/skills/WritingWorkspace";

export const metadata: Metadata = { title: "Bài luyện Writing | Alice In Teachingland" };

export default async function Page({ params }: PageProps<"/skills/writing/[id]">) {
  const { id } = await params;
  return <WritingWorkspace id={id} />;
}
