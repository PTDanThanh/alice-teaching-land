import { test } from "node:test";
import assert from "node:assert/strict";
import { createVisitSync } from "../lib/visit-sync";

test("retry after 2s and 4s, reconnect immediately, cancel pending retry", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const controller = new AbortController();
  const { sync, online } = createVisitSync(controller.signal, () => true, async () => {
    if (++calls < 4) throw new Error("offline");
    return 86400000;
  });
  await Promise.all([sync(), sync()]);
  t.mock.timers.tick(1999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(calls, 2);
  t.mock.timers.tick(4000);
  await Promise.resolve();
  assert.equal(calls, 3);
  online();
  await Promise.resolve();
  t.mock.timers.tick(60000);
  await sync();
  assert.equal(calls, 4);
});

test("hidden tab and logout prevent retries", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let visible = true;
  let calls = 0;
  const controller = new AbortController();
  const { sync } = createVisitSync(controller.signal, () => visible, async () => {
    calls++;
    throw new Error("offline");
  });
  await sync();
  visible = false;
  t.mock.timers.tick(2000);
  assert.equal(calls, 1);
  visible = true;
  await sync();
  controller.abort();
  t.mock.timers.tick(60000);
  assert.equal(calls, 2);
});

test("server interval survives incorrect date and clock rollback", async t => {
  let elapsed = 0;
  let wall = Date.UTC(2035, 1, 1);
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(Date, "now", () => wall);
  let calls = 0;
  const { sync } = createVisitSync(new AbortController().signal, () => true, async () => {
    calls++;
    return 5000;
  });
  await sync();
  wall = 0;
  elapsed = 4999;
  await sync();
  assert.equal(calls, 1);
  elapsed++;
  await sync();
  await sync();
  assert.equal(calls, 2);
});

test("403 stops retry for this session", async () => {
  let calls = 0;
  const { sync, online } = createVisitSync(new AbortController().signal, () => true, async () => {
    calls++;
    throw Object.assign(new Error(), { response: { status: 403 } });
  });
  await sync();
  online();
  await sync();
  assert.equal(calls, 1);
});

test("idle retries end after five attempts, activity resumes sync", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const { sync } = createVisitSync(new AbortController().signal, () => true, async () => {
    calls++;
    throw new Error("offline");
  });
  await sync();
  for (const ms of [2000, 4000, 8000, 16000, 32000, 60000]) {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  }
  assert.equal(calls, 6);
  await sync();
  assert.equal(calls, 7);
});
