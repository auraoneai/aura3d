import {
  camera,
  createAuraApp,
  environments,
  geometry,
  groups,
  lights,
  material,
  primitives,
  scene,
  texture,
  type AuraCustomGeometrySpec
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { turntableAngleDeg: number; paintFinish: string; paintColor: "red" | "blue" | "black" };
    __EVAL_READY__?: boolean;
  }
}

type V3 = [number, number, number];

/* ---------- procedural geometry ---------- */

const BODY_L = 2.15; // half length
const BODY_W = 0.92; // half width
const BODY_CY = 0.6; // vertical centre of the body
const BODY_HT = 0.58; // height above centre
const BODY_HB = 0.44; // depth below centre
const SQ = 2 / 2.4; // superellipse exponent (boxy but smooth)

const spow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

/** Smooth streamlined bean body. Front is +x. `flip` mirrors it below y = 0 for the floor reflection. */
function bodyGeometry(flip: boolean): AuraCustomGeometrySpec {
  const S = 96; // along the length
  const R = 72; // around the section
  const positions = new Float32Array((S + 1) * (R + 1) * 3);
  const uvs = new Float32Array((S + 1) * (R + 1) * 2);
  const indices: number[] = [];
  const ys = flip ? -1 : 1;
  for (let j = 0; j <= S; j += 1) {
    const phi = (j / S) * Math.PI;
    const t = Math.cos(phi);
    const s = Math.pow(Math.max(Math.sin(phi), 0), 0.55);
    const hood = 1 - 0.22 * t - 0.12 * t * t; // roof line sinks toward the nose
    for (let i = 0; i <= R; i += 1) {
      const th = -Math.PI / 2 + (i / R) * Math.PI * 2; // seam on the underside
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const x = BODY_L * t;
      const z = BODY_W * s * spow(c, SQ);
      const yy = spow(sn, SQ) * (sn > 0 ? BODY_HT * hood : BODY_HB) * s;
      const y = BODY_CY + yy;
      const v = j * (R + 1) + i;
      positions.set([x, ys * y, z], v * 3);
      uvs.set([(i / R) * 4, (j / S) * 6], v * 2);
      if (i < R && j < S) {
        const a = v;
        const b = v + 1;
        const cc = v + R + 1;
        const d = v + R + 2;
        if (flip) indices.push(a, cc, b, b, cc, d);
        else indices.push(a, b, cc, b, d, cc);
      }
    }
  }
  const normals = geometry.computeNormals({ positions, indices });
  // Weld the seam column so shading is continuous.
  for (let j = 0; j <= S; j += 1) {
    const a = (j * (R + 1)) * 3;
    const b = (j * (R + 1) + R) * 3;
    for (let k = 0; k < 3; k += 1) {
      const m = ((normals[a + k] ?? 0) + (normals[b + k] ?? 0)) * 0.5;
      normals[a + k] = m;
      normals[b + k] = m;
    }
  }
  const spec = geometry.define({
    positions,
    normals,
    uvs,
    indices,
    bounds: { min: [-BODY_L, flip ? -1.3 : 0, -BODY_W], max: [BODY_L, flip ? 0 : 1.3, BODY_W] }
  });
  return spec;
}

/** Round tube swept along a closed loop that lies in a horizontal plane. */
function loopTube(points: V3[], radius: number, segments = 10): AuraCustomGeometrySpec {
  const n = points.length;
  const positions = new Float32Array((n + 1) * (segments + 1) * 3);
  const indices: number[] = [];
  for (let i = 0; i <= n; i += 1) {
    const p = points[i % n] as V3;
    const q = points[(i + 1) % n] as V3;
    const o = points[(i + n - 1) % n] as V3;
    let tx = q[0] - o[0];
    let ty = q[1] - o[1];
    let tz = q[2] - o[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    // U = up (0,1,0); S = T x U
    const sx = ty * 0 - tz * 1;
    const sy = tz * 0 - tx * 0;
    const sz = tx * 1 - ty * 0;
    for (let k = 0; k <= segments; k += 1) {
      const a = (k / segments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const v = i * (segments + 1) + k;
      positions.set([p[0] + radius * sa * sx, p[1] + radius * (ca + sa * sy), p[2] + radius * sa * sz], v * 3);
      if (i < n && k < segments) {
        const aa = v;
        const b = v + 1;
        const c = v + segments + 1;
        const d = v + segments + 2;
        indices.push(aa, b, c, b, d, c);
      }
    }
  }
  const normals = geometry.computeNormals({ positions, indices });
  return geometry.define({ positions, normals, indices });
}

/** Chrome belt line that follows the widest edge of the body. */
function beltPath(): V3[] {
  const pts: V3[] = [];
  const N = 90;
  const lift = 0.012;
  for (let j = 1; j < N; j += 1) {
    const phi = (j / N) * Math.PI;
    pts.push([BODY_L * Math.cos(phi), BODY_CY + 0.02, (BODY_W * Math.pow(Math.sin(phi), 0.55)) + lift]);
  }
  for (let j = N - 1; j >= 1; j -= 1) {
    const phi = (j / N) * Math.PI;
    pts.push([BODY_L * Math.cos(phi), BODY_CY + 0.02, -(BODY_W * Math.pow(Math.sin(phi), 0.55)) - lift]);
  }
  return pts;
}

function circlePath(radius: number, y: number, n = 160): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    pts.push([Math.cos(a) * radius, y, Math.sin(a) * radius]);
  }
  return pts;
}

/* ---------- studio environment painted in code (soft-box strips) ---------- */

function paintStudioEnv() {
  const W = 1024;
  const H = 512;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d") as CanvasRenderingContext2D;
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#101218");
  bg.addColorStop(0.5, "#07080c");
  bg.addColorStop(1, "#020203");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  g.filter = "blur(5px)";
  const strip = (u0: number, v0: number, u1: number, v1: number, color: string) => {
    g.fillStyle = color;
    g.fillRect(u0 * W, v0 * H, (u1 - u0) * W, (v1 - v0) * H);
  };
  // Long overhead strips (run along the car), wrapping all around so they show at any turntable angle.
  for (let k = 0; k < 4; k += 1) {
    const u = k * 0.25;
    strip(u + 0.02, 0.12, u + 0.2, 0.16, "#ffffff");
    strip(u + 0.04, 0.22, u + 0.18, 0.245, "#dfe8ff");
  }
  // Tall side strips at the horizon.
  for (const u of [0.05, 0.3, 0.55, 0.8]) strip(u, 0.3, u + 0.022, 0.62, "#ffffff");
  // Faint cool rim strips behind.
  for (const u of [0.15, 0.65]) strip(u, 0.34, u + 0.012, 0.6, "#6f9bff");
  g.filter = "none";
  return texture.canvas({ canvas: cv });
}
const studioEnv = paintStudioEnv();

/* ---------- materials ---------- */

const paint = material.carPaint({
  name: "candy-red-paint",
  color: "#98001a",
  metallic: 0.5,
  roughness: 0.28,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  envMapIntensity: 8,
  envMap: { texture: studioEnv },
  flakes: { seed: 11, size: 512, density: 0.5, normalStrength: 0.22 }
});
const glass = material.physical({
  name: "cabin-glass",
  color: "#010203",
  metallic: 0,
  roughness: 0.12,
  clearcoat: 0.6,
  clearcoatRoughness: 0.05,
  envMapIntensity: 3.5,
  envMap: { texture: studioEnv }
});
const chrome = material.pbr({ name: "chrome", color: "#d8dce2", metallic: 1, roughness: 0.06, envMapIntensity: 3.5, envMap: { texture: studioEnv } });
const hubMat = material.pbr({ name: "hub", color: "#d5d9df", metallic: 1, roughness: 0.28, envMapIntensity: 1.4 });
const rimMat = material.pbr({ name: "rim", color: "#555a62", metallic: 1, roughness: 0.25, envMapIntensity: 0.8, envMap: { texture: studioEnv } });
const rubber = material.pbr({ name: "rubber", color: "#050506", metallic: 0, roughness: 0.9, envMapIntensity: 0.25 });
const floorGlass = material.physical({
  name: "turntable-top",
  color: "#06080c",
  metallic: 0,
  roughness: 0.12,
  opacity: 0.94,
  clearcoat: 1,
  clearcoatRoughness: 0.05,
  envMapIntensity: 1.0,
  side: "double"
});
const drumMat = material.pbr({ name: "turntable-drum", color: "#050608", metallic: 0.6, roughness: 0.35, envMapIntensity: 0.6, envMap: { texture: studioEnv }, side: "double" });
const ringLight = material.pbr({
  name: "ring-light",
  color: "#bcd8ff",
  emissive: "#6fa8ff",
  emissiveIntensity: 0.9,
  roughness: 0.4
});

/* ---------- car parts (optionally mirrored below the platform) ---------- */

const bodyGeo = bodyGeometry(false);
const bodyGeoMirror = bodyGeometry(true);
const beltGeo = loopTube(beltPath(), 0.024);
const rimGeo = loopTube(circlePath(3.3, 0.0), 0.045, 12);
const ringGeo = loopTube(circlePath(2.95, 0.012), 0.014, 8);

function carParts(mirror: boolean) {
  const sy = mirror ? -1 : 1;
  const tag = mirror ? "-m" : "";
  const parts = [
    geometry.custom(mirror ? bodyGeoMirror : bodyGeo, { name: `body${tag}`, material: paint }).runtime({ id: `body${tag}`, mutable: true }),
    geometry.custom(beltGeo, { name: `belt${tag}`, material: chrome }).position(0, mirror ? -2 * (BODY_CY + 0.02) : 0, 0),
    primitives.sphere({ name: `cabin${tag}`, size: [2.1, 1.1, 1.5], material: glass }).position(-0.25, sy * 1.05, 0)
  ];
  const wheelX = [1.28, -1.3];
  for (const x of wheelX) {
    for (const z of [0.9, -0.9]) {
      const id = `${x > 0 ? "f" : "r"}${z > 0 ? "l" : "r"}${tag}`;
      parts.push(
        primitives.cylinder({ name: `tyre-${id}`, size: [0.72, 0.3, 0.72], material: rubber }).position(x, sy * 0.36, z).rotate(Math.PI / 2, 0, 0)
      );
      parts.push(
        primitives.cylinder({ name: `hub-${id}`, size: [0.42, 0.4, 0.42], material: hubMat }).position(x, sy * 0.36, z).rotate(Math.PI / 2, 0, 0)
      );
    }
  }
  return parts;
}

const turntableChildren = [
  ...carParts(false),
  // faint mirrored copy under the glossy platform top, squashed so it stays inside the drum
  groups.create("mirror-car", carParts(true)).scale([1, 0.6, 1])
];

const turntable = groups.create("turntable", turntableChildren).runtime({ id: "turntable", mutable: true });

/* ---------- scene ---------- */

const app = createAuraApp("#app", {
  scene: scene({ background: "#030409" })
    .add(environments.studio({ preset: "softbox", intensity: 1.7, background: false }))
    .add(lights.directional({ name: "key", position: [-3, 7, 4], target: [0, 0.6, 0], intensity: 2.2, color: "#fff4e8" }))
    .add(lights.directional({ name: "rim-cool", position: [-1, 3.2, -7], target: [0, 0.8, 0], intensity: 2.4, color: "#8fb8ff" }))
    .add(lights.directional({ name: "rim-cool-2", position: [6, 2.5, -4], target: [0, 0.8, 0], intensity: 1.2, color: "#7fa8ff" }))
    // Turntable platform: glossy dark glass top over a mirrored copy of the car.
    .add(primitives.circle({ name: "turntable-top", params: { radius: 3.3 }, material: floorGlass, castShadow: false }).rotate(-Math.PI / 2, 0, 0))
    .add(geometry.custom(rimGeo, { name: "turntable-rim", material: rimMat }))
    .add(primitives.lathe({ name: "turntable-drum", params: { points: [[3.3, 0], [3.3, -0.95]] }, material: drumMat, castShadow: false }))
    .add(geometry.custom(ringGeo, { name: "turntable-ring-light", material: ringLight }))
    .add(turntable)
    .camera(camera.perspective({ position: [6.3, 2.3, 7.0], target: [0, 0.5, 0], fov: 33 }))
});

type PaintColor = "red" | "blue" | "black";
const PAINTS: Record<PaintColor, { label: string; color: string; metallic: number }> = {
  red: { label: "Red", color: "#98001a", metallic: 0.5 },
  blue: { label: "Blue", color: "#0a2a9c", metallic: 0.6 },
  black: { label: "Black", color: "#050507", metallic: 0.35 }
};
let paintColor: PaintColor = "red";
let appliedPaint: PaintColor = "red";

window.__TASK_STATE__ = { turntableAngleDeg: 0, paintFinish: "clearcoat", paintColor };

// Repaint buttons live outside the canvas.
const bar = document.createElement("div");
bar.style.cssText = "display:flex;gap:8px;padding:8px 0 0 8px";
const buttons: Partial<Record<PaintColor, HTMLButtonElement>> = {};
const refreshButtons = () => {
  (Object.keys(PAINTS) as PaintColor[]).forEach((k) => {
    const b = buttons[k];
    if (!b) return;
    b.style.outline = k === paintColor ? "2px solid #fff" : "none";
  });
};
(Object.keys(PAINTS) as PaintColor[]).forEach((k) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = PAINTS[k].label;
  b.dataset.paint = k;
  b.style.cssText = `padding:6px 16px;border:1px solid #555;border-radius:4px;cursor:pointer;color:#fff;background:${PAINTS[k].color === "#050507" ? "#15161a" : PAINTS[k].color}`;
  b.addEventListener("click", () => {
    paintColor = k;
    window.__TASK_STATE__ = { ...(window.__TASK_STATE__ as NonNullable<Window["__TASK_STATE__"]>), paintColor };
    refreshButtons();
  });
  buttons[k] = b;
  bar.appendChild(b);
});
document.body.appendChild(bar);
refreshButtons();

let angleDeg = 0;
let first = true;
app.onFrame((f) => {
  angleDeg += f.dt * 20;
  app.nodes.require("turntable").setRotation(0, (angleDeg * Math.PI) / 180, 0);
  if (appliedPaint !== paintColor) {
    appliedPaint = paintColor;
    const p = PAINTS[paintColor];
    // Only the base layer changes; clearcoat, flakes and env stay from the original spec.
    const next = { ...paint, color: p.color, metallic: p.metallic, metalness: p.metallic };
    app.nodes.require("body").setMaterial(next);
    app.nodes.require("body-m").setMaterial(next);
  }
  window.__TASK_STATE__ = { turntableAngleDeg: angleDeg, paintFinish: "clearcoat", paintColor };
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
