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

// ---------- procedural geometry helpers ----------
const spow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

/** Flip triangles so their normals point away from the per-vertex reference points. */
function orient(positions: Float32Array, indices: number[], refs: Float32Array): number[] {
  const out: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
    const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!, az = positions[a * 3 + 2]!;
    const ux = positions[b * 3]! - ax, uy = positions[b * 3 + 1]! - ay, uz = positions[b * 3 + 2]! - az;
    const vx = positions[c * 3]! - ax, vy = positions[c * 3 + 1]! - ay, vz = positions[c * 3 + 2]! - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const d = nx * (ax - refs[a * 3]!) + ny * (ay - refs[a * 3 + 1]!) + nz * (az - refs[a * 3 + 2]!);
    if (d >= 0) out.push(a, b, c);
    else out.push(a, c, b);
  }
  return out;
}

function finish(positions: Float32Array, rawIndices: number[], refs: Float32Array) {
  const indices = orient(positions, rawIndices, refs);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, positions[i + k]!);
      max[k] = Math.max(max[k]!, positions[i + k]!);
    }
  }
  return geometry.define({ positions, normals: geometry.computeNormals({ positions, indices }), indices, bounds: { min, max } });
}

interface BodyOpts { a: number; bt: number; bb: number; c: number; e1: number; e2: number; }
const N_AROUND = 96;
const N_ALONG = 56;

/** Streamlined super-ellipsoid along X with single pole vertices (no seams). */
function bodyPoint(o: BodyOpts, theta: number, phi: number): [number, number, number] {
  const x = o.a * spow(Math.cos(theta), o.e1);
  const r = Math.pow(Math.sin(theta), o.e1);
  const sp = Math.sin(phi);
  const y = r * spow(sp, o.e2) * (sp > 0 ? o.bt : o.bb);
  const z = o.c * r * spow(Math.cos(phi), o.e2);
  return [x, y, z];
}

function superBody(o: BodyOpts) {
  const ringCount = N_ALONG - 1;
  const vCount = ringCount * N_AROUND + 2;
  const positions = new Float32Array(vCount * 3);
  const indices: number[] = [];
  positions.set([o.a, 0, 0], 0);
  positions.set([-o.a, 0, 0], 3);
  for (let j = 1; j < N_ALONG; j += 1) {
    const theta = (Math.PI * j) / N_ALONG;
    for (let i = 0; i < N_AROUND; i += 1) {
      positions.set(bodyPoint(o, theta, (2 * Math.PI * i) / N_AROUND), (2 + (j - 1) * N_AROUND + i) * 3);
    }
  }
  const idx = (j: number, i: number) => 2 + (j - 1) * N_AROUND + (i % N_AROUND);
  for (let i = 0; i < N_AROUND; i += 1) {
    indices.push(0, idx(1, i), idx(1, i + 1));
    indices.push(1, idx(N_ALONG - 1, i + 1), idx(N_ALONG - 1, i));
  }
  for (let j = 1; j < N_ALONG - 1; j += 1) {
    for (let i = 0; i < N_AROUND; i += 1) {
      indices.push(idx(j, i), idx(j + 1, i), idx(j, i + 1));
      indices.push(idx(j, i + 1), idx(j + 1, i), idx(j + 1, i + 1));
    }
  }
  return finish(positions, indices, new Float32Array(vCount * 3));
}

/** Thin chrome tube following the body's belt line (y = 0 outline). */
function beltTrim(o: BodyOpts, tubeR: number, grow: number) {
  const pts: Array<[number, number, number]> = [];
  const M = 120;
  for (let k = 1; k < M; k += 1) {
    const th = (Math.PI * k) / M;
    const [x, , z] = bodyPoint(o, th, 0);
    pts.push([x, 0, z * grow]);
  }
  for (let k = M - 1; k >= 1; k -= 1) {
    const th = (Math.PI * k) / M;
    const [x, , z] = bodyPoint(o, th, 0);
    pts.push([x, 0, -z * grow]);
  }
  const P = pts.length, S = 10;
  const positions = new Float32Array(P * S * 3);
  const refs = new Float32Array(P * S * 3);
  const indices: number[] = [];
  for (let p = 0; p < P; p += 1) {
    const prev = pts[(p + P - 1) % P]!, next = pts[(p + 1) % P]!, cur = pts[p]!;
    let tx = next[0] - prev[0], tz = next[2] - prev[2];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    let nx = tz, nz = -tx;
    if (nx * cur[0] + nz * cur[2] < 0) { nx = -nx; nz = -nz; }
    for (let s = 0; s < S; s += 1) {
      const al = (2 * Math.PI * s) / S;
      const o3 = (p * S + s) * 3;
      positions.set([cur[0] + tubeR * Math.cos(al) * nx, cur[1] + tubeR * Math.sin(al), cur[2] + tubeR * Math.cos(al) * nz], o3);
      refs.set(cur, o3);
    }
  }
  for (let p = 0; p < P; p += 1) {
    const q = (p + 1) % P;
    for (let s = 0; s < S; s += 1) {
      const s2 = (s + 1) % S;
      indices.push(p * S + s, q * S + s, p * S + s2);
      indices.push(p * S + s2, q * S + s, q * S + s2);
    }
  }
  return finish(positions, indices, refs);
}

// ---------- shapes ----------
const bodyOpts: BodyOpts = { a: 2.05, bt: 0.5, bb: 0.4, c: 0.88, e1: 0.9, e2: 0.78 };
const glassOpts: BodyOpts = { a: 1.0, bt: 0.52, bb: 0.3, c: 0.7, e1: 0.95, e2: 0.85 };
const roofOpts: BodyOpts = { a: 0.68, bt: 0.46, bb: 0.25, c: 0.6, e1: 0.95, e2: 0.85 };

const bodyGeo = superBody(bodyOpts);
const glassGeo = superBody(glassOpts);
const roofGeo = superBody(roofOpts);
const trimGeo = beltTrim(bodyOpts, 0.03, 1.0);

const BODY_Y = 0.62;
type PaintColor = "red" | "blue" | "black";
// Only the base colour (and its metallic level) differs; flakes and clear coat are identical.
const PAINTS: Record<PaintColor, { color: string; metallic: number }> = {
  red: { color: "#55000d", metallic: 0.3 },
  blue: { color: "#07195e", metallic: 0.55 },
  black: { color: "#030304", metallic: 0.3 }
};
const makePaint = (c: PaintColor) => material.carPaint({
  color: PAINTS[c].color,
  flakes: true,
  metallic: PAINTS[c].metallic,
  roughness: 0.22,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  envMapIntensity: 1.7
});
const paint = makePaint("red");
const chrome = material.chrome({ color: "#f2f4f8", roughness: 0.04 });
const glass = material.physical({ color: "#05070a", metallic: 0.2, roughness: 0.12, clearcoat: 0.6, clearcoatRoughness: 0.05, envMapIntensity: 0.6 });
const rubber = material.blackRubber({ color: "#0b0b0d", roughness: 0.85 });

const WHEEL_R = 0.36;
const wheel = (name: string, x: number, z: number) => [
  primitives.cylinder({ name: `${name}-tyre`, size: [WHEEL_R * 2, 0.34, WHEEL_R * 2], material: rubber })
    .position(x, WHEEL_R, z).rotation(Math.PI / 2, 0, 0),
  primitives.cylinder({ name: `${name}-hub`, size: [WHEEL_R * 1.15, 0.36, WHEEL_R * 1.15], material: chrome })
    .position(x, WHEEL_R, z).rotation(Math.PI / 2, 0, 0)
];

const car = group("car", [
  geometry.custom(bodyGeo, { name: "body", material: paint }).position(0, BODY_Y, 0).runtime({ id: "body", mutable: true }),
  geometry.custom(glassGeo, { name: "cabin-glass", material: glass }).position(-0.2, BODY_Y + 0.3, 0),
  geometry.custom(roofGeo, { name: "roof", material: paint }).position(-0.2, BODY_Y + 0.4, 0).runtime({ id: "roof", mutable: true }),
  geometry.custom(trimGeo, { name: "belt-trim", material: chrome }).position(0, BODY_Y, 0),
  ...wheel("fl", 1.25, 0.88), ...wheel("fr", 1.25, -0.88),
  ...wheel("rl", -1.25, 0.88), ...wheel("rr", -1.25, -0.88),
  primitives.sphere({ name: "headlight-l", size: [0.16, 0.2, 0.28], material: chrome }).position(1.88, BODY_Y + 0.12, 0.45),
  primitives.sphere({ name: "headlight-r", size: [0.16, 0.2, 0.28], material: chrome }).position(1.88, BODY_Y + 0.12, -0.45),
  primitives.sphere({ name: "taillight-l", size: [0.1, 0.12, 0.3], material: material.emissive({ color: "#ff2030", emissive: "#ff1020", emissiveIntensity: 2.5 }) }).position(-1.92, BODY_Y + 0.12, 0.45),
  primitives.sphere({ name: "taillight-r", size: [0.1, 0.12, 0.3], material: material.emissive({ color: "#ff2030", emissive: "#ff1020", emissiveIntensity: 2.5 }) }).position(-1.92, BODY_Y + 0.12, -0.45)
], { position: [0, 0.22, 0] });

// ---------- turntable ----------
const PLAT_D = 7;
const platformChildren = [
  primitives.cylinder({ name: "platform-base", size: [PLAT_D + 0.3, 0.18, PLAT_D + 0.3], material: material.pbr({ color: "#15171c", metallic: 0.8, roughness: 0.35 }), castShadow: false }).position(0, 0.09, 0),
  primitives.cylinder({ name: "platform-top", size: [PLAT_D, 0.06, PLAT_D], material: material.reflectiveFloor({ color: "#0b0c10", roughness: 0.08, metallic: 0.6 }), castShadow: false }).position(0, 0.21, 0),
  primitives.torus({ name: "ring-light", size: PLAT_D * 0.96, params: { tube: 0.012 }, material: material.emissive({ color: "#bcd6ff", emissive: "#9cc4ff", emissiveIntensity: 3 }), castShadow: false })
    .position(0, 0.255, 0).rotation(Math.PI / 2, 0, 0)
];
// Chrome marker studs on the rim so the rotation reads.
for (let i = 0; i < 12; i += 1) {
  const a = (i / 12) * Math.PI * 2;
  platformChildren.push(
    primitives.box({ name: `stud-${i}`, size: [0.12, 0.05, 0.3], material: chrome, castShadow: false })
      .position(Math.cos(a) * (PLAT_D / 2 - 0.2), 0.26, Math.sin(a) * (PLAT_D / 2 - 0.2)).rotation(0, -a + Math.PI / 2, 0)
  );
}
const turntable = group("turntable", [...platformChildren, car]).runtime({ id: "turntable", mutable: true });

const app = createAuraApp("#app", {
  scene: scene({ background: "#030406" })
    .add(environments.studio({ preset: "softbox", intensity: 1.4, background: false }))
    .add(lights.ambient({ intensity: 0.05, color: "#8899bb" }))
    // long strip soft boxes: overhead, left, right
    .add(lights.softbox({ name: "strip-top", position: [0, 5.2, 0.5], target: [0, 0.8, 0], width: 7, height: 0.7, intensity: 14, color: "#ffffff" }))
    .add(lights.softbox({ name: "strip-left", position: [-5.5, 3, 2], target: [0, 0.8, 0], width: 6, height: 0.6, intensity: 12, color: "#fff4e8" }))
    .add(lights.softbox({ name: "strip-right", position: [5.5, 2.6, -1.5], target: [0, 0.8, 0], width: 6, height: 0.6, intensity: 12, color: "#f2f6ff" }))
    // faint cool rim
    .add(lights.directional({ name: "rim", position: [-1, 3, -6], target: [0, 0.8, 0], intensity: 1.2, color: "#7fa8ff" }))
    .add(lights.key({ name: "key", target: [0, 0.6, 0], position: [3, 6, 4], intensity: 1.2, color: "#fff2e4", shadow: true }))
    .add(primitives.plane({ name: "showroom-floor", size: [60, 1, 60], material: material.pbr({ color: "#010102", roughness: 1, specularIntensity: 0, envMapIntensity: 0 }), castShadow: false }))
    .add(turntable)
    .add(effects.bloom({ intensity: 0.35, threshold: 0.85, radius: 0.5 }))
    .camera(camera.perspective({ position: [4.9, 1.5, 6.4], target: [0, 0.8, 0], fov: 36 }))
});

const SPEED_DEG = 20;
let angleDeg = 0;
let paintColor: PaintColor = "red";
const publishState = () => {
  window.__TASK_STATE__ = { turntableAngleDeg: angleDeg, paintFinish: "clearcoat", paintColor };
};
publishState();

const setPaint = (c: PaintColor) => {
  paintColor = c;
  const m = makePaint(c);
  app.nodes.require("body").setMaterial(m);
  app.nodes.require("roof").setMaterial(m);
  for (const [key, btn] of buttons) btn.setAttribute("aria-pressed", String(key === c));
  publishState();
};

const bar = document.createElement("div");
bar.style.cssText = "display:flex;gap:8px;padding:8px;";
const buttons = new Map<PaintColor, HTMLButtonElement>();
const LABELS: Array<[PaintColor, string]> = [["red", "Red"], ["blue", "Blue"], ["black", "Black"]];
for (const [key, label] of LABELS) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = `paint-${key}`;
  btn.textContent = label;
  btn.setAttribute("aria-pressed", String(key === paintColor));
  btn.style.cssText = "padding:4px 14px;font:inherit;cursor:pointer;";
  btn.addEventListener("click", () => setPaint(key));
  buttons.set(key, btn);
  bar.appendChild(btn);
}
document.getElementById("app")!.insertAdjacentElement("afterend", bar);

let first = true;
app.onFrame((f) => {
  angleDeg += f.dt * SPEED_DEG;
  app.nodes.require("turntable").setRotation(0, (angleDeg * Math.PI) / 180, 0);
  publishState();
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
