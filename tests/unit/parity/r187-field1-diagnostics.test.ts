import { expect, it } from "vitest";
import { createInitialDiagnostics, snapshotDiagnostics } from "../../../packages/engine/src/agent-api/diagnostics";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";

it.each(["ready", "pending", "fallback"] as const)("preserves %s HDRI evidence after a verbose WebGPU report", hdriStatus => {
  const state = createInitialDiagnostics(scene().toJSON());
  state.renderer = {
    ...state.renderer,
    runtime: { ...state.renderer.runtime, backend: "production-runtime", mounted: true,
      warnings: Array.from({ length: 100 }, (_, i) => `WebGPU pipeline ${i}: ${"w".repeat(120)}`) },
    environment: { enabled: true, preset: "hdri", hdriStatus, iblPixelBacked: hdriStatus === "ready",
      evidence: "https://host/sky.hdr?token=secret-value" }
  };
  const report = snapshotDiagnostics(state);
  expect(report.renderer?.runtime.warnings).toContain("[truncated]");
  expect(report.renderer?.environment).toMatchObject({
    hdriStatus, iblPixelBacked: hdriStatus === "ready", evidence: "https://host/sky.hdr?[redacted]"
  });
});

it("keeps every renderer section while a long list of draws waits for shaders", () => {
  const state = createInitialDiagnostics(scene().toJSON());
  const pendingProgramDraws = Array.from({ length: 100 }, (_, i) => ({ label: `draw ${i} ${"p".repeat(120)}`, shader: "pbr" }));
  state.renderer = { pendingProgramDraws, ...state.renderer } as typeof state.renderer;
  // 57 draws end the old shared budget inside a later section, 100 before it.
  for (const count of [57, 100]) {
    const cut = { ...state, renderer: { ...state.renderer, pendingProgramDraws: pendingProgramDraws.slice(0, count) } } as unknown as typeof state;
    expect(snapshotDiagnostics(cut).renderer!.postprocess).toEqual(state.renderer.postprocess);
  }
  const renderer = snapshotDiagnostics(state).renderer!;
  expect(Object.keys(renderer).sort()).toEqual(Object.keys(state.renderer).sort());
  expect(renderer.exposure).toEqual(state.renderer.exposure);
  expect(renderer.bloom.enabled).toBe(state.renderer.bloom.enabled);
  expect(renderer.shadows.mapType).toBe(state.renderer.shadows.mapType);
});

it("still redacts and bounds a section that gets its own budget", () => {
  const state = createInitialDiagnostics(scene().toJSON());
  state.renderer = { first: Array.from({ length: 100 }, () => "x".repeat(200)), ...state.renderer, apiKey: "secret-value", last: Array.from({ length: 100 }, () => "y".repeat(200)) } as unknown as typeof state.renderer;
  const text = JSON.stringify(snapshotDiagnostics(state).renderer);
  expect(text).not.toContain("secret-value");
  expect(text.length).toBeLessThan(40_000);
});
