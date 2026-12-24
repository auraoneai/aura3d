import {
  camera,
  createAuraApp,
  effects,
  environments,
  groups,
  lights,
  material,
  primitives,
  scene,
  surfaces,
  texture
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { turntableAngleDeg: number; paintFinish: string };
    __EVAL_READY__?: boolean;
  }
}

// ---- deterministic RNG so the flake pattern is stable ----
let seed = 1337;
const rnd = (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

// ---- metallic flake normal map (generated in code) ----
const FS = 1024;
const flakeCanvas = document.createElement("canvas");
flakeCanvas.width = FS;
flakeCanvas.height = FS;
{
  const ctx = flakeCanvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(FS, FS);
    for (let i = 0; i < FS * FS; i += 1) {
      const tilt = rnd() < 0.55 ? 0.9 : 0.2;
      let nx = (rnd() * 2 - 1) * tilt;
      let ny = (rnd() * 2 - 1) * tilt;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      img.data[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i * 4 + 2] = Math.round((nz / l * 0.5 + 0.5) * 255);
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
}
const flakeMap = texture.canvas({ canvas: flakeCanvas, colorSpace: "linear" });

const paint = material.physical({
  color: "#9a0614",
  metallic: 0.55,
  roughness: 0.32,
  clearcoat: 1,
  clearcoatRoughness: 0.025,
  normal: flakeMap,
  normalScale: 0.45,
  envMapIntensity: 1.6
});
const chrome = material.pbr({ color: "#f2f4f8", metallic: 1, roughness: 0.06, envMapIntensity: 1.8 });
const glass = material.physical({
  color: "#04070b",
  metallic: 0.2,
  roughness: 0.05,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  envMapIntensity: 1.8
});
const rubber = material.pbr({ color: "#0b0b0d", metallic: 0, roughness: 0.75 });

// ---- circular platform reflector polygon ----
const ring: [number, number][] = [];
const SEG = 64;
const polyTris: [number, number][] = [];
for (let i = 0; i < SEG; i += 1) {
  const a0 = (i / SEG) * Math.PI * 2;
  const a1 = ((i + 1) / SEG) * Math.PI * 2;
  polyTris.push([0.5, 0.5]);
  polyTris.push([0.5 + Math.cos(a0) * 0.5, 0.5 + Math.sin(a0) * 0.5]);
  polyTris.push([0.5 + Math.cos(a1) * 0.5, 0.5 + Math.sin(a1) * 0.5]);
}
void ring;

const PR = 3.1; // platform radius
const TOP = 0.2; // platform top height

// ---- the car (all in a rotating group; origin at platform centre, on the deck) ----
const car = groups
  .create(
    "car",
    [
      // body
      primitives.sphere({ name: "body", size: [3.9, 1.0, 1.9], material: paint }).position(0, 0.62, 0),
      // front nose / tail swell for a streamlined silhouette
      primitives.sphere({ name: "nose", size: [1.5, 0.7, 1.55], material: paint }).position(1.45, 0.5, 0),
      primitives.sphere({ name: "tail", size: [1.4, 0.75, 1.6], material: paint }).position(-1.5, 0.54, 0),
      // cabin: dark glass dome with painted roof cap
      primitives.sphere({ name: "cabin-glass", size: [1.95, 0.85, 1.42], material: glass }).position(-0.2, 1.0, 0),
      primitives.sphere({ name: "roof", size: [1.35, 0.3, 1.2], material: paint }).position(-0.2, 1.4, 0),
      // chrome belt trim around the body
      primitives
        .torus({ name: "belt", size: [4.0, 4.0, 4.0], params: { tube: 0.006 }, material: chrome })
        .rotate(Math.PI / 2, 0, 0)
        .scale(1, 1, 1)
        .position(0, 0.42, 0),
      // chrome front bumper strip and grille bar
      primitives.capsule({ name: "bumper", size: [0.08, 1.2, 0.08], material: chrome }).rotate(Math.PI / 2, 0, 0).position(2.06, 0.38, 0),
      primitives.capsule({ name: "bumper-r", size: [0.08, 1.1, 0.08], material: chrome }).rotate(Math.PI / 2, 0, 0).position(-2.0, 0.38, 0),
      // wheels
      ...[
        [1.15, 0.82],
        [1.15, -0.82],
        [-1.15, 0.82],
        [-1.15, -0.82]
      ].flatMap(([x, z], i) => [
        primitives
          .cylinder({ name: `tyre${i}`, size: [0.8, 0.32, 0.8], material: rubber })
          .rotate(Math.PI / 2, 0, 0)
          .position(x!, 0.4, z!),
        primitives
          .cylinder({ name: `rim${i}`, size: [0.5, 0.34, 0.5], material: chrome })
          .rotate(Math.PI / 2, 0, 0)
          .position(x!, 0.4, z! + (z! > 0 ? 0.01 : -0.01))
      ])
    ],
    { position: [0, TOP, 0] }
  )
  .runtime({ id: "car", mutable: true });

const app = createAuraApp("#app", {
  scene: scene({ background: "#05060a" })
    .add(environments.studio({ preset: "softbox", intensity: 1.0, background: false }))
    // long soft-box strips (key from above-left, side strip right, rear rim)
    .add(lights.directional({ name: "strip-top", position: [-2, 7, 2], target: [0, 0.6, 0], intensity: 2.2, color: "#fff6ea", shadow: true }))
    .add(lights.directional({ name: "strip-side", position: [6, 3, 1], target: [0, 0.6, 0], intensity: 1.4, color: "#ffffff" }))
    .add(lights.directional({ name: "rim", position: [-3, 2.5, -6], target: [0, 0.6, 0], intensity: 1.6, color: "#8fb8ff" }))
    // platform
    .add(primitives.cylinder({ name: "base", size: [PR * 2 + 0.3, 0.2, PR * 2 + 0.3], material: material.pbr({ color: "#0a0b0e", metallic: 0.6, roughness: 0.35 }), castShadow: false }).position(0, 0.1 - 0.0, 0))
    .add(
      surfaces.reflection({
        kind: "planar-reflector",
        name: "deck-mirror",
        size: [PR * 2, PR * 2],
        position: [0, TOP + 0.002, 0],
        resolution: 512,
        roughness: 0.25,
        tint: "#3a3d44",
        geometry: polyTris
      } as never)
    )
    .add(primitives.torus({ name: "ring-light", size: [PR * 2 - 0.1, PR * 2 - 0.1, PR * 2 - 0.1], params: { tube: 0.006 }, material: material.pbr({ color: "#bfd6ff", emissive: "#7fb0ff", emissiveIntensity: 2.5, roughness: 0.4 }), castShadow: false }).rotate(Math.PI / 2, 0, 0).position(0, TOP + 0.01, 0))
    .add(car)
    .add(effects.bloom({ intensity: 0.35, threshold: 0.85, radius: 0.5 }))
    .camera(camera.perspective({ position: [5.6, 2.1, 7.6], target: [0, 0.75, 0], fov: 34 }))
});

window.__TASK_STATE__ = { turntableAngleDeg: 0, paintFinish: "clearcoat" };
let angle = 0;
app.onFrame((f) => {
  angle += 20 * f.dt;
  app.nodes.require("car").setRotation(0, (angle * Math.PI) / 180, 0);
  window.__TASK_STATE__ = { turntableAngleDeg: angle, paintFinish: "clearcoat" };
});
void app.ready().then(() => {
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__EVAL_READY__ = true; }));
});
