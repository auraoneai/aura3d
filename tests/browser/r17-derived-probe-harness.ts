import { camera, createAuraApp, lights, model, scene } from "@aura3d/engine";
type DerivedId = "corridorAlarmBeacon" | "corridorBlastDoor" | "corridorCrate" | "corridorPulseRifle" | "corridorWardenAA";
const derived: Record<DerivedId, { url: string; hash: string; targetMaxDimension: number }> = {
  corridorAlarmBeacon: { url: "/aura-assets/corridorAlarmBeacon.5b95f9d3.glb", hash: "sha256-5b95f9d38432d5d798869dfd952e4e1b97548785e012b0286baaea44fae25c21", targetMaxDimension: 1 },
  corridorBlastDoor: { url: "/aura-assets/corridorBlastDoor.b41122f6.glb", hash: "sha256-b41122f6d359df74517bb421197234dde33ddd30de25f581bc3b0e409b8b1020", targetMaxDimension: 4 },
  corridorCrate: { url: "/aura-assets/corridorCrate.fec71d26.glb", hash: "sha256-fec71d26941c33dbadf757faec2751521cc390a13c8f96bc72b4c23828dcdd90", targetMaxDimension: 1.2 },
  corridorPulseRifle: { url: "/aura-assets/corridorPulseRifle.977125b2.glb", hash: "sha256-977125b2ad609aaab269c2da19d6308dadc1c18d6af627d1414c60e562689981", targetMaxDimension: 1 },
  corridorWardenAA: { url: "/aura-assets/corridorWardenAA.aaf55472.glb", hash: "sha256-aaf554727ac9c30d0d5a9ffc1f1452b756cce149b37eb21d847ade26d44a1780", targetMaxDimension: 2 }
};
declare global { interface Window { __AURA3D_R17_DERIVED_PROBE__?: unknown; __AURA3D_R17_DERIVED_PROBE_ERROR__?: string } }
void run().catch((error) => { window.__AURA3D_R17_DERIVED_PROBE_ERROR__ = error instanceof Error ? error.message : String(error); });
function waitFor(cond: () => boolean, ms: number): Promise<void> {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (cond()) return resolve();
      if (performance.now() - start > ms) return reject(new Error("waitFor timeout"));
      requestAnimationFrame(tick);
    };
    tick();
  });
}
async function run(): Promise<void> {
  const id = new URLSearchParams(location.search).get("asset") as DerivedId;
  const entry = derived[id];
  if (!entry) throw new Error(`unsupported derived probe ${String(id)}`);
  const consoleErrors: string[] = [];
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => { consoleErrors.push(args.map((a) => String(a)).join(" ").slice(0, 300)); origError(...args); };
  const asset = { type: "model", format: "glb", url: entry.url, hash: entry.hash } as never;
  const node = model(asset, { name: `r17-derived-probe-${id}`, targetMaxDimension: entry.targetMaxDimension });
  const app = createAuraApp("#probe-stage", {
    pixelRatio: 1,
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic" },
    scene: scene().background("#07131f")
      .camera(camera.frameAsset(asset, { targetMaxDimension: entry.targetMaxDimension, padding: 0.94, fov: 32, azimuth: 0.6, elevation: 0.3 }))
      .add(node)
      .add(lights.studio())
  });
  let waitError: string | undefined;
  try {
    await waitFor(() => app.diagnostics().drawCalls > 0, 30_000);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  } catch (error) {
    waitError = error instanceof Error ? error.message : String(error);
  }
  const diag = app.diagnostics();
  window.__AURA3D_R17_DERIVED_PROBE__ = {
    id,
    url: entry.url,
    waitError,
    consoleErrors: consoleErrors.slice(0, 8),
    drawCalls: diag.drawCalls,
    renderSize: diag.renderSize,
    backend: diag.backend
  };
}
