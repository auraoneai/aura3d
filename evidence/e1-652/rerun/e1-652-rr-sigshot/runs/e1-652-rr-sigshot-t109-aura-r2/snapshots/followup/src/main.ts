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

const SPEED_DEG_PER_SEC = 20;

// ---------- procedural smooth bodies (deformed superellipsoids) ----------
type Vec3 = [number, number, number];

const spow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

interface BodyOptions {
  a: number; // half length (x)
  b: number; // half height (y)
  c: number; // half width (z)
  e1: number; // vertical squareness
  e2: number; // plan squareness
  taperX?: number; // narrowing towards the ends (plan)
  taperY?: number; // lowering towards the ends (profile)
  noseDrop?: number; // extra drop of the front (+x) end
}

function bodyPoint(o: BodyOptions, u: number, v: number): Vec3 {
  const cv = spow(Math.cos(v), o.e1);
  const x = o.a * cv * spow(Math.cos(u), o.e2);
  let y = o.b * spow(Math.sin(v), o.e1);
  let z = o.c * cv * spow(Math.sin(u), o.e2);
  const t = x / o.a;
  z *= 1 - (o.taperX ?? 0) * t * t;
  y *= 1 - (o.taperY ?? 0) * t * t;
  y += -(o.noseDrop ?? 0) * Math.max(0, t) * Math.max(0, t) * o.b;
  return [x, y, z];
}

// Thin round tube swept along a closed, roughly horizontal path.
function tubeGeometry(path: Vec3[], tube: number) {
  const n = path.length;
  const M = 10;
  const positions = new Float32Array(n * (M + 1) * 3);
  const normals = new Float32Array(n * (M + 1) * 3);
  const indices: number[] = [];
  let mn: Vec3 = [Infinity, Infinity, Infinity];
  let mx: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i += 1) {
    const p = path[i]!;
    const a = path[(i + n - 1) % n]!;
    const b = path[(i + 1) % n]!;
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    // N = T x up
    let nx = ty * 0 - tz * 1, ny = tz * 0 - tx * 0, nz = tx * 1 - ty * 0;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    // B = N x T
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    for (let m = 0; m <= M; m += 1) {
      const ang = (m / M) * Math.PI * 2;
      const c = Math.cos(ang), s = Math.sin(ang);
      const dx = nx * c + bx * s, dy = ny * c + by * s, dz = nz * c + bz * s;
      const id = (i * (M + 1) + m) * 3;
      const px = p[0] + dx * tube, py = p[1] + dy * tube, pz = p[2] + dz * tube;
      positions.set([px, py, pz], id);
      normals.set([dx, dy, dz], id);
      mn = [Math.min(mn[0], px), Math.min(mn[1], py), Math.min(mn[2], pz)];
      mx = [Math.max(mx[0], px), Math.max(mx[1], py), Math.max(mx[2], pz)];
      if (m < M) {
        const k = i * (M + 1) + m;
        const k2 = ((i + 1) % n) * (M + 1) + m;
        indices.push(k, k2, k + 1, k + 1, k2, k2 + 1);
      }
    }
  }
  return geometry.define({ positions, normals, indices, bounds: { min: mn, max: mx } });
}

function circlePath(r: number, n = 160): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [Math.cos(a) * r, 0, Math.sin(a) * r] as Vec3;
  });
}

function bodyGeometry(o: BodyOptions) {
  const R = 72; // around
  const S = 40; // pole to pole
  const count = (R + 1) * (S + 1);
  const positions = new Float32Array(count * 3);
  const indices: number[] = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let j = 0; j <= S; j += 1) {
    const v = -Math.PI / 2 + (j / S) * Math.PI;
    for (let i = 0; i <= R; i += 1) {
      const u = -Math.PI + (i / R) * Math.PI * 2;
      const [x, y, z] = bodyPoint(o, u, v);
      positions.set([x, y, z], (j * (R + 1) + i) * 3);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      if (i < R && j < S) {
        const k = j * (R + 1) + i;
        indices.push(k, k + R + 1, k + 1, k + 1, k + R + 1, k + R + 2);
      }
    }
  }
  const normals = geometry.computeNormals({ positions, indices }) as Float32Array;
  // Weld the seam column and both pole rows so shading is continuous.
  const avg = (ids: number[]): void => {
    let nx = 0, ny = 0, nz = 0;
    for (const id of ids) { nx += normals[id * 3]!; ny += normals[id * 3 + 1]!; nz += normals[id * 3 + 2]!; }
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const id of ids) { normals[id * 3] = nx / l; normals[id * 3 + 1] = ny / l; normals[id * 3 + 2] = nz / l; }
  };
  for (let j = 1; j < S; j += 1) avg([j * (R + 1), j * (R + 1) + R]);
  avg(Array.from({ length: R + 1 }, (_, i) => i));
  avg(Array.from({ length: R + 1 }, (_, i) => S * (R + 1) + i));
  return geometry.define({
    positions,
    normals,
    indices,
    bounds: { min: [minX, minY, minZ] as Vec3, max: [maxX, maxY, maxZ] as Vec3 }
  });
}

// ---------- materials ----------
type PaintColor = "red" | "blue" | "black";
const paintBase = {
  metallic: 0.3,
  roughness: 0.15,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  envMapIntensity: 1.3,
  flakes: true
} as const;
const paints: Record<PaintColor, ReturnType<typeof material.carPaint>> = {
  red: material.carPaint({ ...paintBase, color: "#5c000d" }),
  blue: material.carPaint({ ...paintBase, color: "#06185e", metallic: 0.5 }),
  black: material.carPaint({ ...paintBase, color: "#050506", metallic: 0.15 })
};
const paint = paints.red;
const glass = material.physical({
  color: "#010204",
  metallic: 0.0,
  roughness: 0.05,
  clearcoat: 0.6,
  clearcoatRoughness: 0.02,
  envMapIntensity: 0.3
});
const chrome = material.chrome({ color: "#f2f4f8", roughness: 0.05, doubleSided: true });
const rubber = material.blackRubber({ color: "#0c0c0e", roughness: 0.85 });

// ---------- car ----------
const BASE_Y = 0.11; // top of the platform
const BODY_Y = BASE_Y + 0.46;
const bodyOpts: BodyOptions = { a: 1.2, b: 0.34, c: 0.56, e1: 0.75, e2: 0.85, taperX: 0.38, taperY: 0.28, noseDrop: 0.35 };
const bodyGeo = bodyGeometry(bodyOpts);
const cabinGeo = bodyGeometry({ a: 0.58, b: 0.27, c: 0.41, e1: 0.8, e2: 0.9, taperX: 0.2 });
const roofGeo = bodyGeometry({ a: 0.42, b: 0.12, c: 0.3, e1: 0.8, e2: 0.9, taperX: 0.2 });

// belt trim hugging the flanks just under the body's widest line
const trimPath: Vec3[] = Array.from({ length: 200 }, (_, i) => {
  const [x, y, z] = bodyPoint(bodyOpts, (i / 200) * Math.PI * 2, Math.asin(-0.2));
  return [x * 1.012, y, z * 1.012] as Vec3;
});
const trimGeo = tubeGeometry(trimPath, 0.014);

const wheelPositions: Array<[number, number]> = [
  [0.78, 0.55],
  [0.78, -0.55],
  [-0.74, 0.55],
  [-0.74, -0.55]
];
const WHEEL_R = 0.27;

function makeCar(tag: string) {
const carParts = [
  geometry.custom(bodyGeo, { name: `body${tag}`, material: paint }).position(0, BODY_Y, 0).runtime({ id: `body${tag}`, mutable: true }),
  geometry.custom(cabinGeo, { name: `cabin-glass${tag}`, material: glass }).position(-0.12, BASE_Y + 0.7, 0),
  geometry.custom(roofGeo, { name: `roof${tag}`, material: paint }).position(-0.12, BASE_Y + 0.85, 0).runtime({ id: `roof${tag}`, mutable: true }),
  geometry.custom(trimGeo, { name: `trim${tag}`, material: chrome }).position(0, BODY_Y, 0)
];

for (const [i, [x, z]] of wheelPositions.entries()) {
  carParts.push(
    primitives
      .cylinder({ name: `tyre${i}${tag}`, size: [WHEEL_R * 2, 0.2, WHEEL_R * 2], material: rubber, params: { radialSegments: 48 } })
      .position(x, BASE_Y + WHEEL_R, z)
      .rotation(Math.PI / 2, 0, 0)
  );
  carParts.push(
    primitives
      .cylinder({ name: `hub${i}${tag}`, size: [WHEEL_R * 1.15, 0.215, WHEEL_R * 1.15], material: chrome, params: { radialSegments: 48 } })
      .position(x, BASE_Y + WHEEL_R, z)
      .rotation(Math.PI / 2, 0, 0)
  );
}
return carParts;
}

const car = group("car", makeCar(""));
// Faint mirror image under the glossy platform top: the car flipped about the platform plane.
const MIRROR_SQUASH = 0.35;
const carMirror = group("car-mirror", makeCar("-m"), { position: [0, BASE_Y * (1 + MIRROR_SQUASH), 0], scale: [1, -MIRROR_SQUASH, 1] });

// ---------- turntable ----------
const PLATFORM_R = 1.75;
const DRUM_H = 0.45;

const platform = [
  primitives
    .cylinder({
      name: "platform",
      size: [PLATFORM_R * 2, DRUM_H, PLATFORM_R * 2],
      material: material.pbr({ color: "#050507", roughness: 0.5, metallic: 0.2 }),
      params: { radialSegments: 96 },
      castShadow: false
    })
    .position(0, BASE_Y - 0.03 - DRUM_H / 2, 0),
  primitives
    .cylinder({
      name: "platform-top",
      size: [PLATFORM_R * 2, 0.03, PLATFORM_R * 2],
      material: material.pbr({ color: "#0a0b10", roughness: 0.08, metallic: 0, opacity: 0.5, blend: "alpha", depthWrite: false, envMapIntensity: 0.6 }),
      params: { radialSegments: 96 },
      castShadow: false
    })
    .position(0, BASE_Y - 0.015, 0),
  geometry.custom(tubeGeometry(circlePath(PLATFORM_R + 0.01), 0.035), { name: "platform-rim", material: chrome }).position(0, BASE_Y - 0.02, 0),
  geometry
    .custom(tubeGeometry(circlePath(PLATFORM_R - 0.25), 0.012), {
      name: "ring-light",
      material: material.emissive({ color: "#a8d4ff", emissive: "#a8d4ff", emissiveIntensity: 3 })
    })
    .position(0, BASE_Y + 0.008, 0)
];

const turntable = group("turntable", [...platform, carMirror, car]).runtime({ id: "turntable", mutable: true });

const app = createAuraApp("#app", {
  scene: scene({ background: "#030408" })
    .add(environments.studio({ preset: "softbox", intensity: 1.4, background: false }))
    // long strip soft-boxes above and to the sides
    .add(lights.rect({ name: "strip-top", position: [0, 4.2, 0.4], target: [0, 0.4, 0], width: 0.7, height: 5, intensity: 14, color: "#ffffff" }))
    .add(lights.rect({ name: "strip-left", position: [-4.2, 2.6, 1], target: [0, 0.4, 0], width: 0.6, height: 4.5, intensity: 10, color: "#fff2e2" }))
    .add(lights.rect({ name: "strip-right", position: [4.2, 2.6, -0.5], target: [0, 0.4, 0], width: 0.6, height: 4.5, intensity: 10, color: "#ffffff" }))
    .add(lights.directional({ name: "rim", position: [-1, 2.5, -5], target: [0, 0.5, 0], intensity: 1.6, color: "#8fb8ff" }))
    .add(turntable)
    .add(effects.bloom({ intensity: 0.35, threshold: 0.85, radius: 0.5 }))
    .camera(camera.perspective({ position: [3.6, 1.15, 4.9], target: [0, 0.3, 0], fov: 34 }))
});

let currentPaint: PaintColor = "red";
window.__TASK_STATE__ = { turntableAngleDeg: 0, paintFinish: "clearcoat", paintColor: currentPaint };

function setPaint(color: PaintColor): void {
  currentPaint = color;
  for (const id of ["body", "roof", "body-m", "roof-m"]) {
    app.nodes.get(id)?.setMaterial(paints[color]);
  }
  for (const [name, btn] of buttons) {
    btn.setAttribute("aria-pressed", String(name === color));
    btn.style.outline = name === color ? "2px solid #fff" : "none";
  }
  if (window.__TASK_STATE__) window.__TASK_STATE__.paintColor = color;
}

// DOM buttons below the canvas
const bar = document.createElement("div");
bar.style.cssText = "display:flex;gap:8px;padding:8px;";
const buttons = new Map<PaintColor, HTMLButtonElement>();
const swatches: Record<PaintColor, string> = { red: "#b0001c", blue: "#0a2a9c", black: "#16161a" };
for (const [color, label] of [["red", "Red"], ["blue", "Blue"], ["black", "Black"]] as const) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.dataset.paint = color;
  btn.style.cssText = `padding:6px 16px;border:1px solid #888;border-radius:4px;color:#fff;background:${swatches[color]};font:inherit;cursor:pointer;`;
  btn.addEventListener("click", () => setPaint(color));
  buttons.set(color, btn);
  bar.appendChild(btn);
}
document.body.appendChild(bar);
setPaint("red");

let first = true;
app.onFrame((f) => {
  const deg = f.time * SPEED_DEG_PER_SEC;
  app.nodes.require("turntable").setRotation(0, (deg * Math.PI) / 180, 0);
  window.__TASK_STATE__ = { turntableAngleDeg: deg, paintFinish: "clearcoat", paintColor: currentPaint };
  if (first) {
    first = false;
    requestAnimationFrame(() => {
      window.__EVAL_READY__ = true;
    });
  }
});
void app.ready();
