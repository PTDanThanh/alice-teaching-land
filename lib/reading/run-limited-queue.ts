export async function claimWorkerSlots(
  limit: number,
  claim: () => Promise<string | null>,
) {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError("Invalid worker slot limit.");
  }
  const tokens: string[] = [];
  for (let index = 0; index < limit; index += 1) {
    const token = await claim();
    if (!token) break;
    tokens.push(token);
  }
  return tokens;
}

export async function runLimitedQueue(
  limit: number,
  concurrency: number,
  task: (index: number, workerIndex: number) => Promise<boolean>,
) {
  if (!Number.isSafeInteger(limit) || limit < 0 ||
      !Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError("Invalid bounded queue limits.");
  }

  let nextIndex = 0;
  let completed = 0;
  let stopped = false;
  const workerCount = Math.min(limit, concurrency);

  const results = await Promise.allSettled(Array.from({ length: workerCount }, async (_, workerIndex) => {
    while (!stopped) {
      const index = nextIndex++;
      if (index >= limit) return;
      try {
        if (!await task(index, workerIndex)) return;
        completed += 1;
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  }));
  const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failed) throw failed.reason;

  return completed;
}
