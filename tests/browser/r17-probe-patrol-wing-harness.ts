import { camera, createAuraApp, lights, model, scene, type AuraAssetRef } from "@aura3d/engine";
import { assets } from "../../apps/showcase-patrol-wing/src/aura-assets";

export const probeIds = ["patrolDroneA","patrolDroneB","patrolFuelProp","patrolLandingPad","patrolPlaneA","patrolPlaneB","patrolPlaneC","patrolRadarTower"] as const;
export type R17ProbeId = typeof probeIds[number];

const config: Record<R17ProbeId, { targetHeight?: number; targetMaxDimension?: number; azimuth: number; elevation: number; rotation?: readonly [number, number, number]; minWidth: number; minHeight: number }> = {
  patrolDroneA: {
    targetMaxDimension: 2.410778284072876,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolDroneB: {
    targetMaxDimension: 1.2000000476837158,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolFuelProp: {
    targetMaxDimension: 1.2000000476837158,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolLandingPad: {
    targetMaxDimension: 8,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolPlaneA: {
    targetMaxDimension: 7.289196491241455,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolPlaneB: {
    targetMaxDimension: 7.682138919830322,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolPlaneC: {
    targetMaxDimension: 7.227701663970947,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  patrolRadarTower: {
    targetMaxDimension: 7,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  }
};

declare global { interface Window { __AURA3D_R17_RELEASE_PROBE__?: unknown; __AURA3D_R17_RELEASE_PROBE_ERROR__?: string } }

void run().catch((error) => { window.__AURA3D_R17_RELEASE_PROBE_ERROR__ = error instanceof Error ? error.message : String(error); });

async function run(): Promise<void> {
  const id = new URLSearchParams(location.search).get("asset") as R17ProbeId;
  if (!probeIds.includes(id)) throw new Error(`unsupported patrol-wing probe ${String(id)}`);
  const view = config[id];
  const asset = (assets as Record<string, unknown>)[id] as AuraAssetRef<"model", R17ProbeId>;
  if (!asset) throw new Error(`asset ${id} missing from route typed catalog`);
  const node = model(asset, { name: `r17-release-probe-${id}`, ...(view.targetHeight ? { targetHeight: view.targetHeight } : {}), ...(view.targetMaxDimension ? { targetMaxDimension: view.targetMaxDimension } : {}) });
  const app = createAuraApp("#probe-stage", {
    pixelRatio: 1,
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic" },
    scene: scene().background("#07131f")
      .camera(camera.frameAsset(asset, { targetHeight: view.targetHeight, targetMaxDimension: view.targetMaxDimension, padding: 0.94, fov: 32, azimuth: view.azimuth, elevation: view.elevation }))
      .add(view.rotation ? node.rotate(...view.rotation) : node)
      .add(lights.studio())
      .add(lights.point({ name: "r17 probe rim", position: [-3, 4, 2], color: "#7ee8ff", intensity: 1.2 }))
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
  window.__AURA3D_R17_RELEASE_PROBE__ = { id, hash: asset.hash, route: `tests/browser/r17-probe-patrol-wing-harness?asset=${id}`, foregroundBounds: { x: 0, y: 0, width: 0, height: 0 }, foregroundMeasurement: "playwright-screenshot", minimumForeground: { width: view.minWidth, height: view.minHeight }, diagnostics: { backend: diagnostics.renderer?.runtime.backend, drawCalls: diagnostics.drawCalls, errors: diagnostics.errors ?? [], warnings: diagnostics.warnings ?? [], renderPath: diagnostics.renderPath ?? null, renderSize: diagnostics.renderSize ?? null }, failures };
}

async function waitFor(predicate: () => boolean, timeout: number): Promise<void> { const start = performance.now(); while (performance.now() - start < timeout) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error("timed out waiting for patrol-wing release probe"); }
