import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestInfo } from "@playwright/test";

type MetricTestInfo = Pick<TestInfo, "attach" | "retry" | "testId" | "title"> & { project: Pick<TestInfo["project"], "name"> };

export async function reportR187Metric(testInfo: MetricTestInfo, name: string, metrics: unknown): Promise<void> {
  const runId = process.env.AURA3D_RUN_ID;
  if (runId) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(runId) || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
      throw new Error("Invalid R187 metric run ID or name");
    }
    const dir = join("tests", "reports", "r187-matrix-001-169", runId);
    const project = testInfo.project.name;
    const id = createHash("sha256").update(JSON.stringify([project, testInfo.testId])).digest("hex").slice(0, 16);
    const report = { runId, project, test: testInfo.title, retry: testInfo.retry, metrics };
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${name}-${id}-retry${testInfo.retry}.json`), JSON.stringify(report, null, 2) + "\n");
  }
  await testInfo.attach(name, { body: JSON.stringify(metrics), contentType: "application/json" });
}
