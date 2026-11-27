import { camera, createAuraApp, lights, model, scene, type AuraAssetRef } from "@aura3d/engine";
import { assets } from "../../examples/neon-corridor-strike/src/aura-assets";

export const corridorProbeIds = ["corridorAlarmBeacon", "corridorBlastDoor", "corridorCrate", "corridorPulseRifle", "corridorWardenAA"] as const;
export type CorridorProbeId = typeof corridorProbeIds[number];

const config: Record<CorridorProbeId, { targetHeight?: number; targetMaxDimension?: number; azimuth: number; elevation: number; rotation?: readonly [number, number, number]; minWidth: number; minHeight: number }> = {
  corridorAlarmBeacon: { targetMaxDimension: 3.1, azimuth: 0.72, elevation: 0.34, minWidth: 170, minHeight: 110 },
  corridorBlastDoor: { targetMaxDimension: 4.7, azimuth: 0.5, elevation: 0.2, minWidth: 300, minHeight: 210 },
  corridorCrate: { targetMaxDimension: 3.4, azimuth: 0.72, elevation: 0.34, minWidth: 190, minHeight: 110 },
  corridorPulseRifle: { targetMaxDimension: 4.5, azimuth: 0.16, elevation: 0.15, rotation: [0, 0, 0.12], minWidth: 250, minHeight: 100 },
  corridorWardenAA: { targetHeight: 4.2, azimuth: 0.18, elevation: 0.12, rotation: [0, 0, 0], minWidth: 115, minHeight: 220 }
};

declare global { interface Window { __AURA3D_CORRIDOR_RELEASE_PROBE__?: unknown; __AURA3D_CORRIDOR_RELEASE_PROBE_ERROR__?: string } }

void run().catch((error) => { window.__AURA3D_CORRIDOR_RELEASE_PROBE_ERROR__ = error instanceof Error ? error.message : String(error); });

async function run(): Promise<void> {
  const id = new URLSearchParams(location.search).get("asset") as CorridorProbeId;
  if (!corridorProbeIds.includes(id)) throw new Error(`unsupported corridor probe ${String(id)}`);
  const view = config[id];
  const asset = assets[id] as AuraAssetRef<"model", CorridorProbeId>;
  const node = model(asset, { name: `corridor-release-probe-${id}`, ...(view.targetHeight ? { targetHeight: view.targetHeight } : {}), ...(view.targetMaxDimension ? { targetMaxDimension: view.targetMaxDimension } : {}) });
  const app = createAuraApp("#probe-stage", {
    pixelRatio: 1,
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic" },
    scene: scene().background("#07131f")
      .camera(camera.frameAsset(asset, { targetHeight: view.targetHeight, targetMaxDimension: view.targetMaxDimension, padding: 0.94, fov: 32, azimuth: view.azimuth, elevation: view.elevation }))
      .add(view.rotation ? node.rotate(...view.rotation) : node)
      .add(lights.studio())
      .add(lights.point({ name: "corridor probe rim", position: [-3, 4, 2], color: "#7ee8ff", intensity: 1.2 }))
  });
  let waitError: string | undefined;
  try {
    await waitFor(() => app.diagnostics().drawCalls > 0, 30_000);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  } catch (error) {
    waitError = error instanceof Error ? error.message : String(error);
  }
  const canvas = app.canvas;
  if (!canvas) throw new Error("missing probe canvas");
  // Do not use WebGL readPixels here: the app owns the existing context and it
  // is not created with preserveDrawingBuffer, so a second getContext() call
  // reads a cleared buffer even though the composited canvas is correct. The
  // spec computes foreground bounds from the actual Playwright screenshot PNG.
  const diagnostics = app.diagnostics();
  const failures = [...(waitError ? [waitError] : []), ...(diagnostics.drawCalls > 0 ? [] : ["draw-calls:0"])];
  window.__AURA3D_CORRIDOR_RELEASE_PROBE__ = { id, hash: asset.hash, route: `tests/browser/neon-corridor-release-asset-probe-harness?asset=${id}`, foregroundBounds: { x: 0, y: 0, width: 0, height: 0 }, foregroundMeasurement: "playwright-screenshot", minimumForeground: { width: view.minWidth, height: view.minHeight }, diagnostics: { backend: diagnostics.renderer?.runtime.backend, drawCalls: diagnostics.drawCalls, errors: diagnostics.errors ?? [], warnings: diagnostics.warnings ?? [], renderPath: diagnostics.renderPath ?? null, renderSize: diagnostics.renderSize ?? null }, failures };
}

async function waitFor(predicate: () => boolean, timeout: number): Promise<void> { const start = performance.now(); while (performance.now() - start < timeout) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error("timed out waiting for corridor release probe"); }
