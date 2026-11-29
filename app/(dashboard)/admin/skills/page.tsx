"use client";

import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BookOpenText, Headphones, Mic, PenLine } from "lucide-react";

import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";

import SkillAdmin from "@/components/admin/skills/skill-admin";
import SpeakingAdmin from "@/components/admin/skills/speaking-admin";
import ReadingAdmin from "@/components/admin/skills/reading-admin";

const sections = [
  { value: "listening", label: "Listening", icon: Headphones },
  { value: "speaking", label: "Speaking", icon: Mic },
  { value: "reading", label: "Reading", icon: BookOpenText },
  { value: "writing", label: "Writing", icon: PenLine },
] as const;

export default function AdminSkillsPage() {
  return (
    <Suspense fallback={<p role="status">Đang tải quản lý kỹ năng…</p>}>
      <AdminSkillsTabs />
    </Suspense>
  );
}

function AdminSkillsTabs() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requestedTab = searchParams.get("tab");
  const activeTab =
    sections.find((section) => section.value === requestedTab)?.value ??
    "listening";

  function handleTabChange(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", value);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={handleTabChange}
      className="w-full min-w-0 space-y-6"
    >
      <div className="overflow-x-auto border-b border-slate-200">
        <TabsList
          aria-label="Quản lý kỹ năng"
          className="h-auto w-full min-w-max justify-start gap-8 rounded-none bg-transparent p-0"
        >
          {sections.map(({ value, label, icon: Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="group relative flex shrink-0 items-center gap-2 rounded-none border-0 bg-transparent px-1 py-3 text-sm font-medium text-slate-500 shadow-none transition-colors hover:text-[#5143EF] data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-[#5143EF] data-[state=active]:shadow-none"
            >
              <Icon
                className="h-4 w-4 text-slate-400 group-data-[state=active]:text-[#5143EF]"
                aria-hidden="true"
              />
              {label}
              <span
                className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-0.5 bg-[#5143EF] group-data-[state=active]:block"
                aria-hidden="true"
              />
            </TabsTrigger>
          ))}
        </TabsList>
      </div>

      <TabsContent value="listening" className="mt-0">
        <SkillAdmin />
      </TabsContent>

      <TabsContent
        value="speaking"
        forceMount
        className="mt-0 data-[state=inactive]:hidden"
      >
        <SpeakingAdmin />
      </TabsContent>

      <TabsContent value="reading" className="mt-0">
        <ReadingAdmin />
      </TabsContent>

      <TabsContent value="writing" className="mt-0">
        <PendingSection title="Writing" />
      </TabsContent>
    </Tabs>
  );
}

function PendingSection({ title }: { title: string }) {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6">
      <h2 className="text-xl font-bold text-slate-900">{title}</h2>
      <p className="mt-2 text-sm text-slate-500">
        Giao diện quản lý đang được phát triển.
      </p>
    </section>
  );
}