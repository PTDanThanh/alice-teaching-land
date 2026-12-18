import test from "node:test";
import assert from "node:assert/strict";
import { getAISuppliedFields, getInitialMissingFields } from "../../lib/reading/vocabulary-batch-utils";
import { claimWorkerSlots, runLimitedQueue } from "../../lib/reading/run-limited-queue";

test("keeps the original missing-field count after AI completion", () => {
  const item = {
    initialMissingFields: ["ipa", "example"],
    initialMissingKnown: true,
    suggestion: {
      missingFields: ["ipa", "example"],
      definition: {
        fieldSources: { ipa: "ai", example: "ai", meaningVi: "dictionary" },
      },
    },
  };
  assert.deepEqual(getInitialMissingFields(item), ["ipa", "example"]);
  assert.deepEqual(getAISuppliedFields(item.suggestion), ["ipa", "example"]);
});

test("does not claim unknown initial fields or AI provenance", () => {
  const item = {
    suggestion: {
      definition: { fieldSources: { ipa: "manual" } },
    },
  };
  assert.equal(getInitialMissingFields(item), null);
  assert.deepEqual(getAISuppliedFields(item.suggestion), []);
});

test("recovers legacy initial fields only from saved dictionary metadata", () => {
  const item = {
    dictionarySnapshot: {
      status: "found",
      candidates: [{
        completeness: { availableFields: ["meaningVi", "partOfSpeechVi", "audio"] },
      }],
    },
  };
  assert.deepEqual(getInitialMissingFields(item), ["ipa", "example"]);
});

test("processes a 246-item fixture in 25 requests with at most three workers", async () => {
  const totalItems = 246;
  const completed = new Set<number>();
  let requestCount = 0;
  let activeWorkers = 0;
  let maximumConcurrency = 0;

  while (completed.size < totalItems) {
    const offset = completed.size;
    const requestLimit = Math.min(10, totalItems - offset);
    requestCount += 1;
    const processed = await runLimitedQueue(requestLimit, 3, async (index) => {
      const item = offset + index;
      activeWorkers += 1;
      maximumConcurrency = Math.max(maximumConcurrency, activeWorkers);
      await new Promise((resolve) => setTimeout(resolve, 1));
      activeWorkers -= 1;
      assert.equal(completed.has(item), false);
      completed.add(item);
      return true;
    });
    assert.equal(processed, requestLimit);
  }

  assert.equal(completed.size, 246);
  assert.equal(requestCount, 25);
  assert.equal(maximumConcurrency, 3);
});

test("keeps completed results across an interrupted processing request", async () => {
  const saved = new Set<number>();
  let interrupted = false;
  await assert.rejects(runLimitedQueue(10, 3, async (index) => {
    if (index === 3 && !interrupted) {
      interrupted = true;
      throw new Error("network interruption");
    }
    saved.add(index);
    return true;
  }), /network interruption/);

  const remaining = Array.from({ length: 10 }, (_, index) => index).filter((index) => !saved.has(index));
  await runLimitedQueue(remaining.length, 3, async (index) => {
    saved.add(remaining[index]);
    return true;
  });
  assert.deepEqual([...saved].sort((a, b) => a - b), Array.from({ length: 10 }, (_, index) => index));
});

test("two simulated tabs share a hard three-worker limit without duplicate items", async () => {
  const items = Array.from({ length: 246 }, (_, index) => index);
  const completed = new Set<number>();
  let nextItem = 0;
  let activeSlots = 0;
  let maximumSlots = 0;
  let nextToken = 0;

  const claimSlot = async () => {
    await Promise.resolve();
    if (activeSlots >= 3) return null;
    activeSlots += 1;
    maximumSlots = Math.max(maximumSlots, activeSlots);
    return `worker-${++nextToken}`;
  };
  const releaseSlot = () => { activeSlots -= 1; };

  async function tab() {
    const slots = await claimWorkerSlots(3, claimSlot);
    await Promise.all(slots.map(async () => {
      while (nextItem < items.length) {
        const index = nextItem++;
        await new Promise((resolve) => setTimeout(resolve, 1));
        assert.equal(completed.has(items[index]), false);
        completed.add(items[index]);
      }
      releaseSlot();
    }));
  }

  await Promise.all([tab(), tab()]);
  assert.equal(completed.size, 246);
  assert.equal(maximumSlots, 3);
  assert.equal(activeSlots, 0);
});
