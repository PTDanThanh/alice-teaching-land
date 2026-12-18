import assert from "node:assert/strict";
import { afterEach, before, mock, test } from "node:test";
import mongoose from "mongoose";

type TestRule = {
  _id: string;
  kind: "writing_rule";
  language: "en";
  category: string;
  version: number;
  approvedAt: Date;
  data: {
    title: string;
    ruleVi: string;
    examples: { incorrect: string; corrected: string }[];
  };
  embeddingStatus?: "pending" | "ready";
  embedding?: {
    vector: number[];
    model: string;
    key: string;
    version: number;
  };
};

const ruleId = "writing:en:present-have-agreement";
const routeId = encodeURIComponent(ruleId);
const originalEnvironment = new Map(
  [
    "WRITING_EMBEDDING_URL",
    "WRITING_EMBEDDING_MODEL",
    "WRITING_EMBEDDING_PROFILE",
    "WRITING_EMBEDDING_API_KEY",
    "WRITING_EMBEDDING_DIMENSIONS",
  ].map((key) => [key, process.env[key]]),
);

let sessionUser: { id: string; role: string } | null = null;
let document: TestRule | null = null;
let findOneFilter: Record<string, unknown> | undefined;
let updateOneFilter: Record<string, unknown> | undefined;
let updateOnePayload: Record<string, unknown> | undefined;
let findOneCalls = 0;
let updateOneCalls = 0;

let POST: (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;

before(async () => {
  mock.module("@/lib/auth/session", {
    namedExports: {
      getCurrentSessionUser: async () => sessionUser,
    },
  });
  mock.module("@/lib/mongodb", {
    defaultExport: async () => undefined,
  });
  ({ POST } = await import(
    "../app/api/admin/knowledge/writing-rules/[id]/embedding/route"
  ));
});

function makeRule(): TestRule {
  return {
    _id: ruleId,
    kind: "writing_rule",
    language: "en",
    category: "present",
    version: 1,
    approvedAt: new Date("2026-01-01T00:00:00.000Z"),
    data: {
      title: "Present have agreement",
      ruleVi: "The verb agrees with its subject.",
      examples: [{ incorrect: "She have", corrected: "She has" }],
    },
  };
}

function installDatabaseMock(): void {
  const db = {
    collection: () => ({
      findOne: async (filter: Record<string, unknown>) => {
        findOneCalls += 1;
        findOneFilter = filter;
        if (
          !document ||
          filter._id !== document._id ||
          filter.kind !== document.kind ||
          (filter.approvedAt as { $type?: string })?.$type !== "date" ||
          !(document.approvedAt instanceof Date)
        ) {
          return null;
        }

        return { ...document };
      },
      updateOne: async (
        filter: Record<string, unknown>,
        update: Record<string, Record<string, unknown>>,
      ) => {
        updateOneCalls += 1;
        updateOneFilter = filter;
        updateOnePayload = update.$set;
        if (
          !document ||
          filter._id !== document._id ||
          filter.kind !== document.kind ||
          (filter.approvedAt as { $type?: string })?.$type !== "date" ||
          filter.version !== document.version
        ) {
          return { matchedCount: 0 };
        }

        Object.assign(document, update.$set);
        return { matchedCount: 1 };
      },
    }),
  };

  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    value: db,
  });
}

function installGeminiMock(
  response: () => Promise<Response> | Response,
): { calls: () => number; restore: () => void } {
  let calls = 0;
  const fetchMock = mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return response();
  });
  return {
    calls: () => calls,
    restore: () => fetchMock.mock.restore(),
  };
}

function vectorResponse(length = 3072): Response {
  return Response.json({
    data: [{ embedding: Array.from({ length }, (_, index) => index / length) }],
  });
}

async function postEmbedding(id = ruleId): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/admin/knowledge/writing-rules/${routeId}/embedding`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id }) },
  );
}

function configureEmbedding(): void {
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "mock-embedding-model";
  process.env.WRITING_EMBEDDING_PROFILE = "mock-profile";
  process.env.WRITING_EMBEDDING_API_KEY = "test-only-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
}

function resetDatabase(): void {
  document = makeRule();
  findOneFilter = undefined;
  updateOneFilter = undefined;
  updateOnePayload = undefined;
  findOneCalls = 0;
  updateOneCalls = 0;
  installDatabaseMock();
}

afterEach(() => {
  mock.restoreAll();
  sessionUser = null;
  resetDatabase();

  for (const [key, value] of originalEnvironment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("passes the decoded Writing rule ID and filters only approved string-ID records", async () => {
  resetDatabase();
  configureEmbedding();
  sessionUser = { id: "admin-1", role: "admin" };
  const gemini = installGeminiMock(vectorResponse);

  const response = await postEmbedding();

  assert.equal(response.status, 200);
  assert.deepEqual(findOneFilter, {
    _id: ruleId,
    kind: "writing_rule",
    approvedAt: { $type: "date" },
  });
  assert.equal(document?._id, ruleId);
  assert.equal(gemini.calls(), 1);
});

test("unauthenticated and non-admin requests do not call Gemini or MongoDB", async () => {
  resetDatabase();
  configureEmbedding();
  const gemini = installGeminiMock(vectorResponse);

  assert.equal((await postEmbedding()).status, 401);
  sessionUser = { id: "user-1", role: "student" };
  assert.equal((await postEmbedding()).status, 403);

  assert.equal(gemini.calls(), 0);
  assert.equal(findOneCalls, 0);
  assert.equal(updateOneCalls, 0);
});

test("rejects malformed IDs before calling Gemini or MongoDB", async () => {
  resetDatabase();
  configureEmbedding();
  sessionUser = { id: "admin-1", role: "admin" };
  const gemini = installGeminiMock(vectorResponse);

  const response = await postEmbedding("writing:es:present-have-agreement");

  assert.equal(response.status, 400);
  assert.equal(gemini.calls(), 0);
  assert.equal(findOneCalls, 0);
  assert.equal(updateOneCalls, 0);
});

test("returns 404 and skips Gemini when no approved matching rule exists", async () => {
  resetDatabase();
  configureEmbedding();
  sessionUser = { id: "admin-1", role: "admin" };
  document = null;
  const gemini = installGeminiMock(vectorResponse);

  const response = await postEmbedding();

  assert.equal(response.status, 404);
  assert.equal(gemini.calls(), 0);
  assert.equal(updateOneCalls, 0);
});

test("returns 409 and does not write when the rule version changes during embedding", async () => {
  resetDatabase();
  configureEmbedding();
  sessionUser = { id: "admin-1", role: "admin" };
  let signalStarted!: () => void;
  let completeFetch!: (response: Response) => void;
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve;
  });
  const pendingResponse = new Promise<Response>((resolve) => {
    completeFetch = resolve;
  });
  const gemini = installGeminiMock(() => {
    signalStarted();
    return pendingResponse;
  });

  const request = postEmbedding();
  await started;
  assert.ok(document);
  document.version = 2;
  completeFetch(vectorResponse());

  const response = await request;

  assert.equal(response.status, 409);
  assert.equal(gemini.calls(), 1);
  assert.equal(updateOneFilter?.version, 1);
  assert.equal(updateOneCalls, 1);
  assert.equal(document?.version, 2);
  assert.equal(document?.embedding, undefined);
});

test("stores the returned vector on the same record without incrementing its content version", async () => {
  resetDatabase();
  configureEmbedding();
  sessionUser = { id: "admin-1", role: "admin" };
  const gemini = installGeminiMock(vectorResponse);
  const original = document;

  const response = await postEmbedding();
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.embeddingStatus, "ready");
  assert.equal(body.dimensions, 3072);
  assert.equal(document, original);
  assert.equal(document?.version, 1);
  assert.equal(document?.embeddingStatus, "ready");
  assert.equal(document?.embedding?.version, document?.version);
  assert.equal(document?.embedding?.model, "mock-embedding-model");
  assert.equal(document?.embedding?.key, "mock-profile");
  assert.equal(document?.embedding?.vector.length, 3072);
  assert.equal(
    (updateOnePayload?.embedding as TestRule["embedding"])?.vector,
    document?.embedding?.vector,
  );
  assert.equal(gemini.calls(), 1);
});

test("does not write an embedding when Gemini fails or returns the wrong dimensions", async () => {
  resetDatabase();
  configureEmbedding();
  sessionUser = { id: "admin-1", role: "admin" };
  const original = document;
  mock.method(console, "error", () => undefined);

  const failedGemini = installGeminiMock(
    () => new Response(null, { status: 503 }),
  );
  assert.equal((await postEmbedding()).status, 500);
  assert.equal(failedGemini.calls(), 1);
  assert.equal(updateOneCalls, 0);
  assert.equal(document?.embedding, undefined);
  failedGemini.restore();

  const invalidDimensions = installGeminiMock(() => vectorResponse(3071));
  assert.equal((await postEmbedding()).status, 500);
  assert.equal(invalidDimensions.calls(), 1);
  assert.equal(updateOneCalls, 0);
  assert.equal(document, original);
  assert.equal(document?.embedding, undefined);
});
