import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createReadingSentenceAudioAdminPost,
  createReadingSentenceAudioStudentGet,
} from "../lib/reading/sentence-audio-handlers";
import { manifestId } from "../lib/reading/sentence-storage";
import { splitReadingSentences } from "../lib/reading/sentences";

const materialId = "d1160acd-51cd-4be9-a925-0e63e4d71633";
const chapterId = "a1160acd-51cd-4be9-a925-0e63e4d71633";
const wav = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.alloc(4),
  Buffer.from("WAVE"),
  Buffer.alloc(44),
]);

function createHarness(language: "en" | "fr" = "en") {
  let currentVersion = 4;
  let draftText = "Hello, I'm Thanh. Today I feel happy.";
  let currentRevisionId = "reading:v4";
  let publishedText = draftText;
  let user: { role: string } | null = { role: "admin" };
  let onSynthesize: () => void = () => {};
  const manifest = new Map<string, string>();
  const objects = new Map<string, Buffer>();
  const synthesized: Array<{ text: string; language: string }> = [];
  const storage = {
    manifestId,
    audioKey: async (id: string) => manifest.get(id),
    signedAudio: async (key: string) => `https://r2.test/${key}`,
  };
  const post = createReadingSentenceAudioAdminPost({
    ...storage,
    getCurrentSessionUser: async () => user,
    findDraft: async () => ({
      version: currentVersion,
      draft: {
        language,
        chapters: [{ id: chapterId, text: draftText }],
      },
    }),
    storeAudio: async (id, audio) => {
      const key = `reading/sentence-audio/${objects.size}.wav`;
      objects.set(key, audio);
      manifest.set(id, key);
      return key;
    },
    synthesize: async (text, language) => {
      synthesized.push({ text, language });
      onSynthesize();
      return wav;
    },
  });
  const get = createReadingSentenceAudioStudentGet({
    ...storage,
    isPublishedRevision: async (_id, revisionId) =>
      revisionId === currentRevisionId,
    findRevision: async (_id, revisionId) =>
      revisionId === currentRevisionId
        ? {
            language,
            chapters: [{ id: chapterId, text: publishedText }],
          }
        : null,
  });

  return {
    handlers: { POST: post, GET: get },
    manifest,
    objects,
    synthesized,
    changeDraft(text: string, version: number) {
      draftText = text;
      currentVersion = version;
    },
    publish(revisionId: string) {
      currentRevisionId = revisionId;
      publishedText = draftText;
    },
    onSynthesize(callback: () => void) {
      onSynthesize = callback;
    },
    setUser(next: { role: string } | null) {
      user = next;
    },
  };
}

function adminRequest(body: unknown) {
  return new Request("http://localhost/api/admin/reading/audio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function studentRequest(revisionId: string, sentenceId = "0") {
  const query = new URLSearchParams({
    revisionId,
    chapterId,
    sentenceId,
  });
  return new Request(
    `http://localhost/api/skills/reading/${materialId}/sentence-audio?${query}`,
  );
}

test("sentence splitting keeps Mr.Smith and Mr. Smith within one sentence", () => {
  for (const text of [
    "Mr.Smith arrived. Next sentence.",
    "Mr. Smith arrived. Next sentence.",
  ]) {
    assert.deepEqual(
      splitReadingSentences(text).map((sentence) => sentence.text),
      ["Mr." + (text.includes("Mr. ") ? " " : "") + "Smith arrived.", "Next sentence."],
    );
  }
});

test("admin generates audio from the saved draft and persists it once", async () => {
  const harness = createHarness();
  const response = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );
  const first = await response.json();

  assert.equal(response.status, 200);
  assert.equal(typeof first.url, "string");
  assert.deepEqual(harness.synthesized, [
    { text: "Hello, I'm Thanh.", language: "en" },
  ]);
  assert.equal(harness.manifest.size, 1);
  assert.equal(harness.objects.size, 1);

  const cachedResponse = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(cachedResponse.status, 200);
  assert.equal(harness.synthesized.length, 1);
});

test("admin selects the French Piper voice from the saved draft language", async () => {
  const harness = createHarness("fr");
  const response = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(harness.synthesized, [
    { text: "Hello, I'm Thanh.", language: "fr" },
  ]);
});

test("admin rejects an outdated draft version without generating audio", async () => {
  const harness = createHarness();
  const response = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 3 }),
    { params: Promise.resolve({ id: materialId }) },
  );

  assert.equal(response.status, 409);
  assert.equal(harness.synthesized.length, 0);
  assert.equal(harness.objects.size, 0);
});

test("admin route rejects unauthenticated and non-admin users", async () => {
  const harness = createHarness();
  harness.setUser(null);
  const unauthenticated = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(unauthenticated.status, 401);

  harness.setUser({ role: "student" });
  const forbidden = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(forbidden.status, 403);
  assert.equal(harness.synthesized.length, 0);
});

test("admin rejects a draft changed while Piper is generating", async () => {
  const harness = createHarness();
  harness.onSynthesize(() => {
    harness.changeDraft("A changed sentence.", 5);
  });
  const response = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );

  assert.equal(response.status, 409);
  assert.equal(harness.objects.size, 0);
});

test("published audio redirects to the current revision and rejects an old revision", async () => {
  const harness = createHarness();
  const generate = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "0", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(generate.status, 200);

  const oldRevision = await harness.handlers.GET(
    studentRequest("reading:v3"),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(oldRevision.status, 404);

  const currentRevision = await harness.handlers.GET(
    studentRequest("reading:v4"),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(currentRevision.status, 302);
  assert.equal(
    currentRevision.headers.get("location"),
    "https://r2.test/reading/sentence-audio/0.wav",
  );
});

test("changed draft text gets a new manifest and published audio", async () => {
  const harness = createHarness();
  await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "1", version: 4 }),
    { params: Promise.resolve({ id: materialId }) },
  );

  harness.changeDraft("Hello, I'm Thanh. Today I feel calm.", 5);
  const unpublishedRevision = await harness.handlers.GET(
    studentRequest("reading:v5", "1"),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(unpublishedRevision.status, 404);

  harness.publish("reading:v5");
  const oldRevision = await harness.handlers.GET(
    studentRequest("reading:v4", "1"),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(oldRevision.status, 404);

  const currentWithoutAudio = await harness.handlers.GET(
    studentRequest("reading:v5", "1"),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(currentWithoutAudio.status, 404);

  const generated = await harness.handlers.POST(
    adminRequest({ chapterId, sentenceId: "1", version: 5 }),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(generated.status, 200);
  assert.equal(harness.manifest.size, 2);
  assert.deepEqual(harness.synthesized, [
    { text: "Today I feel happy.", language: "en" },
    { text: "Today I feel calm.", language: "en" },
  ]);

  const currentRevision = await harness.handlers.GET(
    studentRequest("reading:v5", "1"),
    { params: Promise.resolve({ id: materialId }) },
  );
  assert.equal(currentRevision.status, 302);
  assert.equal(
    currentRevision.headers.get("location"),
    "https://r2.test/reading/sentence-audio/1.wav",
  );
});

test("student route rejects an unpublished sentence and never synthesizes", async () => {
  const harness = createHarness();
  const response = await harness.handlers.GET(
    studentRequest("reading:v4", "99"),
    { params: Promise.resolve({ id: materialId }) },
  );

  assert.equal(response.status, 404);
  assert.equal(harness.synthesized.length, 0);
});
