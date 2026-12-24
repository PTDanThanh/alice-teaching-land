
"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BookOpenText,
  Headphones,
  Mic2,
  PenLine,
} from "lucide-react";

import { SkillBanner } from "./skill-banner";
import ListeningDictation from "./listening-dictation";
import SpeakingPractice from "./speaking-practice";
import ReadingPractice from "./reading-practice";
import { WritingCatalog } from "./WritingCatalog";
import { skillDetailParams } from "./use-detail-selection";

export type SkillKey =
  | "listening"
  | "speaking"
  | "reading"
  | "writing";

const skills = [
  {
    key: "listening",
    title: "Listening",
    icon: Headphones,
    color: "text-violet-600",
    active: "border-violet-300 bg-violet-50",
  },
  {
    key: "speaking",
    title: "Speaking",
    icon: Mic2,
    color: "text-rose-600",
    active: "border-rose-300 bg-rose-50",
  },
  {
    key: "reading",
    title: "Reading",
    icon: BookOpenText,
    color: "text-sky-600",
    active: "border-sky-300 bg-sky-50",
  },
  {
    key: "writing",
    title: "Writing",
    icon: PenLine,
    color: "text-amber-600",
    active: "border-amber-300 bg-amber-50",
  },
] as const;

export function SkillTabs() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  const requestedTab = searchParams.get("tab");
  const currentSkill =
    skills.find((skill) => skill.key === requestedTab) ?? skills[0];

  const activeTab = currentSkill.key;

  function selectTab(tab: SkillKey) {
    if (tab === activeTab) return;

    const params = new URLSearchParams(searchParams.toString());
    params.delete("resume");
    params.delete("transcript");
    for (const detailParam of skillDetailParams) {
      params.delete(detailParam);
    }
    params.set("tab", tab);

    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="space-y-5">
      {/* Dùng chung activeTab cho banner và nội dung, kể cả khi tải lại trang. */}
      <SkillBanner skill={activeTab} />

      {/* Navigation tabs */}
      <div
        role="tablist"
        aria-label="Language skills"
        className="grid grid-cols-2 gap-3 md:grid-cols-4"
      >
        {skills.map((skill) => {
          const Icon = skill.icon;
          const isActive = activeTab === skill.key;

          return (
            <button
              key={skill.key}
              id={`tab-${skill.key}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls="skill-panel"
              onClick={() => selectTab(skill.key)}
              className={`
                group relative flex flex-col
                items-center justify-center
                gap-3 rounded-2xl border
                px-4 py-5 text-center
                transition-all duration-200
                focus-visible:outline-2
                focus-visible:outline-violet-500
                ${isActive
                  ? `${skill.active} shadow-sm`
                  : "border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm"
                }
              `}
            >
              <Icon
                className={`h-7 w-7 ${skill.color}`}
                aria-hidden="true"
              />

              <span
                className={`text-sm font-semibold sm:text-base ${isActive
                  ? "text-slate-950"
                  : "text-slate-600"
                  }`}
              >
                {skill.title}
              </span>

              {isActive && (
                <span
                  className="absolute bottom-0 h-1 w-12 rounded-t-full bg-violet-500"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Active skill content */}
      <section
        id="skill-panel"
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
        className="min-w-0 pt-2 sm:p-6"
      >
        {activeTab === "listening" ? (
          <ListeningDictation />
        ) : activeTab === "speaking" ? (
          <SpeakingPractice />
        ) : activeTab === "reading" ? (
          <ReadingPractice />
        ) : activeTab === "writing" ? (
          <WritingCatalog />
        ) : (
          null
        )}
      </section>
    </div>
  );
}
