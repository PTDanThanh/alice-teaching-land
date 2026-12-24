import assert from "node:assert/strict";
import { mock, test } from "node:test";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { libraryHref, type Entry } from "../lib/learning-library";

const entry: Entry = {
  kind: "listening", id: "lesson 1", list: "progress", mode: "transcript",
  position: 5, total: 18, title: "Bonjour", updatedAt: "2026-12-23",
};

test("links resume the saved sentence, chapter and Quizlet mode", () => {
  assert.equal(libraryHref(entry), "/skills?tab=listening&lessonId=lesson%201&resume=6&transcript=1");
  assert.equal(libraryHref({ ...entry, kind: "reading" }), "/skills?tab=reading&readingId=lesson%201&resume=6");
  assert.equal(libraryHref({ ...entry, kind: "flashcard", mode: "test" }), "/flashcards/lesson%201?mode=test");
});

test("library separates accounts, saved resources and positions", async t => {
  let owner = "alice";
  mock.module("@/lib/auth/session", { namedExports: { requireSessionUser: async () => ({ id: owner }) } });
  const rows = new Map<string, Entry & { owner: string }>();
  type Filter = { _id: string; owner: string };
  t.mock.method(mongoose.connection, "collection", () => ({
    updateOne: (filter: Filter, update: { $set: Entry }) => rows.set(filter._id, { ...filter, ...update.$set }),
    deleteOne: (filter: Filter) => rows.delete(filter._id),
    find: (filter: Filter) => ({ sort: () => ({ toArray: () =>
      [...rows.values()].filter(row => row.owner === filter.owner) }) }),
  }));
  const api = await import("../app/api/me/library/route");
  function request(fields: Partial<Entry> & { owner?: string } = {}) {
    return new NextRequest("http://localhost/api/me/library", { method: "PUT", body: JSON.stringify({ owner, ...entry, ...fields }) });
  }
  assert.equal((await api.PUT(request())).status, 200);
  await api.PUT(request({ position: 7 }));
  await api.PUT(request({ list: "saved" }));
  assert.equal(rows.size, 2);
  assert.equal((await api.PUT(request({ position: 18 }))).status, 400);
  owner = "bob";
  assert.equal((await api.DELETE(request({ owner: "alice" }))).status, 403);
  assert.deepEqual((await (await api.GET()).json()).entries, []);
  await api.DELETE(request());
  owner = "alice";
  await api.DELETE(request({ list: "saved" }));
  const { entries } = await (await api.GET()).json();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].position, 7);
});
