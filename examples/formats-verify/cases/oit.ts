/**
 * AUDIT row 41: weighted blended order-independent transparency through the public scene API, on both backends.
 * Every case except `oit-sorted` uses scene().transparencyMode("weighted") and must report
 * diag().transparency = { requested: "weighted", mode: "weighted" } (app.diagnostics().transparency).
 *   oit                  three mutually intersecting 50% panels (red, green, blue) and a translucent yellow box over an
 *                        opaque grey ground and white pillar, sun with shadows (default anti-aliasing).
 *   oit-sorted           the same scene with default sorted transparency (reference for the intersections).
 *   oit-msaa             `oit` with an explicit effects.antiAlias({ mode: "msaa" }) (4x scene target, resolved depth).
 *   oit-taa              `oit` with effects.antiAlias({ mode: "taa" }).
 *   oit-fog              `oit` with effects.fog({ density: 0.18 }).
 *   oit-env-background   `oit` lit by and drawn over environments.studio({ background: true }) (image lighting).
 *   oit-dof              `oit` with effects.depthOfField focused on the panels.
 *   oit-transmission     a refractive glass sphere (transmission 0.9) in front of the panels.
 *   oit-textured         panels with a 4x4 checkerboard base-colour texture at 60% opacity.
 *   oit-emissive-map     panels with a checkerboard emissive map (glowing squares) at 50% opacity.
 *   oit-instanced        nine instanced 50% cubes with per-instance colours, overlapping in a 3x3 cluster.
 *   oit-vertex-colors    one large triangle with red/green/blue vertex colours at 50% opacity crossing the panels.
 *   oit-clipping         `oit` with a scene clipping plane removing everything left of x = -0.2.
 *   oit-skinned          the skinned glTF quad fixture (alphaMode BLEND, 50%) over the panels; its joint shifts it +0.5 x.
 *   oit-large            a 64x48-segment 50% sphere (about 6000 triangles) intersecting the panels (no group cap).
 *   oit-ordered          `oit` where the yellow box has renderOrder 1 (composited after the panels' weighted group).
 *   oit-custom-shader    the three panels use a material.custom GLSL/WGSL shader (horizontal colour stripes, 50%
 *                        alpha); the custom fragment is wrapped in the weighted outputs.
 *   oit-reversed-z       `oit` with camera.perspective({ depth: { mode: "reversed" } }).
 *   oit-log-depth        `oit` with camera.perspective({ depth: { mode: "logarithmic" } }).
 *   oit-direct-canvas    `oit` with quality "auto": weighted runs on either route; when the engine picks the direct
 *                        canvas path, the renderer draws into its private HDR target and diag().transparency.output is
 *                        "private-hdr-target" (the engine keeps scenes with transparent materials on the HDR route, so
 *                        diag().renderPath.path is normally "hdr-msaa").
 *   oit-additive         `oit` plus three additive glowing discs crossing the panels (order-independent blend,
 *                        reported as diag().transparency.orderIndependent = 3).
 */
import {
  camera, clipping, createAuraApp, defineAuraAssets, effects, environments, geometry, instances, lights, material, model,
  primitives, scene, texture
} from "@aura3d/engine";
import manifest from "../../../fixtures/formats/gltf/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

const hex = (color: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as [number, number, number];

const glass = (color: string, extra: Record<string, unknown> = {}) =>
  material.pbr({ color, opacity: 0.5, roughness: 0.35, metalness: 0, ...extra } as never);

function checker(alpha: number, a: readonly number[] = [240, 50, 40], b: readonly number[] = [40, 60, 240]) {
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set([...(((i % 4) + (i >> 2)) % 2 ? a : b), alpha], i * 4);
  const handle = texture.data({ width: 4, height: 4, data, colorSpace: "srgb" });
  handle.minFilter = "nearest"; handle.magFilter = "nearest";
  return handle;
}

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "oit";
  // Horizontal stripes from the fragment's screen row; the WGSL twin reads `aura.u_tint` and the position builtin.
  const stripes = (color: string) => material.custom({
    glsl: { fragment: "uniform vec3 tint;\nout vec4 outColor;\nvoid main() {\n  float band = step(0.5, fract(gl_FragCoord.y / 24.0));\n  outColor = vec4(tint * (0.45 + 0.55 * band), 0.5);\n}" },
    wgsl: { fragment: "@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f {\n  let band = step(0.5, fract(p.y / 24.0));\n  return vec4f(aura.u_tint * (0.45 + 0.55 * band), 0.5);\n}" },
    uniforms: { tint: { type: "vec3", value: hex(color) } }, transparent: true, depthWrite: false, side: "double"
  } as never);
  const glow = (color: string) => material.custom({
    glsl: { fragment: "uniform vec3 tint;\nout vec4 outColor;\nvoid main() { outColor = vec4(tint * 0.6, 1.0); }" },
    wgsl: { fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(aura.u_tint * 0.6, 1.0); }" },
    uniforms: { tint: { type: "vec3", value: hex(color) } }, transparent: true, depthWrite: false, blending: "additive"
  } as never);
  const panelMaterial = (color: string) =>
    id === "oit-custom-shader" ? stripes(color) :
    id === "oit-textured" ? material.pbr({ texture: checker(153), roughness: 0.4, transparent: true } as never)
      : id === "oit-emissive-map" ? glass("#202020", { emissive: "#ffffff", emissiveIntensity: 2, emissiveMap: checker(255, [255, 200, 60], [0, 0, 0]) })
        : glass(color);
  let s = scene().background("#1b1f27");
  if (id !== "oit-sorted") s = s.transparencyMode("weighted");
  s = s
    .add(lights.sun({ elevationDeg: 50, azimuthDeg: 35, intensity: 2.5 }))
    .add(lights.ambient({ intensity: 0.35 }))
    .add(primitives.plane({ name: "ground", size: [12, 1, 12], material: material.pbr({ color: "#7a7a7a", roughness: 0.9 }) }))
    .add(primitives.box({ name: "pillar", size: [0.6, 3, 0.6], position: [0, 1.5, -1.6], material: material.pbr({ color: "#f2f2f2", roughness: 0.6 }) }))
    // Three panels crossing at the origin: each pair intersects, so per-object sorting cannot order them per pixel.
    .add(primitives.box({ name: "panel-red", size: [2.4, 1.6, 0.04], position: [0, 1.1, 0], rotation: [0, 0.6, 0], material: panelMaterial("#ff2a2a") }))
    .add(primitives.box({ name: "panel-green", size: [2.4, 1.6, 0.04], position: [0, 1.1, 0], rotation: [0, -0.6, 0], material: panelMaterial("#22dd44") }))
    .add(primitives.box({ name: "panel-blue", size: [2.4, 0.04, 2.0], position: [0, 1.1, 0], material: panelMaterial("#2a5cff") }))
    .add(primitives.box({ name: "box-yellow", size: [0.9, 0.9, 0.9], position: [0.9, 0.75, 0.6], rotation: [0.3, 0.5, 0],
      material: glass("#ffd21a"), ...(id === "oit-ordered" ? { renderOrder: 1 } : {}) } as never))
    .camera(camera.perspective({ position: [0, 2.6, 4.6], target: [0, 1, 0], fov: 45, near: 0.1, far: 200,
      ...(id === "oit-reversed-z" ? { depth: { mode: "reversed" } } : id === "oit-log-depth" ? { depth: { mode: "logarithmic" } } : {}) } as never));
  if (id === "oit-additive") {
    for (const [index, color] of ["#ff6a20", "#20ff9a", "#4a70ff"].entries()) {
      s = s.add(primitives.sphere({ name: `glow-${index}`, size: 0.7, position: [-0.8 + index * 0.8, 1.1, 0.3],
        material: glow(color) } as never));
    }
  }
  if (id === "oit-msaa") s = s.add(effects.antiAlias({ mode: "msaa" }));
  if (id === "oit-taa") s = s.add(effects.antiAlias({ mode: "taa" }));
  if (id === "oit-fog") s = s.add(effects.fog({ density: 0.18, color: "#9fb7d9" }));
  if (id === "oit-env-background") s = s.add(environments.studio({ background: true } as never));
  if (id === "oit-dof") s = s.add(effects.depthOfField({ focusDistance: 4.8, aperture: 0.6 } as never));
  if (id === "oit-transmission") s = s.add(primitives.sphere({ name: "lens", size: 0.9, position: [-0.7, 1.0, 1.4],
    material: material.pbr({ color: "#ffffff", transmission: 0.95, roughness: 0.05, metalness: 0, ior: 1.5 } as never) } as never));
  if (id === "oit-instanced") {
    const transforms = Array.from({ length: 9 }, (_, i) => ({ position: [((i % 3) - 1) * 0.45, 1.0 + Math.floor(i / 3) * 0.3, 1.2 - (i % 2) * 0.2] as const }));
    s = s.add(instances.box({ name: "cubes", size: [0.6, 0.6, 0.6], transforms,
      colors: ["#ff4040", "#40ff40", "#4040ff", "#ffff40", "#ff40ff", "#40ffff", "#ffffff", "#ff8040", "#8040ff"], material: glass("#ffffff") }));
  }
  if (id === "oit-vertex-colors") s = s.add(geometry.custom({ positions: [[-1.6, 0.3, 0.6], [1.6, 0.3, 0.6], [0, 2.4, -0.4]],
    normals: [[0, 0, 1], [0, 0, 1], [0, 0, 1]], colors: ["#ff0000", "#00ff00", "#0000ff"] } as never,
    { name: "rgb-triangle", material: glass("#ffffff", { vertexColors: "on" }) } as never));
  if (id === "oit-clipping") s = s.clipping(clipping.global({ planes: [[1, 0, 0, 0.2]] } as never));
  if (id === "oit-large") s = s.add(primitives.sphere({ name: "dense", size: 1.6, position: [0, 1.1, 0.2], material: glass("#ff60c0"),
    params: { widthSegments: 64, heightSegments: 48 } } as never));
  if (id === "oit-skinned") {
    const file = "skinned-blend.gltf" as const;
    const assets = defineAuraAssets({ quad: { type: "model", format: "gltf", url: fixtureUrl(`gltf/${file}`), sha256: manifest[file].sha256 } });
    s = s.add(model(assets.quad, { name: "skinned-glass", scaleMode: "world", position: [0, 1.2, 1.0], scale: 1.6 } as never));
  }
  const app = createAuraApp(canvas, { scene: s, renderer: { backend, allowFallback: false },
    ...(id === "oit-direct-canvas" ? { quality: "auto" } : {}) } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, unknown> }).diagnostics();
      const post = d.post as { antiAlias?: unknown } | undefined;
      return { backend: d.backend, transparency: d.transparency ?? null, antiAlias: post?.antiAlias ?? null, renderPath: d.renderPath ?? null,
        errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls };
    }
  };
};
