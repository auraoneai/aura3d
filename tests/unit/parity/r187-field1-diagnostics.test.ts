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
