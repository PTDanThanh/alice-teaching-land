
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runBenchmark } from "../scripts/writing-benchmark/runner";

test("offline validates without provider credentials", async () => {
  const old = process.env.GAR_OFFLINE;

  process.env.GAR_OFFLINE = "true";

  try {
    await runBenchmark("unseen", "ALL", "1");
  } finally {
    if (old === undefined) {
      delete process.env.GAR_OFFLINE;
    } else {
      process.env.GAR_OFFLINE = old;
    }
  }
});

test("checkpoint resume skips completed rows and rejects changed configuration", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gar-test-"));
  const env = { ...process.env };
  const exit = process.exitCode;

  let calls = 0;

  try {
    Object.assign(process.env, {
      GAR_RESUME: join(dir, "report.json"),
      GAR_COOLDOWN_FILE: join(dir, "cooldown.json"),
      GAR_MAX_RUNS: "1",
      GAR_ADAPTIVE: "false",
      GAR_AUTO_RESUME: "false",
      AI_FREE_TIER_ONLY: "true",
      AI_ALLOW_PAID_PROVIDER: "false",
      AI_MONTHLY_BUDGET_USD: "0",
      WRITING_LFA_PRIMARY: "groq",
    });

    delete process.env.GAR_OFFLINE;

    const mock = async () => {
      calls++;
      return [];
    };

    await runBenchmark(
      "fresh",
      "GA-EN-A1-GRAM",
      "1",
      mock
    );

    await runBenchmark(
      "fresh",
      "GA-EN-A1-GRAM",
      "1",
      mock
    );

    assert.equal(calls, 1);

    const report = JSON.parse(
      readFileSync(process.env.GAR_RESUME!, "utf8")
    );

    assert.equal(report.completed, 1);

    await assert.rejects(
      runBenchmark(
        "fresh",
        "GA-EN-A1-GRAM",
        "2",
        mock
      ),
      /configuration mismatch/
    );

    assert.equal(calls, 1);
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in env)) {
        delete process.env[k];
      }
    }

    Object.assign(process.env, env);
    process.exitCode = exit;

    rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
});
