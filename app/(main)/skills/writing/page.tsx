import type { Metadata } from "next";
import { WritingCatalog } from "@/components/skills/WritingCatalog";

export const metadata: Metadata = { title: "Writing | Alice In Teachingland" };
export default function Page() { return <WritingCatalog />; }
