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
  scene,
  texture
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { turntableAngleDeg: number; paintFinish: string; paintColor: "red" | "blue" | "black" };
    __EVAL_READY__?: boolean;
  }
}

/* ------------------------------------------------------------------ */
/* Seeded random                                                       */
/* ------------------------------------------------------------------ */
let seed = 1337;
const rnd = (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/* ------------------------------------------------------------------ */
/* Procedural studio HDR (soft-box strips), Radiance RGBE in a Blob     */
/* ------------------------------------------------------------------ */
function buildStudioHdrUrl(): string {
  const W = 512, H = 256;
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`;
  const head = new TextEncoder().encode(header);
  const body = new Uint8Array(W * H * 4);
  const smooth = (a: number, b: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // Rectangle with soft edges: inside=1.
  const rect = (a: number, ha: number, b: number, hb: number, soft: number): number =>
    (1 - smooth(ha - soft, ha, Math.abs(a))) * (1 - smooth(hb - soft, hb, Math.abs(b)));
  for (let j = 0; j < H; j += 1) {
    const phi = (0.5 - (j + 0.5) / H) * Math.PI; // elevation
    for (let i = 0; i < W; i += 1) {
      const th = ((i + 0.5) / W) * Math.PI * 2;
      const dx = Math.cos(phi) * Math.cos(th);
      const dy = Math.sin(phi);
      const dz = Math.cos(phi) * Math.sin(th);
      // dark gradient room
      let r = 0.012 + 0.03 * Math.max(0, dy);
      let g = r * 1.05;
      let b = r * 1.35;
      if (dy < 0) {
        const f = 0.02 + 0.03 * smooth(-0.6, 0, dy);
        r = f * 0.8; g = f * 0.85; b = f;
      }
      // horizon glow band
      const hz = Math.exp(-Math.pow(dy / 0.08, 2)) * 0.05;
      r += hz * 0.7; g += hz * 0.8; b += hz;
      // overhead long strip along x, at y = 3.2 (centre)
      if (dy > 0.05) {
        const s = 3.2 / dy;
        const px = dx * s, pz = dz * s;
        const m = rect(pz, 0.45, px, 4.2, 0.35);
        r += m * 14; g += m * 14; b += m * 13.5;
        // second strip off to the front side
        const m2 = rect(pz - 2.6, 0.3, px, 3.4, 0.3);
        r += m2 * 6; g += m2 * 6.1; b += m2 * 6.4;
      }
      // tall side strips at z = +-4
      for (const sg of [1, -1]) {
        if (dz * sg > 0.05) {
          const s = 4.2 / (dz * sg);
          const px = dx * s, py = dy * s;
          const m = rect(py - 1.5, 0.55, px - (sg > 0 ? -0.8 : 0.8), 3.4, 0.3);
          const k = sg > 0 ? 9 : 7;
          r += m * k; g += m * k * 1.01; b += m * k * 1.04;
        }
      }
      // faint cool rim panel behind (x negative)
      if (dx < -0.05) {
        const s = 5 / -dx;
        const py = dy * s, pz = dz * s;
        const m = rect(py - 1.4, 1.2, pz, 3.0, 0.8);
        r += m * 0.6; g += m * 1.2; b += m * 2.6;
      }
      const v = Math.max(r, g, b);
      const o = (j * W + i) * 4;
      if (v < 1e-32) {
        body[o] = 0; body[o + 1] = 0; body[o + 2] = 0; body[o + 3] = 0;
      } else {
        const e = Math.ceil(Math.log2(v) + 1e-9);
        const sc = 256 / Math.pow(2, e);
        let R = Math.min(255, Math.floor(r * sc));
        let G = Math.min(255, Math.floor(g * sc));
        const B = Math.min(255, Math.floor(b * sc));
        if (R === 2 && G === 2) G = 3; // never look like an RLE scanline marker
        body[o] = R; body[o + 1] = G; body[o + 2] = B; body[o + 3] = e + 128;
        R = 0;
      }
    }
  }
  const all = new Uint8Array(head.length + body.length);
  all.set(head, 0);
  all.set(body, head.length);
  return URL.createObjectURL(new Blob([all], { type: "application/octet-stream" }));
}

/* ------------------------------------------------------------------ */
/* Procedural body geometry (superellipse sections along a long axis)  */
/* ------------------------------------------------------------------ */
interface ShellSpec {
  halfL: number; halfW: number; halfH: number;
  cx: number; cy: number; cz: number;
  endPow: number; sectPow: number;
  tMin?: number; tMax?: number; aMin?: number; aMax?: number;
  inflate?: number; nT?: number; nA?: number; uvScale?: number;
  /** vertical shift of the nose and tail (hood and trunk sit lower than the middle) */
  droop?: number;
}

function shell(spec: ShellSpec): ReturnType<typeof geometry.define> {
  const nT = spec.nT ?? 72, nA = spec.nA ?? 56;
  const tMin = spec.tMin ?? -1, tMax = spec.tMax ?? 1;
  const aMin = spec.aMin ?? 0, aMax = spec.aMax ?? Math.PI * 2;
  const inf = spec.inflate ?? 1;
  const droop = spec.droop ?? 0;
  const uvs = spec.uvScale ?? 1;
  const pos = (t: number, a: number): [number, number, number] => {
    const env = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), spec.endPow)), 1 / spec.endPow * 1.0);
    const e = Math.pow(env, 0.62);
    const c = Math.cos(a), s = Math.sin(a);
    const n = 2 / spec.sectPow;
    const sx = Math.sign(c) * Math.pow(Math.abs(c), n);
    const sy = Math.sign(s) * Math.pow(Math.abs(s), n);
    // flatter underside
    const syy = sy < 0 ? sy * 0.72 : sy;
    const x = spec.cx + spec.halfL * t * inf;
    const y = spec.cy + (spec.halfH * e * syy - droop * t * t) * inf;
    const z = spec.cz + spec.halfW * e * sx * inf;
    return [x, y, z];
  };
  const vertsT = nT + 1, vertsA = nA + 1;
  const positions = new Float32Array(vertsT * vertsA * 3);
  const normals = new Float32Array(vertsT * vertsA * 3);
  const uv = new Float32Array(vertsT * vertsA * 2);
  const indices: number[] = [];
  const h = 1e-3;
  let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
  for (let j = 0; j < vertsT; j += 1) {
    const t = tMin + ((tMax - tMin) * j) / nT;
    for (let i = 0; i < vertsA; i += 1) {
      const a = aMin + ((aMax - aMin) * i) / nA;
      const p = pos(t, a);
      const tt0 = Math.max(-1 + 1e-4, Math.min(1 - 1e-4, t));
      const pt1 = pos(Math.min(1, tt0 + h), a), pt0 = pos(Math.max(-1, tt0 - h), a);
      const pa1 = pos(t, a + h), pa0 = pos(t, a - h);
      const du: [number, number, number] = [pt1[0] - pt0[0], pt1[1] - pt0[1], pt1[2] - pt0[2]];
      const dv: [number, number, number] = [pa1[0] - pa0[0], pa1[1] - pa0[1], pa1[2] - pa0[2]];
      // normal = dv x du orientation chosen so it faces away from the centre
      let nx = dv[1] * du[2] - dv[2] * du[1];
      let ny = dv[2] * du[0] - dv[0] * du[2];
      let nz = dv[0] * du[1] - dv[1] * du[0];
      let len = Math.hypot(nx, ny, nz);
      if (len < 1e-9) {
        nx = Math.sign(t) || 1; ny = 0; nz = 0; len = 1;
      }
      nx /= len; ny /= len; nz /= len;
      const ox = p[0] - spec.cx, oy = p[1] - spec.cy, oz = p[2] - spec.cz;
      if (nx * ox + ny * oy + nz * oz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const k = j * vertsA + i;
      positions.set(p, k * 3);
      normals.set([nx, ny, nz], k * 3);
      uv[k * 2] = ((t - tMin) / 2) * 5 * uvs;
      uv[k * 2 + 1] = (a / (Math.PI * 2)) * 5 * uvs;
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
      if (i < nA && j < nT) {
        const v = k;
        // winding decided so the front face points outward (checked by render)
        indices.push(v, v + vertsA, v + 1, v + 1, v + vertsA, v + vertsA + 1);
      }
    }
  }
  return geometry.define({
    positions, normals, indices, uvs: uv,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
  });
}

/* ------------------------------------------------------------------ */
/* Flake textures: tinted candy base with metallic sparkle + micro tilt */
/* ------------------------------------------------------------------ */
const TEX = 256;
const baseData = new Uint8Array(TEX * TEX * 4);
const flakeNormal = new Uint8Array(TEX * TEX * 4);
const flakeMask = new Uint8Array(TEX * TEX);
const flakeTone = new Float32Array(TEX * TEX);

type PaintColor = "red" | "blue" | "black";
interface PaintDef { base: [number, number, number]; flake: (v: number) => [number, number, number] }
const PAINTS: Record<PaintColor, PaintDef> = {
  // deep candy red with warm flakes
  red: { base: [120, 2, 10], flake: (v) => [230 + v * 25, 50 + v * 70, 40 + v * 60] },
  // deep metallic blue with cool silver-blue flakes
  blue: { base: [6, 22, 105], flake: (v) => [70 + v * 70, 120 + v * 70, 235 + v * 20] },
  // gloss black with fine silver flakes
  black: { base: [5, 5, 7], flake: (v) => [90 + v * 70, 92 + v * 70, 100 + v * 70] }
};
function fillBase(c: PaintColor): void {
  const def = PAINTS[c];
  for (let i = 0; i < TEX * TEX; i += 1) {
    const [r, g, b] = flakeMask[i] ? def.flake(flakeTone[i]!) : def.base;
    baseData[i * 4] = r; baseData[i * 4 + 1] = g; baseData[i * 4 + 2] = b; baseData[i * 4 + 3] = 255;
  }
}
for (let i = 0; i < TEX * TEX; i += 1) {
  const flake = rnd() < 0.07;
  const v = rnd();
  flakeMask[i] = flake ? 1 : 0;
  flakeTone[i] = v;
  let nx = 0, ny = 0;
  if (flake) {
    nx = (rnd() - 0.5) * 0.9; ny = (rnd() - 0.5) * 0.9;
  } else {
    nx = (rnd() - 0.5) * 0.04; ny = (rnd() - 0.5) * 0.04;
  }
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  flakeNormal[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
  flakeNormal[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
  flakeNormal[i * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
  flakeNormal[i * 4 + 3] = 255;
}
fillBase("red");
const baseTex = texture.data({ width: TEX, height: TEX, data: baseData, format: "rgba8", colorSpace: "srgb" });
const normTex = texture.data({ width: TEX, height: TEX, data: flakeNormal, format: "rgba8", colorSpace: "linear" });
for (const t of [baseTex, normTex]) {
  t.wrapS = "repeat"; t.wrapT = "repeat";
  t.generateMipmaps = true;
  t.minFilter = "linear-mipmap-linear";
  t.magFilter = "linear";
  t.needsUpdate = true;
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */
const paint = material.physical({
  color: "#ffffff",
  texture: baseTex,
  normal: normTex,
  normalScale: 0.3,
  metallic: 0.4,
  roughness: 0.22,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  envMapIntensity: 1.9
});
const chrome = material.physical({ color: "#f2f4f8", metallic: 1, roughness: 0.05, clearcoat: 0.3, envMapIntensity: 1.6 });
const glass = material.physical({ color: "#04060a", metallic: 0.2, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.01, envMapIntensity: 1.5 });
const rubber = material.pbr({ color: "#0a0a0c", roughness: 0.75, metallic: 0 });

/* ------------------------------------------------------------------ */
/* The vehicle (built twice: real and mirrored reflection)             */
/* ------------------------------------------------------------------ */
const bodyGeo = shell({
  halfL: 2.35, halfW: 1.0, halfH: 0.5, cx: 0, cy: 0.74, cz: 0,
  endPow: 2.3, sectPow: 2.7, droop: 0.12, nT: 96, nA: 72
});
const cabinGeo = shell({
  halfL: 1.05, halfW: 0.74, halfH: 0.46, cx: -0.18, cy: 1.06, cz: 0,
  endPow: 2.0, sectPow: 2.2, droop: 0, nT: 56, nA: 56, uvScale: 0.7
});
const beltGeo = (sign: 1 | -1): ReturnType<typeof geometry.define> =>
  shell({
    halfL: 2.35, halfW: 1.0, halfH: 0.5, cx: 0, cy: 0.74, cz: 0,
    endPow: 2.3, sectPow: 2.7, droop: 0.12, inflate: 1.012,
    tMin: -0.86, tMax: 0.86,
    aMin: sign > 0 ? -0.09 : Math.PI - 0.09, aMax: sign > 0 ? 0.09 : Math.PI + 0.09,
    nT: 80, nA: 6
  });

function vehicle(tag: string, shadows: boolean) {
  const kids = [
    geometry.custom(bodyGeo, { name: `${tag}-body`, material: paint, castShadow: shadows }),
    geometry.custom(cabinGeo, { name: `${tag}-cabin`, material: glass, castShadow: shadows }),
    geometry.custom(beltGeo(1), { name: `${tag}-beltR`, material: chrome, castShadow: false }),
    geometry.custom(beltGeo(-1), { name: `${tag}-beltL`, material: chrome, castShadow: false }),
    // chrome ring around the base of the cabin
    primitives.torus({ name: `${tag}-cabin-ring`, size: [1.98, 1.44, 1.0], params: { tube: 0.012 }, material: chrome, castShadow: false })
      .position(-0.18, 1.16, 0).rotation(Math.PI / 2, 0, 0)
  ];
  for (const sx of [1.38, -1.38]) {
    for (const sz of [0.86, -0.86]) {
      kids.push(
        primitives.cylinder({ name: `${tag}-tire-${sx}-${sz}`, size: [0.84, 0.34, 0.84], material: rubber, castShadow: shadows })
          .position(sx, 0.42, sz).rotation(Math.PI / 2, 0, 0)
      );
      kids.push(
        primitives.cylinder({ name: `${tag}-hub-${sx}-${sz}`, size: [0.5, 0.35, 0.5], material: chrome, castShadow: false })
          .position(sx, 0.42, sz + (sz > 0 ? 0.01 : -0.01)).rotation(Math.PI / 2, 0, 0)
      );
    }
  }
  // front and rear chrome bumper strips
  kids.push(
    primitives.capsule({ name: `${tag}-bumperF`, size: [0.06, 1.3, 0.06], material: chrome, castShadow: false })
      .position(2.22, 0.5, 0).rotation(Math.PI / 2, 0, 0)
  );
  kids.push(
    primitives.capsule({ name: `${tag}-bumperR`, size: [0.06, 1.3, 0.06], material: chrome, castShadow: false })
      .position(-2.22, 0.5, 0).rotation(Math.PI / 2, 0, 0)
  );
  return kids;
}

/* ------------------------------------------------------------------ */
/* Scene                                                               */
/* ------------------------------------------------------------------ */
const PLATFORM_R = 3.1;
const hdrUrl = buildStudioHdrUrl();

const app = createAuraApp("#app", {
  scene: scene({ background: "#030409" })
    .add(environments.hdri({ url: hdrUrl, format: "hdr", intensity: 1, background: false }))
    .add(lights.directional({ name: "strip-top", position: [0.5, 8, 0.5], target: [0, 0.6, 0], intensity: 1.4, color: "#fff6ea", shadow: true }))
    .add(lights.directional({ name: "strip-left", position: [-1, 3, 6], target: [0, 0.8, 0], intensity: 0.9, color: "#f4f6ff" }))
    .add(lights.directional({ name: "strip-right", position: [3, 3, -6], target: [0, 0.8, 0], intensity: 0.7, color: "#e8f0ff" }))
    .add(lights.directional({ name: "rim", position: [-6, 2.5, -1], target: [0, 0.8, 0], intensity: 0.9, color: "#7fb4ff" }))
    // turntable: dark base, reflective top, ring light
    .add(primitives.cylinder({ name: "plinth", size: [PLATFORM_R * 2 + 0.3, 0.3, PLATFORM_R * 2 + 0.3], material: material.pbr({ color: "#0b0c10", roughness: 0.4, metallic: 0.6 }), castShadow: false }).position(0, -0.17, 0))
    .add(primitives.torus({ name: "ring-light", size: 6.93, params: { tube: 0.0045 }, material: material.pbr({ color: "#bfe0ff", emissive: "#8fc8ff", emissiveIntensity: 3, roughness: 0.4 }), castShadow: false }).position(0, 0.02, 0).rotation(Math.PI / 2, 0, 0))
    .add(primitives.torus({ name: "platform-chrome", size: 7.26, params: { tube: 0.0038 }, material: chrome, castShadow: false }).position(0, 0.0, 0).rotation(Math.PI / 2, 0, 0))
    // mirrored copy sits below the floor and shows through the glossy top
    .add(group("mirror-turn", [group("mirror-flip", vehicle("m", false), { scale: [1, -1, 1] })]).runtime({ id: "mirror", mutable: true }))
    .add(primitives.cylinder({
      name: "platform-top", size: [PLATFORM_R * 2, 0.02, PLATFORM_R * 2],
      material: material.pbr({ color: "#050508", roughness: 0.1, metallic: 0.2, envMapIntensity: 0.45, opacity: 0.6, blend: "alpha" }),
      castShadow: false
    }).position(0, -0.011, 0))
    .add(group("car-turn", vehicle("c", true)).runtime({ id: "car", mutable: true }))
    .add(effects.bloom({ intensity: 0.35, threshold: 0.9, radius: 0.5 }))
    .camera(camera.perspective({ position: [5.6, 1.5, 6.6], target: [0, 0.78, 0], fov: 32 }))
});

const ANGULAR_SPEED = 20; // degrees per second
let angleDeg = 0;
let paintColor: PaintColor = "red";
const taskState = (): NonNullable<Window["__TASK_STATE__"]> =>
  ({ turntableAngleDeg: angleDeg, paintFinish: "clearcoat", paintColor });
window.__TASK_STATE__ = taskState();

// Repaint: rewrite the base-colour texture in place (the clearcoat, flakes' normals, chrome and glass are untouched).
function setPaint(c: PaintColor): void {
  paintColor = c;
  fillBase(c);
  baseTex.needsUpdate = true;
  window.__TASK_STATE__ = taskState();
  for (const [name, btn] of buttons) {
    btn.setAttribute("aria-pressed", String(name === c));
    btn.style.outline = name === c ? "2px solid #fff" : "none";
  }
}
const buttons = new Map<PaintColor, HTMLButtonElement>();
const bar = document.createElement("div");
bar.style.cssText = "display:flex;gap:8px;padding:8px;";
for (const [name, label, swatch] of [["red", "Red", "#c1121f"], ["blue", "Blue", "#16308f"], ["black", "Black", "#111114"]] as const) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = `paint-${name}`;
  btn.textContent = label;
  btn.style.cssText = `padding:6px 16px;border:1px solid #666;border-radius:4px;background:${swatch};color:#fff;font:inherit;cursor:pointer;`;
  btn.addEventListener("click", () => setPaint(name));
  buttons.set(name, btn);
  bar.appendChild(btn);
}
document.body.appendChild(bar);
setPaint("red");

app.onFrame((f) => {
  angleDeg += f.dt * ANGULAR_SPEED;
  const rad = (angleDeg * Math.PI) / 180;
  app.nodes.require("car").setRotation(0, rad, 0);
  app.nodes.require("mirror").setRotation(0, rad, 0);
  window.__TASK_STATE__ = taskState();
});

void app.ready().then(() => {
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__EVAL_READY__ = true; }));
});
