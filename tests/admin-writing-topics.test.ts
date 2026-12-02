import assert from "node:assert/strict";
import { afterEach, before, test, mock } from "node:test";

type TestTopic = {
  _id: string;
  title: string;
  language: "en" | "fr";
  level: "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
  instructions: string;
  sample: string;
  status: "draft" | "published";
  version: number;
};

type Query<T> = {
  select: (fields: string) => Query<T>;
  sort: (fields: Record<string, number>) => Query<T>;
  skip: (count: number) => Query<T>;
  limit: (count: number) => Query<T>;
  lean: () => Promise<T>;
};

const topics: TestTopic[] = [];
let sessionUser: { id: string; role: string } | null = null;
let createCalls = 0;
let databaseCalls = 0;
let adminPost: (request: Request) => Promise<Response>;
let adminPatch: (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;
let catalogGet: (request: Request) => Promise<Response>;

function query<T>(resolve: () => T | Promise<T>): Query<T> {
  const result: Query<T> = {
    select: () => result,
    sort: () => result,
    skip: () => result,
    limit: () => result,
    lean: async () => resolve(),
  };
  return result;
}

const writingPromptModel = {
  create: async (input: Omit<TestTopic, "_id">) => {
    createCalls += 1;
    const topic: TestTopic = { ...input, _id: "64b000000000000000000001" };
    topics.push(topic);
    return { _id: topic._id, toObject: () => ({ ...topic }) };
  },
  findOneAndUpdate: (
    filter: { _id: string; version: number },
    update: { $set: Partial<TestTopic>; $inc: { version: number } },
  ) => query(() => {
    const topic = topics.find(({ _id }) => _id === filter._id);
    if (!topic || topic.version !== filter.version) return null;
    Object.assign(topic, update.$set);
    topic.version += update.$inc.version;
    return { ...topic };
  }),
  find: (filter: { status?: string } = {}) => query(() =>
    topics.filter((topic) => !filter.status || topic.status === filter.status)
      .map((topic) => ({ ...topic })),
  ),
  countDocuments: async (filter: { status?: string } = {}) =>
    topics.filter((topic) => !filter.status || topic.status === filter.status).length,
};

before(async () => {
  mock.module("@/lib/auth/session", {
    namedExports: { getCurrentSessionUser: async () => sessionUser },
  });
  mock.module("@/lib/mongodb", {
    defaultExport: async () => { databaseCalls += 1; },
  });
  mock.module("@/src/models/WritingPrompt", { defaultExport: writingPromptModel });
  mock.module("@/src/models/WritingReader", {
    defaultExport: { aggregate: async () => [] },
  });
  mock.module("@/src/models/WritingAttempt", {
    defaultExport: { aggregate: async () => [] },
  });

  ({ POST: adminPost, PATCH: adminPatch } = await import(
    "../app/api/admin/skills/writing/route"
  ).then(async (route) => ({
    POST: route.POST,
    PATCH: (await import("../app/api/admin/skills/writing/[id]/route")).PATCH,
  })));
  ({ GET: catalogGet } = await import("../app/api/skills/writing/route"));
});

afterEach(() => {
  topics.length = 0;
  sessionUser = null;
  createCalls = 0;
  databaseCalls = 0;
});

function request(body: unknown, method = "POST"): Request {
  return new Request("http://localhost/api/admin/skills/writing", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("requires a logged-in admin and rejects invalid topic fields", async () => {
  assert.equal((await adminPost(request({}))).status, 401);
  sessionUser = { id: "student-1", role: "student" };
  assert.equal((await adminPost(request({}))).status, 403);
  sessionUser = { id: "admin-1", role: "admin" };

  const valid = {
    title: "A short note",
    language: "en",
    level: "A1",
    instructions: "Write a short note.",
    sample: "",
  };
  const invalidTopics = [
    { ...valid, title: "  " },
    { ...valid, language: "es" },
    { ...valid, level: "C7" },
    { ...valid, title: "t".repeat(181) },
    { ...valid, instructions: "t".repeat(4001) },
    { ...valid, sample: "t".repeat(6001) },
  ];
  for (const payload of invalidTopics) {
    assert.equal((await adminPost(request(payload))).status, 400);
  }
  assert.equal(createCalls, 0);
  assert.equal(databaseCalls, 0);
});

test("creates an unpublished draft with an empty sample and publishes it using the current version", async () => {
  sessionUser = { id: "admin-1", role: "admin" };
  const created = await adminPost(request({
    title: "A short note",
    language: "en",
    level: "A1",
    instructions: "Write a short note to a friend.",
    sample: "",
  }));
  const createdBody = await created.json();

  assert.equal(created.status, 201);
  assert.equal(createdBody.topic.status, "draft");
  assert.equal(createdBody.topic.version, 1);
  assert.equal(createdBody.topic.sample, "");
  assert.equal(typeof createdBody.topic.id, "string");

  const beforePublish = await catalogGet(new Request("http://localhost/api/skills/writing"));
  assert.deepEqual((await beforePublish.json()).topics, []);

  const published = await adminPatch(request({
    title: createdBody.topic.title,
    instructions: createdBody.topic.instructions,
    sample: "",
    version: 1,
    status: "published",
  }, "PATCH"), { params: Promise.resolve({ id: createdBody.topic.id }) });

  assert.equal(published.status, 200);
  assert.equal((await published.json()).topic.sample, "");

  const afterPublish = await catalogGet(new Request("http://localhost/api/skills/writing"));
  assert.deepEqual((await afterPublish.json()).topics.map((topic: { id: string }) => topic.id), [
    createdBody.topic.id,
  ]);
});

test("returns 409 when publishing with a stale topic version", async () => {
  sessionUser = { id: "admin-1", role: "admin" };
  topics.push({
    _id: "64b000000000000000000001",
    title: "Draft",
    language: "fr",
    level: "A2",
    instructions: "Écrivez un message.",
    sample: "",
    status: "draft",
    version: 2,
  });

  const response = await adminPatch(request({
    title: "Draft",
    instructions: "Écrivez un message.",
    sample: "",
    version: 1,
    status: "published",
  }, "PATCH"), { params: Promise.resolve({ id: topics[0]._id }) });

  assert.equal(response.status, 409);
  assert.equal(topics[0].status, "draft");
});
