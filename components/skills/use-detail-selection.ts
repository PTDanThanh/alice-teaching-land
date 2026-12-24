"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export const skillDetailParams = ["lessonId", "topicId", "readingId"] as const;
export type SkillDetailParam = (typeof skillDetailParams)[number];

export function useDetailSelection(param: SkillDetailParam) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  function updateSelection(id: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("resume");
    params.delete("transcript");
    for (const detailParam of skillDetailParams) {
      params.delete(detailParam);
    }
    if (id) params.set(param, id);

    const query = params.toString();
    const href = query ? `${pathname}?${query}` : pathname;
    if (id) {
      router.push(href, { scroll: false });
    } else {
      router.replace(href, { scroll: false });
    }
  }

  return {
    selectedId: searchParams.get(param),
    openDetail: (id: string) => updateSelection(id),
    closeDetail: () => updateSelection(null),
  };
}

export function useResumePosition(total: number) {
  const params = useSearchParams();
  const position = Number(params.get("resume")) - 1;
  return {
    index: Number.isSafeInteger(position) && position >= 0 && position < total ? position : 0,
    transcript: params.get("transcript") === "1",
  };
}
