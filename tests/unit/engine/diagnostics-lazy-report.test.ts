import { describe, expect, it, vi } from "vitest";
import { createAppDiagnosticsReport, type AppDiagnosticsSource } from "../../../packages/engine/src/agent-api/app/diagnosticsReport";
import { createLazyReports } from "../../../packages/engine/src/agent-api/app/lazyReport";
import { sanitizeDiagnosticText } from "../../../packages/engine/src/agent-api/sanitizeDiagnostics";

function source(reports = createLazyReports()) {
  const readRenderer = vi.fn(() => ({ kind: "aura-renderer-diagnostics", warnings: ["PROJECTED_SPOT_UNSUPPORTED: lamp"], runtime: { warnings: [] }, frame: state.fps }));
  const state = { backend: "webgl2", fps: 60, drawCalls: 5, renderSize: [4, 3], assets: [], evidence: { nodes: 1 }, renderer: { warnings: [], runtime: { warnings: [] } }, warnings: ["w"], errors: ["token=abc"] };
  const input = { app: {}, reports, state, shaderFailures: undefined, disposed: () => false, busy: () => false, outputReady: () => true, readRenderer: () => readRenderer } as unknown as AppDiagnosticsSource;
  return { reports, state, readRenderer, take: () => createAppDiagnosticsReport(input) as unknown as Record<string, any> };
}

describe("app.diagnostics() computes its expensive sections when they are read", () => {
  it("answers the plain counters without the renderer report, and the rest once on first read", () => {
    const f = source();
    const report = f.take();
    expect([report.backend, report.fps, report.drawCalls, report.renderSize, report.errors]).toEqual(["webgl2", 60, 5, [4, 3], ["token=[redacted]"]]);
    expect(f.readRenderer).not.toHaveBeenCalled();
    expect(report.renderer).toBe(report.renderer);
    expect(report.warnings).toEqual(["PROJECTED_SPOT_UNSUPPORTED: lamp", "w"]);
    expect(f.readRenderer).toHaveBeenCalledTimes(1);
  });

  it("keeps the shape of a plain object: enumerable, writable, copied and serialized in full", () => {
    const report = source().take();
    expect(Object.keys(report)).toEqual(expect.arrayContaining(["backend", "assets", "evidence", "renderer", "warnings", "errors"]));
    expect({ ...report }.renderer.kind).toBe("aura-renderer-diagnostics");
    expect(JSON.parse(JSON.stringify(report)).evidence).toEqual({ nodes: 1 });
    expect(structuredClone(report).drawCalls).toBe(5);
    report.warnings = ["mine"];
    expect(report.warnings).toEqual(["mine"]);
  });

  it("describes the moment it was taken when a section is read after a later frame", () => {
    const f = source();
    const report = f.take();
    f.reports.settle();
    f.state.fps = 30;
    expect(report.renderer.frame).toBe(60);
  });

  it("stops computing unread sections for a caller that polls only the counters, and resumes once one is read", () => {
    const f = source();
    for (let i = 0; i < 20; i += 1) { f.take(); f.reports.settle(); }
    const spent = f.readRenderer.mock.calls.length;
    expect(spent).toBeLessThanOrEqual(4);
    const report = f.take();
    void report.renderer;
    f.reports.settle();
    const next = f.take();
    f.reports.settle();
    expect(f.readRenderer.mock.calls.length).toBe(spent + 2);
    expect(next.renderer.frame).toBe(60);
  });
});

describe("diagnostic text redaction", () => {
  it.each([
    ["https://user:pw@host/x", "https://[redacted]@host/x"], ["see a.png?sig=1", "see a.png?[redacted]"], ["Bearer abc", "Bearer [redacted]"],
    ["Cookie: a=b", "Cookie=[redacted]"], ["api_key = 5", "api_key=[redacted]"], ["PASSWD:x", "PASSWD=[redacted]"], ["model.glb#frag", "model.glb?[redacted]"],
    ["Headers: {a}", "headers=[redacted]"], ["plain renderer text, 12 draws (webgl2)", "plain renderer text, 12 draws (webgl2)"]
  ])("%s", (input, expected) => expect(sanitizeDiagnosticText(input)).toBe(expected));
});
