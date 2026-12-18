import "server-only";

import { cleanActivityHtml } from "@/lib/activities/validation";

export function normalizeWritingHtml(contentHtml: unknown, text: string) {
  const html = typeof contentHtml === "string"
    ? contentHtml
    : `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>")}</p>`;
  return cleanActivityHtml(html);
}
