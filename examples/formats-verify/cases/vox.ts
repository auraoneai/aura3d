/**
 * AUDIT row 40 VOX case: fixtures/formats/vox/scene-v200.vox (tools/formats-fixtures/models-row40.mjs) through
 * `model(assets.x)` and the built-in VOX format. MagicaVoxel 200 scene graph, one voxel = 1 m, +Z up -> +Y up:
 *   floor    4x4 checker of red (230,40,40) / green (40,200,60) at y 0..1, x/z -2..2
 *   pillars  two 1x1x3 stacks standing on the floor (y 1..4), blue (40,80,230) bottom, yellow (240,210,40) middle,
 *            white (245,245,245) top; one at x -1..0, z 0..1 and one at x 1..2, z -2..-1 (one model instanced twice)
 *   bar      3 voxels floating at x -1..0, y 3..4, rotated 90 deg so it runs along -Z (z -4..-1): steel metal
 *            (150,160,175), orange emissive (255,140,20, strength 2) and cyan glass (80,220,230, transmission 0.8)
 *   vox-anim  hop-animated.vox: a red 2x2x2 cube steps x -4 -> (0, up 3) -> +4 -> back at 0 turned 90 deg, at 0.5 s
 *             intervals ("VOX animation", 10 fps from nTRN keys 0/5/10/15); a green 4-voxel bar at z -4 disappears
 *             from 1.0 s. `&t=<seconds>` pins the clip time.
 */
import { camera, createAuraApp, defineAuraAssets, environments, lights, model, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/vox/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const animated = q.get("case") === "vox-anim";
  const FILE = (animated ? "hop-animated.vox" : "scene-v200.vox") as keyof typeof manifest;
  const pinned = q.get("t");
  const time = pinned === null ? undefined : Number(pinned);
  const assets = defineAuraAssets({ voxels: { type: "model", format: "vox", url: fixtureUrl(`vox/${FILE}`), sha256: manifest[FILE].sha256, formatMetadata: { adapter: "vox", version: "200" }, ...(animated ? { metadata: { animations: ["VOX animation"] } } : {}) } });
  let subject = model(assets.voxels, { name: "voxels", scaleMode: "world" }).runtime({ id: "voxels" });
  if (animated) subject = subject.animate({ clip: "VOX animation", ...(time !== undefined && Number.isFinite(time) ? { loop: false, captureTime: time } : { loop: true }) }) as typeof subject;
  const base = scene().background("#14181f");
  // The steel voxel is a metal, which shows nothing but its surroundings: give it some.
  if (!animated) base.add(environments.studio({ preset: "softbox", intensity: 0.5, background: false }));
  const app = createAuraApp(canvas, {
    scene: base
      .add(lights.ambient({ intensity: 0.7 }))
      .add(lights.sun({ elevationDeg: 50, azimuthDeg: 35, intensity: 2.2 }))
      .camera(camera.perspective(animated ? { position: [0, 4, 12], target: [0, 1.5, 0], fov: 50 } : { position: [7, 6.5, 7], target: [0.5, 1.5, -0.5], fov: 45 }))
      .add(subject),
    renderer: { backend, allowFallback: false }
  } as never);
  return { app, diag: () => ({ ...modelDiag(app, FILE, "voxels"), captureTime: time }) };
};

/** Shared evidence for the model-format cases: backend, errors, warnings, draw calls and asset state. */
export function modelDiag(app: unknown, file: string, id: string): Record<string, unknown> {
  const a = app as { diagnostics(): Record<string, unknown>; nodes: { get(id: string): { importedAssetEvidence?(): unknown } | undefined } };
  const d = a.diagnostics();
  return { file, backend: d.backend, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls, assets: d.assets, importedAssetEvidence: a.nodes.get(id)?.importedAssetEvidence?.() };
}
