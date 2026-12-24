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
    __TASK_STATE__?: { turntableAngleDeg: number; paintFinish: string; paintColor: "red" | "blue" | "black" };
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

type PaintColor = "red" | "blue" | "black";
const PAINTS: Record<PaintColor, { color: string; metallic: number; roughness: number }> = {
  red: { color: "#6e0412", metallic: 0.4, roughness: 0.3 },
  blue: { color: "#0a2a8c", metallic: 0.65, roughness: 0.28 },
  black: { color: "#030304", metallic: 0.15, roughness: 0.22 }
};
// Only the base layer changes: the clear coat, flake normal map and env response are identical for every colour.
const makePaint = (c: PaintColor) =>
  material.physical({
    ...PAINTS[c],
    clearcoat: 1,
    clearcoatRoughness: 0.025,
    normal: flakeMap,
    normalScale: 0.45,
    envMapIntensity: 1.1
  });
const paint = makePaint("red");
const PAINT_IDS = ["body", "nose", "tail", "roof"];
const chrome = material.pbr({ color: "#f2f4f8", metallic: 1, roughness: 0.06, envMapIntensity: 1.8 });
const glass = material.physical({
  color: "#020406",
  metallic: 0,
  roughness: 0.12,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  envMapIntensity: 0.45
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
      primitives.sphere({ name: "body", size: [3.9, 1.25, 2.0], material: paint }).position(0, 0.68, 0).runtime({ id: "paint-body", mutable: true }),
      // front nose / tail swell for a streamlined silhouette
      primitives.sphere({ name: "nose", size: [1.5, 0.7, 1.55], material: paint }).position(1.45, 0.5, 0).runtime({ id: "paint-nose", mutable: true }),
      primitives.sphere({ name: "tail", size: [1.4, 0.75, 1.6], material: paint }).position(-1.5, 0.54, 0).runtime({ id: "paint-tail", mutable: true }),
      // cabin: dark glass dome with painted roof cap
      primitives.sphere({ name: "cabin-glass", size: [2.0, 1.0, 1.4], material: glass }).position(-0.2, 1.1, 0),
      primitives.sphere({ name: "roof", size: [1.5, 0.45, 1.05], material: paint }).position(-0.2, 1.46, 0).runtime({ id: "paint-roof", mutable: true }),
      // chrome belt trim around the body
      primitives
        .torus({ name: "belt", size: [3.98, 2.08, 2.5], params: { tube: 0.03 }, material: chrome })
        .rotate(Math.PI / 2, 0, 0)
        .position(0, 0.5, 0),
      // chrome front bumper strip and grille bar
      primitives.capsule({ name: "bumper", size: [0.08, 1.2, 0.08], material: chrome }).rotate(Math.PI / 2, 0, 0).position(2.06, 0.38, 0),
      primitives.capsule({ name: "bumper-r", size: [0.08, 1.1, 0.08], material: chrome }).rotate(Math.PI / 2, 0, 0).position(-2.0, 0.38, 0),
      // wheels
      ...[
        [1.15, 0.78],
        [1.15, -0.78],
        [-1.15, 0.78],
        [-1.15, -0.78]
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
    .add(lights.directional({ name: "strip-side", position: [6, 3, 1], target: [0, 0.6, 0], intensity: 0.8, color: "#ffffff" }))
    .add(lights.directional({ name: "rim", position: [-3, 2.5, -6], target: [0, 0.6, 0], intensity: 1.2, color: "#8fb8ff" }))
    // platform
    .add(primitives.cylinder({ name: "base", size: [PR * 2 + 0.3, 0.2, PR * 2 + 0.3], material: material.pbr({ color: "#08090c", metallic: 0.1, roughness: 0.55 }), castShadow: false }).position(0, 0.1 - 0.0, 0))
    .add(
      surfaces.mirror({
        name: "deck-mirror",
        size: [PR * 2, PR * 2],
        position: [0, TOP + 0.002, 0],
        resolution: 512,
        tint: "#2a2d34",
        geometry: polyTris
      })
    )
    .add(primitives.torus({ name: "ring-light", size: [PR * 2 - 0.1, PR * 2 - 0.1, PR * 2 - 0.1], params: { tube: 0.006 }, material: material.pbr({ color: "#bfd6ff", emissive: "#7fb0ff", emissiveIntensity: 2.5, roughness: 0.4 }), castShadow: false }).rotate(Math.PI / 2, 0, 0).position(0, TOP + 0.01, 0))
    .add(car)
    .add(effects.bloom({ intensity: 0.3, threshold: 1.0, radius: 0.4 }))
    .camera(camera.perspective({ position: [4.7, 1.8, 6.4], target: [0, 0.8, 0], fov: 34 }))
});

let paintColor: PaintColor = "red";
let angle = 0;
const publish = (): void => {
  window.__TASK_STATE__ = { turntableAngleDeg: angle, paintFinish: "clearcoat", paintColor };
};
publish();

const setPaint = (c: PaintColor): void => {
  paintColor = c;
  const spec = makePaint(c);
  for (const id of PAINT_IDS) app.nodes.require(`paint-${id}`).setMaterial(spec);
  for (const [name, btn] of Object.entries(buttons)) btn.setAttribute("aria-pressed", String(name === c));
  publish();
};

const bar = document.createElement("div");
bar.style.cssText = "display:flex;gap:8px;padding:8px 0 0 8px";
const buttons: Record<string, HTMLButtonElement> = {};
const SWATCH: Record<PaintColor, string> = { red: "#b0081c", blue: "#1d4fd0", black: "#111114" };
for (const c of ["red", "blue", "black"] as const) {
  const b = document.createElement("button");
  b.type = "button";
  b.id = `paint-${c}`;
  b.textContent = c[0]!.toUpperCase() + c.slice(1);
  b.style.cssText = `padding:6px 16px;border:2px solid #555;border-left:14px solid ${SWATCH[c]};border-radius:4px;background:#1b1c20;color:#fff;font:13px system-ui,sans-serif;cursor:pointer`;
  b.setAttribute("aria-pressed", String(c === "red"));
  b.addEventListener("click", () => setPaint(c));
  buttons[c] = b;
  bar.appendChild(b);
}
document.getElementById("app")?.insertAdjacentElement("afterend", bar);

app.onFrame((f) => {
  angle += 20 * f.dt;
  app.nodes.require("car").setRotation(0, (angle * Math.PI) / 180, 0);
  publish();
});
void app.ready().then(() => {
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__EVAL_READY__ = true; }));
});
