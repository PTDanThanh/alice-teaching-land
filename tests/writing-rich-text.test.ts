import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeWritingHtml } from "../lib/writing/content";

test("sanitizes rich Writing content before storing it", () => {
  const html = normalizeWritingHtml(
    '<p style="text-align:center">Bonjour <strong>le monde</strong></p><img src="https://example.com/image.png" onerror="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">lien</a>',
    "",
  );

  assert.match(html, /<strong>le monde<\/strong>/);
  assert.match(html, /text-align:center/);
  assert.doesNotMatch(html, /onerror|<script|javascript:/i);
});

test("converts legacy plain-text drafts to escaped editor HTML", () => {
  const html = normalizeWritingHtml(undefined, "<script>\n&");

  assert.equal(html, "<p>&lt;script&gt;<br />&amp;</p>");
});
