import { camera, createAuraApp, lights, model, scene, type AuraAssetRef } from "@aura3d/engine";
import { assets } from "../../apps/showcase-neon-swarm/src/aura-assets";

export const probeIds = ["swarmArenaPylon","swarmBurstPickup","swarmEnemyBulwark","swarmEnemyNeedle","swarmEnemySplitter","swarmHeroDroneA","swarmHeroDroneB","swarmHeroDroneC"] as const;
export type R17ProbeId = typeof probeIds[number];

const config: Record<R17ProbeId, { targetHeight?: number; targetMaxDimension?: number; azimuth: number; elevation: number; rotation?: readonly [number, number, number]; minWidth: number; minHeight: number }> = {
  swarmArenaPylon: {
    targetMaxDimension: 1.600000023841858,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmBurstPickup: {
    targetMaxDimension: 0.44999998807907104,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmEnemyBulwark: {
    targetMaxDimension: 1,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmEnemyNeedle: {
    targetMaxDimension: 0.7200000286102295,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmEnemySplitter: {
    targetMaxDimension: 0.8199999928474426,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmHeroDroneA: {
    targetMaxDimension: 1.0499999523162842,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmHeroDroneB: {
    targetMaxDimension: 1.0499999523162842,
    azimuth: 0.6,
    elevation: 0.3,
    minWidth: 100,
    minHeight: 70
  },
  swarmHeroDroneC: {
    targetMaxDimension: 1.0499999523162842,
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
  if (!probeIds.includes(id)) throw new Error(`unsupported neon-swarm probe ${String(id)}`);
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
  window.__AURA3D_R17_RELEASE_PROBE__ = { id, hash: asset.hash, route: `tests/browser/r17-probe-neon-swarm-harness?asset=${id}`, foregroundBounds: { x: 0, y: 0, width: 0, height: 0 }, foregroundMeasurement: "playwright-screenshot", minimumForeground: { width: view.minWidth, height: view.minHeight }, diagnostics: { backend: diagnostics.renderer?.runtime.backend, drawCalls: diagnostics.drawCalls, errors: diagnostics.errors ?? [], warnings: diagnostics.warnings ?? [], renderPath: diagnostics.renderPath ?? null, renderSize: diagnostics.renderSize ?? null }, failures };
}

async function waitFor(predicate: () => boolean, timeout: number): Promise<void> { const start = performance.now(); while (performance.now() - start < timeout) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error("timed out waiting for neon-swarm release probe"); }
