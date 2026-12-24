import {
  camera,
  createAuraApp,
  effects,
  environments,
  geometry,
  group,
  lights,
  material,
  primitives,
  scene
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { turntableAngleDeg: number; paintFinish: string; paintColor: "red" | "blue" | "black" };
    __EVAL_READY__?: boolean;
  }
}

type V3 = [number, number, number];

// ---------- procedural smooth surfaces ----------
const spow = (x: number, e: number): number => Math.sign(x) * Math.pow(Math.abs(x), e);

interface SuperParams {
  a: number; // half length (x)
  b: number; // half height (y)
  c: number; // half width (z)
  e1: number; // vertical squareness (small = boxy)
  e2: number; // plan squareness
  taper: number; // narrowing of the width towards both ends
  uvScale: number;
}

function superSurface(p: SuperParams, u: number, v: number): V3 {
  const cu = spow(Math.cos(u), p.e1);
  const x = p.a * cu * spow(Math.cos(v), p.e2);
  const y = p.b * spow(Math.sin(u), p.e1);
  const nx = x / p.a;
  const z = p.c * cu * spow(Math.sin(v), p.e2) * (1 - p.taper * nx * nx);
  return [x, y, z];
}

function superGeometry(p: SuperParams, R = 96, S = 48) {
  const positions = new Float32Array((S + 1) * R * 3);
  const uvs = new Float32Array((S + 1) * R * 2);
  const indices: number[] = [];
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let j = 0; j <= S; j += 1) {
    const u = -Math.PI / 2 + (j / S) * Math.PI;
    for (let i = 0; i < R; i += 1) {
      const v = (i / R) * Math.PI * 2;
      const pt = superSurface(p, u, v);
      const k = j * R + i;
      positions.set(pt, k * 3);
      uvs.set([(i / R) * p.uvScale * 2, (j / S) * p.uvScale], k * 2);
      for (let q = 0; q < 3; q += 1) {
        min[q] = Math.min(min[q]!, pt[q]!);
        max[q] = Math.max(max[q]!, pt[q]!);
      }
    }
  }
  for (let j = 0; j < S; j += 1) {
    for (let i = 0; i < R; i += 1) {
      const i2 = (i + 1) % R;
      const a0 = j * R + i;
      const a1 = j * R + i2;
      const b0 = (j + 1) * R + i;
      const b1 = (j + 1) * R + i2;
      // outward-facing winding (v runs from +x towards +z)
      indices.push(a0, b0, a1, a1, b0, b1);
    }
  }
  const normals = geometry.computeNormals({ positions, indices });
  // pin pole normals so the collapsed rings shade cleanly
  for (let i = 0; i < R; i += 1) {
    normals.set([0, -1, 0], i * 3);
    normals.set([0, 1, 0], (S * R + i) * 3);
  }
  return geometry.define({ positions, normals, indices, uvs, bounds: { min, max } });
}

// A thin tube following a closed loop of points (used for chrome trim).
function tubeLoop(points: V3[], radius: number, sides = 10) {
  const n = points.length;
  const positions = new Float32Array(n * sides * 3);
  const indices: number[] = [];
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i += 1) {
    const p = points[i]!;
    const nx = points[(i + 1) % n]!;
    const pv = points[(i + n - 1) % n]!;
    let tx = nx[0] - pv[0];
    let ty = nx[1] - pv[1];
    let tz = nx[2] - pv[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    // frame: radial in the XZ plane from the loop, and up
    const ux = 0, uy = 1, uz = 0;
    // side = up x tangent
    let sx = uy * tz - uz * ty;
    let sy = uz * tx - ux * tz;
    let sz = ux * ty - uy * tx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    // second axis = tangent x side
    const wx = ty * sz - tz * sy;
    const wy = tz * sx - tx * sz;
    const wz = tx * sy - ty * sx;
    for (let s = 0; s < sides; s += 1) {
      const t = (s / sides) * Math.PI * 2;
      const c = Math.cos(t) * radius;
      const d = Math.sin(t) * radius;
      const pt: V3 = [p[0] + sx * c + wx * d, p[1] + sy * c + wy * d, p[2] + sz * c + wz * d];
      positions.set(pt, (i * sides + s) * 3);
      for (let q = 0; q < 3; q += 1) {
        min[q] = Math.min(min[q]!, pt[q]!);
        max[q] = Math.max(max[q]!, pt[q]!);
      }
    }
  }
  for (let i = 0; i < n; i += 1) {
    const i2 = (i + 1) % n;
    for (let s = 0; s < sides; s += 1) {
      const s2 = (s + 1) % sides;
      const a = i * sides + s;
      const b = i * sides + s2;
      const c = i2 * sides + s;
      const d = i2 * sides + s2;
      indices.push(a, c, b, b, c, d);
    }
  }
  const normals = geometry.computeNormals({ positions, indices });
  return geometry.define({ positions, normals, indices, bounds: { min, max } });
}

// Loop of points on a superellipsoid at a given latitude u, pushed out by `inflate`.
function latitudeLoop(p: SuperParams, u: number, inflate: number, N = 160): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i < N; i += 1) {
    const v = (i / N) * Math.PI * 2;
    const [x, y, z] = superSurface(p, u, v);
    pts.push([x * (1 + inflate), y, z * (1 + inflate)]);
  }
  return pts;
}

function circleLoop(r: number, N = 160): V3[] {
  return Array.from({ length: N }, (_, i): V3 => {
    const t = (i / N) * Math.PI * 2;
    return [Math.cos(t) * r, 0, Math.sin(t) * r];
  });
}

// ---------- parameters ----------
const BODY: SuperParams = { a: 2.15, b: 0.52, c: 0.98, e1: 0.55, e2: 0.78, taper: 0.22, uvScale: 6 };
const CABIN: SuperParams = { a: 1.05, b: 0.42, c: 0.74, e1: 0.62, e2: 0.9, taper: 0.28, uvScale: 3 };
const BODY_Y = 0.68;
const CABIN_X = -0.2;
const CABIN_Y = 1.2;

// ---------- materials ----------
type PaintName = "red" | "blue" | "black";
const PAINTS: Record<PaintName, { color: string; metallic: number; roughness: number }> = {
  red: { color: "#8a0612", metallic: 0.45, roughness: 0.2 },
  blue: { color: "#0b2a8f", metallic: 0.7, roughness: 0.22 },
  black: { color: "#050506", metallic: 0.15, roughness: 0.1 }
};
const paintFor = (name: PaintName, seed: number) =>
  material.carPaint({
    ...PAINTS[name],
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    flakes: { seed, size: 256, density: 0.35, normalStrength: 0.55 }
  });
const paint = paintFor("red", 11);
const roofPaint = paintFor("red", 5);
const glass = material.physical({ color: "#04060a", metallic: 0.2, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 });
const chrome = material.chrome({ color: "#f2f5fa", roughness: 0.04 });
const rubber = material.blackRubber({ color: "#0b0b0d", roughness: 0.75 });

// ---------- car ----------
const bodyGeo = superGeometry(BODY);
const cabinGeo = superGeometry(CABIN, 80, 40);
const roofGeo = superGeometry({ ...CABIN, b: 0.2, a: CABIN.a * 0.84, c: CABIN.c * 0.8, e1: 0.5 }, 72, 36);

const beltLoop = latitudeLoop(BODY, -0.12, 0.004);
const beltGeo = tubeLoop(beltLoop, 0.022);
const sillLoop = latitudeLoop(BODY, -0.72, 0.004);
const sillGeo = tubeLoop(sillLoop, 0.02);
const cabinLoop = latitudeLoop(CABIN, -0.22, 0.012).map((p): V3 => [p[0] + CABIN_X - 0, p[1] + CABIN_Y - BODY_Y, p[2]]);
const cabinTrimGeo = tubeLoop(cabinLoop, 0.018);

const wheelPositions: V3[] = [
  [1.3, 0.42, 0.9],
  [1.3, 0.42, -0.9],
  [-1.3, 0.42, 0.9],
  [-1.3, 0.42, -0.9]
];

const carChildren = [
  geometry.custom(bodyGeo, { name: "body", material: paint }).position(0, BODY_Y, 0).runtime({ id: "body", mutable: true }),
  geometry.custom(cabinGeo, { name: "cabin-glass", material: glass }).position(CABIN_X, CABIN_Y, 0),
  geometry.custom(roofGeo, { name: "roof", material: roofPaint }).position(CABIN_X, CABIN_Y + 0.2, 0).runtime({ id: "roof", mutable: true }),
  geometry.custom(beltGeo, { name: "belt-trim", material: chrome }).position(0, BODY_Y, 0),
  geometry.custom(sillGeo, { name: "sill-trim", material: chrome }).position(0, BODY_Y, 0),
  geometry.custom(cabinTrimGeo, { name: "cabin-trim", material: chrome }).position(0, BODY_Y, 0),
  // front and rear bumper blades
  primitives.capsule({ name: "bumper-front", size: [0.07, 0.9, 0.07], material: chrome }).rotation(Math.PI / 2, 0, 0).position(2.1, 0.5, 0),
  primitives.capsule({ name: "bumper-rear", size: [0.07, 0.9, 0.07], material: chrome }).rotation(Math.PI / 2, 0, 0).position(-2.1, 0.5, 0),
  // headlights
  primitives.sphere({ name: "lamp-l", size: [0.16, 0.12, 0.28], material: material.emissive({ color: "#fff3d6", emissive: "#fff3d6", emissiveIntensity: 2.5 }) }).position(2.06, 0.74, 0.58),
  primitives.sphere({ name: "lamp-r", size: [0.16, 0.12, 0.28], material: material.emissive({ color: "#fff3d6", emissive: "#fff3d6", emissiveIntensity: 2.5 }) }).position(2.06, 0.74, -0.58),
  ...wheelPositions.flatMap((w, i) => {
    const side = w[2] > 0 ? 1 : -1;
    return [
      primitives.cylinder({ name: `tyre-${i}`, size: [0.86, 0.34, 0.86], material: rubber }).rotation(Math.PI / 2, 0, 0).position(w[0], w[1], w[2]),
      primitives.cylinder({ name: `hub-${i}`, size: [0.5, 0.05, 0.5], material: chrome }).rotation(Math.PI / 2, 0, 0).position(w[0], w[1], w[2] + side * 0.175),
      primitives.cylinder({ name: `cap-${i}`, size: [0.14, 0.07, 0.14], material: rubber }).rotation(Math.PI / 2, 0, 0).position(w[0], w[1], w[2] + side * 0.2)
    ];
  })
];

// ---------- turntable ----------
const PLATFORM_R = 3.1;
const platformChildren = [
  primitives.cylinder({
    name: "platform",
    size: [PLATFORM_R * 2, 0.16, PLATFORM_R * 2],
    material: material.reflectiveFloor({ color: "#050608", roughness: 0.05, metallic: 0.9 }),
    castShadow: false
  }).position(0, -0.08, 0),
  geometry.custom(tubeLoop(circleLoop(PLATFORM_R - 0.12), 0.018), {
    name: "ring-light",
    material: material.emissive({ color: "#8fc8ff", emissive: "#8fc8ff", emissiveIntensity: 2.2 })
  }).position(0, 0.012, 0),
  geometry.custom(tubeLoop(circleLoop(PLATFORM_R), 0.03), { name: "ring-chrome", material: chrome }).position(0, -0.01, 0)
];

// ---------- studio strip lights (visible panels + real lighting) ----------
const stripMat = material.emissive({ color: "#ffffff", emissive: "#fff6ea", emissiveIntensity: 3 });
const coolStripMat = material.emissive({ color: "#bfd8ff", emissive: "#a9ccff", emissiveIntensity: 2.4 });

const app = createAuraApp("#app", {
  scene: scene({ background: "#05060a" })
    .add(environments.studio({ preset: "softbox", intensity: 1.2, background: false }))
    // overhead long strips
    .add(primitives.box({ name: "strip-top-a", size: [8, 0.06, 0.5], material: stripMat, castShadow: false }).position(0, 4.6, 0.9))
    .add(primitives.box({ name: "strip-top-b", size: [8, 0.06, 0.5], material: stripMat, castShadow: false }).position(0, 4.6, -1.6))
    // side strip, vertical, camera-left
    .add(primitives.box({ name: "strip-side", size: [0.14, 3.2, 0.4], material: stripMat, castShadow: false }).position(-7.5, 2.3, -0.5))
    // faint cool rim strip behind
    .add(primitives.box({ name: "strip-rim", size: [0.2, 3.5, 0.3], material: coolStripMat, castShadow: false }).position(5.2, 2.0, -5.0))
    .add(lights.rect({ name: "soft-top", position: [0, 4.5, 0.2], target: [0, 0.5, 0], width: 8, height: 1.2, intensity: 14, color: "#fff4e8" }))
    .add(lights.rect({ name: "soft-side", position: [-6.2, 2.4, 1.2], target: [0, 0.8, 0], width: 0.6, height: 4, intensity: 18, color: "#fff0e0" }))
    .add(lights.directional({ name: "rim", position: [5, 3, -6], target: [0, 0.8, 0], intensity: 1.4, color: "#7fb4ff" }))
    .add(group("turntable", [...platformChildren, group("car", carChildren).runtime({ id: "car", mutable: true })]).runtime({ id: "turntable", mutable: true }))
    .add(effects.bloom({ intensity: 0.45, threshold: 0.9, radius: 0.5 }))
    .camera(camera.perspective({ position: [4.9, 1.55, 6.5], target: [0, 0.7, 0], fov: 36 }))
});

const DEG_PER_SEC = 20;
let angleDeg = 0;
let paintColor: PaintName = "red";
const publish = (): void => {
  window.__TASK_STATE__ = { turntableAngleDeg: angleDeg, paintFinish: "clearcoat", paintColor };
};
publish();

// Paint selector: DOM buttons below the canvas.
const buttons = new Map<PaintName, HTMLButtonElement>();
const updateButtons = (): void => {
  for (const [key, btn] of buttons) {
    btn.setAttribute("aria-pressed", String(key === paintColor));
    btn.style.outline = key === paintColor ? "2px solid #fff" : "none";
  }
};
const setPaint = (name: PaintName): void => {
  paintColor = name;
  app.nodes.require("body").setMaterial(paintFor(name, 11));
  app.nodes.require("roof").setMaterial(paintFor(name, 5));
  updateButtons();
  publish();
};
const bar = document.createElement("div");
bar.id = "paint-controls";
bar.style.cssText = "display:flex;gap:8px;padding:8px;width:624px;";
const swatch: Record<PaintName, string> = { red: "#b3101f", blue: "#1b3fb0", black: "#111114" };
for (const [name, label] of [["red", "Red"], ["blue", "Blue"], ["black", "Black"]] as const) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.dataset.paint = name;
  btn.style.cssText = `padding:6px 16px;border:1px solid #666;border-radius:4px;color:#fff;background:${swatch[name]};font:inherit;cursor:pointer;`;
  btn.addEventListener("click", () => setPaint(name));
  buttons.set(name, btn);
  bar.appendChild(btn);
}
document.body.appendChild(bar);
updateButtons();

let marked = false;
app.onFrame((f) => {
  angleDeg += f.dt * DEG_PER_SEC;
  app.nodes.require("turntable").setRotation(0, (angleDeg * Math.PI) / 180, 0);
  publish();
  if (!marked) {
    marked = true;
    requestAnimationFrame(() => {
      window.__EVAL_READY__ = true;
    });
  }
});

void app.ready();
