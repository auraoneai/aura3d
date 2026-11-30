import type { AuraDiagnostics } from "../agent-api/index.js";

/**
 * The performance fields of one `app.diagnostics()` reading: measured frames per second, draw calls of the last
 * frame, the canvas drawing-buffer size in pixels as `[width, height]`, the active backend name and the current
 * warnings.
 */
export interface AuraPerformancePanelSnapshot {
  readonly fps: number;
  readonly drawCalls: number;
  readonly renderSize: readonly [number, number];
  readonly backend: string;
  readonly warnings: readonly string[];
}

/**
 * Picks `fps`, `drawCalls`, `renderSize`, `backend` and `warnings` out of a diagnostics object, for a performance
 * readout or a log line. Pure: it copies references and measures nothing itself, so the numbers are as fresh as the
 * diagnostics you pass.
 *
 * @example
 * import { createAuraApp, scene } from "@aura3d/engine";
 * import { createAuraPerformancePanelSnapshot } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * setInterval(() => {
 *   const perf = createAuraPerformancePanelSnapshot(app.diagnostics());
 *   console.log(`${perf.backend} ${perf.fps} fps, ${perf.drawCalls} draws at ${perf.renderSize.join("x")}`);
 *   for (const warning of perf.warnings) console.warn(warning);
 * }, 1000);
 */
export function createAuraPerformancePanelSnapshot(diagnostics: AuraDiagnostics): AuraPerformancePanelSnapshot {
  return {
    fps: diagnostics.fps,
    drawCalls: diagnostics.drawCalls,
    renderSize: diagnostics.renderSize,
    backend: diagnostics.backend,
    warnings: diagnostics.warnings
  };
}
