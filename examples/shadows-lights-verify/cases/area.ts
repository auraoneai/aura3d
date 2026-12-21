/**
 * Area-light verification cases (AUDIT row 13): rect, disc, sphere, tube, textured and anisotropic `lights.area`
 * lights, each the only light over a dark glossy floor and a few PBR objects of mixed roughness.
 */
import { camera, lights, material, primitives, scene, texture, type AuraSceneBuilder } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

type AreaOptions = Parameters<typeof lights.area>[0];

function stage(light: AreaOptions): AuraSceneBuilder {
  return scene()
    .camera(camera.perspective({ position: [0, 2.4, 6], target: [0, 0.6, 0], fov: 45 }))
    .add(primitives.plane({ name: "glossy-floor", size: [12, 1, 12], material: material.pbr({ color: "#1a1c20", roughness: 0.12, metallic: 0 }) }))
    .add(primitives.sphere({ name: "rough-ball", size: 0.9, material: material.pbr({ color: "#c8ccd2", roughness: 0.75 }) }).position(-1.6, 0.45, 0.2))
    .add(primitives.sphere({ name: "chrome-ball", size: 0.9, material: material.pbr({ color: "#e6e6e6", roughness: 0.08, metallic: 1 }) }).position(0, 0.45, 0.6))
    .add(primitives.box({ name: "satin-box", size: [0.8, 0.8, 0.8], material: material.pbr({ color: "#8a5a3c", roughness: 0.4 }) }).position(1.6, 0.4, 0))
    .add(lights.area(light));
}

const COMMON = [
  "the scene is lit only by the area light: no other highlight, no black frame, no NaN/magenta pixels",
  "the glossy floor shows one reflected highlight of the emitter in front of the objects",
  "renders the same shape on webgl2 and webgpu (mean luma within 10% between backends)",
  "no AREA_LIGHT_* or OPTION_IGNORED warning in window.__AURA3D_VERIFY__.warnings unless the case expects one"
];

/** A 64x64 sRGB stripe texture: left half warm orange, right half cool blue (top half brighter). */
function stripeTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const o = (y * size + x) * 4;
      const warm = x < size / 2;
      const bright = y < size / 2 ? 1 : 0.55;
      data[o] = Math.round((warm ? 255 : 40) * bright);
      data[o + 1] = Math.round((warm ? 140 : 110) * bright);
      data[o + 2] = Math.round((warm ? 30 : 255) * bright);
      data[o + 3] = 255;
    }
  }
  return texture.data({ width: size, height: size, data, format: "rgba8", colorSpace: "srgb" });
}

export const AREA_CASES: readonly VerifyCase[] = [
  {
    id: "area-rect",
    title: "lights.area rect 2 x 0.6 overhead (baseline)",
    build: () => stage({ name: "rect", shape: "rect", position: [0, 2.2, 0.4], direction: [0, -1, 0], up: [0, 0, 1], size: [2, 0.6], intensity: 18, color: "#fff4e6" }),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [...COMMON, "the floor highlight is a rounded-corner rectangle about 3x wider than deep"]
  },
  {
    id: "area-disc",
    title: "lights.area disc radius 0.6 overhead",
    build: () => stage({ name: "disc", shape: "disc", position: [0, 2.2, 0.4], direction: [0, -1, 0], up: [0, 0, 1], size: [0.6, 0.6], intensity: 18, color: "#fff4e6" }),
    frameBudgetMs: { webgl2: 9, webgpu: 9 },
    criteria: [...COMMON, "the disc highlight on the glossy floor and in the chrome ball is round (an ellipse foreshortened by the view), not square: no straight edges or corners",
      "compared with area-rect, the highlight has no corners and the total floor brightness is lower (pi/4 of a 1.2 x 1.2 square)"]
  },
  {
    id: "area-sphere",
    title: "lights.area sphere radius 0.25 floating at 1.6 m",
    build: () => stage({ name: "sphere", shape: "sphere", position: [0.6, 1.6, 1.2], size: [0.25, 0.25], intensity: 40, color: "#fff4e6" }),
    frameBudgetMs: { webgl2: 9, webgpu: 9 },
    criteria: [...COMMON, "the chrome ball reflects a small round bright dot (a sphere), the floor highlight is a round blob",
      "lighting falls off radially around the point below the sphere on the floor (no directional cut-off: the sphere emits in all directions, the objects' sides facing it are lit)",
      "the box's top face and its face toward the sphere are both lit (a one-sided disc would light only one of them)"]
  },
  {
    id: "area-tube",
    title: "lights.area tube 2.4 m x radius 0.04 along x",
    build: () => stage({ name: "tube", shape: "tube", position: [0, 1.8, 1.0], direction: [0, -1, 0], up: [0, 0, 1], size: [2.4, 0.04], intensity: 60, color: "#e8f0ff" }),
    frameBudgetMs: { webgl2: 9, webgpu: 9 },
    criteria: [...COMMON, "the floor and chrome ball show a long thin line highlight along the x axis (a fluorescent tube), much longer than wide",
      "the tube lights surfaces on all sides of its axis (the box's front face toward +z is lit), unlike a one-sided rect"]
  },
  {
    id: "area-textured",
    title: "lights.area rect 2 x 1 with a warm|cool stripe emission texture",
    build: () => stage({ name: "textured", shape: "rect", position: [0, 2.2, 0.4], direction: [0, -1, 0], up: [0, 0, 1], size: [2, 1], intensity: 18, textured: stripeTexture() }),
    frameBudgetMs: { webgl2: 10, webgpu: 10 },
    criteria: [...COMMON, "the floor reflection of the emitter is split: the -x half orange, the +x half blue (the texture's left/right halves along the light's right axis)",
      "the rough ball's -x side is tinted warmer than its +x side; diffuse light mixes both colours smoothly",
      "the reflection is not uniform white (the texture is applied) and not a flat average colour"]
  },
  {
    id: "area-anisotropic",
    title: "lights.area disc radius 0.25, anisotropic 0.85 along x, over a semi-glossy floor",
    build: () => scene()
      .camera(camera.perspective({ position: [0, 2.4, 6], target: [0, 0.4, 0], fov: 45 }))
      .add(primitives.plane({ name: "semi-gloss-floor", size: [12, 1, 12], material: material.pbr({ color: "#202228", roughness: 0.3 }) }))
      .add(primitives.sphere({ name: "satin-ball", size: 1, material: material.pbr({ color: "#d0d4da", roughness: 0.35, metallic: 1 }) }).position(0, 0.5, 0))
      .add(lights.area({ name: "aniso", shape: "disc", position: [0, 2.2, 1.6], direction: [0, -1, 0], up: [0, 0, 1], size: [0.25, 0.25], intensity: 30, anisotropic: true, anisotropy: 0.85 })),
    frameBudgetMs: { webgl2: 9, webgpu: 9 },
    criteria: ["the floor highlight of the small disc is clearly stretched along the x axis (at least 2x wider than an isotropic disc of the same size would be), not a round spot",
      "the satin ball's highlight is elongated horizontally",
      "renders the same on webgl2 and webgpu (mean luma within 10%)",
      "no NaN/magenta pixels, no black frame"]
  }
];
