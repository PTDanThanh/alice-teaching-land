import { notFound } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import KnowledgeAdmin from "@/components/admin/knowledge/KnowledgeAdmin";

export default async function KnowledgePage() {
  const user = await getCurrentSessionUser();
  if (!user || user.role !== "admin") notFound();
  return <KnowledgeAdmin />;
}
