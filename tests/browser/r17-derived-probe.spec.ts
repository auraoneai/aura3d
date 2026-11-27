import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";
const ids = ["corridorAlarmBeacon", "corridorBlastDoor", "corridorCrate", "corridorPulseRifle", "corridorWardenAA"] as const;
test("derived compressed GLBs render in production runtime", async ({ page }) => {
  test.setTimeout(300_000);
  const server = await startExampleDevServer();
  const reportDir = resolve("tests/reports/neon-corridor-strike/derived-runtime-probes");
  mkdirSync(reportDir, { recursive: true });
  const results: Record<string, unknown> = {};
  try {
    for (const id of ids) {
      await page.goto(`${server.origin}/tests/browser/r17-derived-probe-harness.html?asset=${id}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => Boolean(window.__AURA3D_R17_DERIVED_PROBE__ || window.__AURA3D_R17_DERIVED_PROBE_ERROR__), undefined, { timeout: 60_000 });
      const error = await page.evaluate(() => window.__AURA3D_R17_DERIVED_PROBE_ERROR__);
      const evidence = await page.evaluate(() => window.__AURA3D_R17_DERIVED_PROBE__);
      results[id] = error ? { harnessError: error } : evidence;
      await page.screenshot({ path: resolve(reportDir, `${id}.png`) }).catch(() => undefined);
    }
  } finally {
    await server.close();
  }
  writeFileSync(resolve(reportDir, "derived-probe-results.json"), JSON.stringify(results, null, 2));
  for (const id of ids) {
    const r = results[id] as { harnessError?: string; waitError?: string; drawCalls?: number; consoleErrors?: string[] };
    expect(r.harnessError, `${id} harness error`).toBeUndefined();
    expect(r.waitError, `${id} draw wait error`).toBeUndefined();
    expect(r.drawCalls ?? 0, `${id} drawCalls`).toBeGreaterThan(0);
  }
});
