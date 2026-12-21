// Options-truth GPU verification: SMAA on the legacy/compat post chain (audit row 35) and antiAlias intensity.
// A thin, slightly rotated white bar on black gives long staircase edges.
import { camera, effects, primitives, scene, type AuraSceneBuilder } from "@aura3d/engine";

export function buildSmaaCase(caseId: string): { readonly scene: AuraSceneBuilder; readonly appOptions: Record<string, unknown> } {
  const mode = caseId === "smaa-compat" || caseId === "smaa-compat-half" ? "smaa" : caseId === "smaa-compat-off" ? "off" : undefined;
  if (!mode) throw new Error(`unknown smaa case ${caseId}`);
  const world = scene().background("#000000")
    .camera(camera.perspective({ position: [0, 0, 6], target: [0, 0, 0], fov: 40 }))
    .add(primitives.box({ name: "bar", size: [5, 0.25, 0.25], rotation: [0, 0, 0.12], material: { color: "#ffffff", unlit: true } as never }))
    .add(primitives.box({ name: "bar2", size: [0.25, 3, 0.25], rotation: [0, 0, -0.3], position: [1.5, 0, 0], material: { color: "#ffffff", unlit: true } as never }))
    .add(effects.antiAlias({ mode, ...(caseId === "smaa-compat-half" ? { intensity: 0.5 } : {}) }));
  // compat.post "3.0" routes the frame through the legacy chain; MSAA is pinned off by the smaa resolution.
  return { scene: world, appOptions: { compat: { post: "3.0" }, renderer: { quality: "high" } } };
}
