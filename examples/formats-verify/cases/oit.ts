/**
 * AUDIT row 41: weighted blended order-independent transparency through the public scene API.
 *   oit          scene().transparencyMode("weighted"): three mutually intersecting 50%-opacity panels (red, green,
 *                blue) plus a translucent yellow box crossing them, over an opaque grey ground and an opaque white
 *                pillar behind the stack, lit by a shadow-casting sun.
 *   oit-sorted   the same scene with the default sorted transparency (reference for the intersections).
 *   oit-msaa     weighted mode with an explicit effects.antiAlias({ mode: "msaa" }): must keep sorted
 *                transparency and report WEIGHTED_TRANSPARENCY_MSAA_UNSUPPORTED in diag().transparency.
 * diag().transparency is app.diagnostics().transparency ({ requested, mode, code?, reason? }).
 */
import { camera, createAuraApp, effects, lights, material, primitives, scene } from "@aura3d/engine";
import type { FormatsVerifyMount } from "./types";

const glass = (color: string) => material.pbr({ color, opacity: 0.5, roughness: 0.35, metalness: 0 });

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "oit";
  let s = scene().background("#1b1f27");
  if (id !== "oit-sorted") s = s.transparencyMode("weighted");
  s = s
    .add(lights.sun({ elevationDeg: 50, azimuthDeg: 35, intensity: 2.5 }))
    .add(lights.ambient({ intensity: 0.35 }))
    .add(primitives.plane({ name: "ground", size: [12, 1, 12], material: material.pbr({ color: "#7a7a7a", roughness: 0.9 }) }))
    .add(primitives.box({ name: "pillar", size: [0.6, 3, 0.6], position: [0, 1.5, -1.6], material: material.pbr({ color: "#f2f2f2", roughness: 0.6 }) }))
    // Three panels crossing at the origin: each pair intersects, so per-object sorting cannot order them per pixel.
    .add(primitives.box({ name: "panel-red", size: [2.4, 1.6, 0.04], position: [0, 1.1, 0], rotation: [0, 0.6, 0], material: glass("#ff2a2a") }))
    .add(primitives.box({ name: "panel-green", size: [2.4, 1.6, 0.04], position: [0, 1.1, 0], rotation: [0, -0.6, 0], material: glass("#22dd44") }))
    .add(primitives.box({ name: "panel-blue", size: [2.4, 0.04, 2.0], position: [0, 1.1, 0], material: glass("#2a5cff") }))
    .add(primitives.box({ name: "box-yellow", size: [0.9, 0.9, 0.9], position: [0.9, 0.75, 0.6], rotation: [0.3, 0.5, 0], material: glass("#ffd21a") }))
    .camera(camera.perspective({ position: [0, 2.6, 4.6], target: [0, 1, 0], fov: 45 }));
  if (id === "oit-msaa") s = s.add(effects.antiAlias({ mode: "msaa" }));
  const app = createAuraApp(canvas, { scene: s, renderer: { backend, allowFallback: false } } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, unknown> }).diagnostics();
      const post = d.post as { antiAlias?: unknown } | undefined;
      return { backend: d.backend, transparency: d.transparency ?? null, antiAlias: post?.antiAlias ?? null, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls };
    }
  };
};
