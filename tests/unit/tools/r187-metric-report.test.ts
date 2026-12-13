import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportR187Metric } from "../../browser/r187-metric-report";

vi.mock("node:fs/promises", () => ({ mkdir: vi.fn(), writeFile: vi.fn() }));

const runId = "r187-test-run";
const name = "resize-reuse";
const metrics = { backend: "webgpu", allocations: 0 };
const receipt = () => ({ attach: vi.fn(), project: { name: "legacy-chromium" }, retry: 0, testId: "case-id", title: "resize reuse" });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("R187 browser metric reporting", () => {
  it("keeps the existing attachment without writing files in local runs", async () => {
    vi.stubEnv("AURA3D_RUN_ID", undefined);
    const info = receipt();
    await reportR187Metric(info, name, metrics);
    expect(info.attach).toHaveBeenCalledWith(name, { body: JSON.stringify(metrics), contentType: "application/json" });
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("keeps a separate report for each case, project, and retry", async () => {
    vi.stubEnv("AURA3D_RUN_ID", runId);
    const info = receipt();
    await reportR187Metric(info, name, metrics);
    await reportR187Metric({ ...info, testId: "sibling" }, name, metrics);
    await reportR187Metric({ ...info, project: { name: "other-project" } }, name, metrics);
    await reportR187Metric({ ...info, retry: 1 }, name, metrics);
    const dir = join("tests", "reports", "r187-matrix-001-169", runId);
    expect(mkdir).toHaveBeenCalledWith(dir, { recursive: true });
    const writes = vi.mocked(writeFile).mock.calls;
    expect(new Set(writes.map(([path]) => path)).size).toBe(4);
    const path = String(writes[0]![0]);
    expect(dirname(path)).toBe(dir);
    expect(basename(path)).toMatch(/^resize-reuse-[a-f0-9]{16}-retry0\.json$/);
    expect(JSON.parse(String(writes[0]![1]))).toEqual({ runId, project: info.project.name, test: info.title, retry: 0, metrics });
  });

  it("rejects unsafe report path components", async () => {
    vi.stubEnv("AURA3D_RUN_ID", "../outside");
    await expect(reportR187Metric(receipt(), name, metrics)).rejects.toThrow("Invalid R187 metric run ID or name");
    expect(mkdir).not.toHaveBeenCalled();
  });
});
