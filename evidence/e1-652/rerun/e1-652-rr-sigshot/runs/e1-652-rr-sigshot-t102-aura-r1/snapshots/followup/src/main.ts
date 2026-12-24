import {
  camera, createAuraApp, effects, environments, geometry, instances, lights, material, primitives, scene,
  type AuraTransformSpec
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { portalActive: boolean; particleCount: number; time: number };
    __EVAL_READY__?: boolean;
  }
}

const CY = 2.85; // portal centre height
const RING_R = 2.35;
const DISC_R = 1.95;
const CYAN = "#38e0ff";
const VIOLET = "#9a5cff";

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// ---- energy disc geometry (two sided, radius 1, XY plane) ----
function buildDisc() {
  const SEG = 64, RINGS = 14;
  const vCount = (RINGS * SEG + 1);
  const positions = new Float32Array(vCount * 2 * 3);
  const normals = new Float32Array(vCount * 2 * 3);
  const indices: number[] = [];
  const put = (i: number, x: number, y: number, nz: number) => {
    positions.set([x, y, 0], i * 3);
    normals.set([0, 0, nz], i * 3);
  };
  put(0, 0, 0, 1); put(vCount, 0, 0, -1);
  for (let r = 1; r <= RINGS; r += 1) {
    for (let s = 0; s < SEG; s += 1) {
      const a = (s / SEG) * Math.PI * 2, rad = r / RINGS;
      const idx = 1 + (r - 1) * SEG + s;
      put(idx, Math.cos(a) * rad, Math.sin(a) * rad, 1);
      put(idx + vCount, Math.cos(a) * rad, Math.sin(a) * rad, -1);
    }
  }
  const at = (r: number, s: number) => 1 + (r - 1) * SEG + (s % SEG);
  for (let s = 0; s < SEG; s += 1) {
    indices.push(0, at(1, s), at(1, s + 1));
    indices.push(vCount, at(1, s + 1) + vCount, at(1, s) + vCount);
  }
  for (let r = 1; r < RINGS; r += 1) {
    for (let s = 0; s < SEG; s += 1) {
      const a = at(r, s), b = at(r, s + 1), c = at(r + 1, s), d = at(r + 1, s + 1);
      indices.push(a, c, b, b, c, d);
      indices.push(a + vCount, b + vCount, c + vCount, b + vCount, d + vCount, c + vCount);
    }
  }
  return geometry.define({
    positions, normals, indices,
    bounds: { min: [-1, -1, -0.01], max: [1, 1, 0.01] }
  });
}

const vortex = material.custom({
  glsl: {
    vertex: `out vec3 vP; void main() { vP = position; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec3 vP; out vec4 outColor; 
void main() {
  vec2 p = vP.xy;
  float r = length(p);
  float a = atan(p.y, p.x);
  float s1 = a * 3.0 + 5.0 * sqrt(r) - clk * 1.1;
  float s2 = a * 5.0 - 9.0 * r + clk * 0.8;
  float arms = 0.5 + 0.5 * sin(s1);
  float fine = 0.5 + 0.5 * sin(s2 + 2.0 * sin(s1 * 0.5));
  float band = clamp(arms * 0.75 + fine * 0.35, 0.0, 1.0);
  vec3 cyan = vec3(0.10, 0.85, 1.0);
  vec3 violet = vec3(0.50, 0.18, 1.0);
  vec3 col = mix(violet * 0.55, cyan, band);
  col *= 0.35 + 0.6 * smoothstep(0.0, 1.0, r * 0.6 + band * 0.6);
  float core = exp(-r * r * 40.0);
  float pulse = 0.85 + 0.15 * sin(clk * 1.3);
  col += vec3(1.0, 0.95, 1.0) * core * 1.6 * pulse;
  col += vec3(0.30, 0.9, 1.0) * smoothstep(0.85, 1.0, r) * 0.6;
  outColor = vec4(col, 1.0);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 } }
});

// ---- materials ----
const stone = material.pbr({ color: "#5b5663", roughness: 0.92 });
const stoneDark = material.pbr({ color: "#3d3a46", roughness: 0.95 });
const stoneMoss = material.pbr({ color: "#363c3a", roughness: 1 });
const runeMat = material.emissive({ color: CYAN, emissive: CYAN, emissiveIntensity: 3 });
const glowRing = material.emissive({ color: "#8fe9ff", emissive: "#8fe9ff", emissiveIntensity: 1.6 });
const glowDot = material.emissive({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 3 });

// ---- ring of stone blocks ----
const SEGMENTS = 22;
const ringBlocks: AuraTransformSpec[] = Array.from({ length: SEGMENTS }, (_, i) => {
  const a = (i / SEGMENTS) * Math.PI * 2 + 0.07;
  const j = hash(i + 3);
  const rr = RING_R + (j - 0.5) * 0.08;
  return {
    position: [Math.cos(a) * rr, CY + Math.sin(a) * rr, 0],
    rotation: [0, 0, a],
    scale: [0.5 + j * 0.12, 0.66 + hash(i + 9) * 0.1, 0.62 + hash(i + 21) * 0.14]
  };
});
const ringColors = ringBlocks.map((_, i) => (i % 3 === 0 ? "#6a6573" : i % 3 === 1 ? "#524e5b" : "#5e5967"));

const runes: AuraTransformSpec[] = Array.from({ length: SEGMENTS }, (_, i): AuraTransformSpec => {
  const a = (i / SEGMENTS) * Math.PI * 2 + 0.07;
  const rr = RING_R;
  const tall = 0.1 + hash(i + 40) * 0.14;
  return {
    position: [Math.cos(a) * rr, CY + Math.sin(a) * rr, 0.33],
    rotation: [0, 0, a + (i % 2 ? 0 : Math.PI / 2)],
    scale: [0.05, tall, 0.03]
  };
}).filter((_, i) => i % 2 === 0);

// ---- rubble ----
const rubble: AuraTransformSpec[] = Array.from({ length: 26 }, (_, i) => {
  const a = hash(i + 100) * Math.PI * 2, d = 5.6 + hash(i + 130) * 4.5;
  const s = 0.2 + hash(i + 160) * 0.45;
  return {
    position: [Math.cos(a) * d, s * 0.3, Math.sin(a) * d - 1],
    rotation: [hash(i) * 0.6, hash(i + 5) * 6, hash(i + 7) * 0.6],
    scale: [s * 1.3, s * 0.8, s]
  };
});

// ---- pillars ----
type Pillar = { x: number; z: number; h: number; r: number; lean?: number };
const pillars: Pillar[] = [
  { x: -5.2, z: -2.2, h: 5.0, r: 0.52 },
  { x: 5.4, z: -2.8, h: 3.4, r: 0.55 },
  { x: -4.0, z: 3.4, h: 2.2, r: 0.5 },
  { x: 4.6, z: 3.8, h: 4.2, r: 0.5 },
  { x: -8.2, z: -5.5, h: 3.0, r: 0.6 },
  { x: 8.0, z: -6.5, h: 5.6, r: 0.6 }
];

let sc = scene({ background: "#120d22" })
  .add(environments.neutral({ intensity: 0.22, background: false }))
  .add(lights.hemisphere({ skyColor: "#4a3f7a", groundColor: "#1a1226", intensity: 0.5 }))
  .add(lights.directional({ name: "dusk", position: [-9, 5, -8], target: [0, 1, 0], intensity: 2.6, color: "#ff8a62", shadow: true }))
  .add(lights.directional({ name: "skyfill", position: [8, 9, 6], target: [0, 1, 0], intensity: 0.35, color: "#6f7fff" }))
  .add(lights.point({ name: "cyanLight", position: [0, CY - 0.6, 2.2], intensity: 60, color: CYAN, distance: 16, decay: 2 }).runtime({ id: "cyanLight", mutable: true }))
  .add(lights.point({ name: "violetLight", position: [0, CY + 0.8, -2.0], intensity: 45, color: VIOLET, distance: 16, decay: 2 }).runtime({ id: "violetLight", mutable: true }))
  .add(lights.point({ name: "groundGlow", position: [0, 1.2, 0.6], intensity: 30, color: "#7a7dff", distance: 10, decay: 2 }).runtime({ id: "groundGlow", mutable: true }))
  .add(primitives.plane({ name: "ground", size: [60, 1, 60], material: stoneMoss }))
  .add(primitives.cylinder({ name: "platformLow", size: [11.2, 0.3, 11.2], material: stoneDark }).position(0, 0.15, 0))
  .add(primitives.cylinder({ name: "platform", size: [8.6, 0.28, 8.6], material: stone }).position(0, 0.44, 0))
  .add(primitives.box({ name: "baseL", size: [1.0, 0.7, 1.1], material: stoneDark }).position(-RING_R, 0.7, 0))
  .add(primitives.box({ name: "baseR", size: [1.0, 0.7, 1.1], material: stoneDark }).position(RING_R, 0.7, 0))
  .add(primitives.box({ name: "baseM", size: [3.8, 0.45, 1.1], material: stoneDark }).position(0, 0.62, 0))
  .add(instances.box({ name: "ringBlocks", transforms: ringBlocks, colors: ringColors, material: material.pbr({ color: "#ffffff", roughness: 0.9 }) }))
  .add(instances.box({ name: "runes", transforms: runes, material: runeMat }))
  .add(primitives.torus({ name: "innerGlow", size: [(DISC_R + 0.08) * 2 / 0.95, (DISC_R + 0.08) * 2 / 0.95, 2.6], params: { tube: 0.02 }, material: glowRing }).position(0, CY, 0.0).runtime({ id: "innerGlow", mutable: true }))
  .add(geometry.custom(buildDisc(), { name: "disc", material: vortex }).position(0, CY, 0).scale([DISC_R, DISC_R, 1]).runtime({ id: "disc", mutable: true }))
  .add(instances.box({ name: "rubble", transforms: rubble, material: stoneDark }));

for (const [i, p] of pillars.entries()) {
  sc = sc.add(primitives.cylinder({ name: `pillar${i}`, size: [p.r * 2, p.h, p.r * 2], material: stone }).position(p.x, p.h / 2, p.z));
  sc = sc.add(primitives.box({ name: `pillarBase${i}`, size: [p.r * 2.7, 0.4, p.r * 2.7], material: stoneDark }).position(p.x, 0.2, p.z));
  sc = sc.add(primitives.box({
    name: `pillarTop${i}`, size: [p.r * 2.5, 0.3, p.r * 2.5], material: stoneDark
  }).position(p.x, p.h + 0.1, p.z).rotate(0.12 * (i % 3 - 1), i, 0.1));
  // fallen drum
  sc = sc.add(primitives.cylinder({ name: `drum${i}`, size: [p.r * 1.8, 0.9 + (i % 3) * 0.3, p.r * 1.8], material: stone })
    .position(p.x + (i % 2 ? 1.3 : -1.4), p.r * 0.9, p.z + 1.2).rotate(0, i * 0.8, Math.PI / 2));
}

// ---- particles ----
const NS = 150, NM = 70;
const spiralColors = Array.from({ length: NS }, (_, i) => (hash(i + 500) > 0.5 ? "#7df0ff" : "#b58bff"));
const moteColors = Array.from({ length: NM }, (_, i) => {
  const h = hash(i + 900);
  return h < 0.4 ? "#7df0ff" : h < 0.75 ? "#c3a0ff" : "#fff2d8";
});
const hidden: AuraTransformSpec = { position: [0, -50, 0], scale: 0.0001 };
const spiralT: AuraTransformSpec[] = Array.from({ length: NS }, () => hidden);
const moteT: AuraTransformSpec[] = Array.from({ length: NM }, () => hidden);

sc = sc
  .add(instances.sphere({ name: "spiral", transforms: spiralT, colors: spiralColors, material: glowDot }).runtime({ id: "spiral", mutable: true }))
  .add(instances.sphere({ name: "motes", transforms: moteT, colors: moteColors, material: glowDot }).runtime({ id: "motes", mutable: true }))
  .add(effects.fog({ mode: "exp2", color: "#2a1f45", density: 0.028 }))
  .add(effects.bloom({ intensity: 0.55, threshold: 0.85, radius: 0.6 }))
  .camera(camera.perspective({ position: [0, 3.3, 12], target: [0, 2.2, 0], fov: 44 }));

const app = createAuraApp("#app", { scene: sc });

function updateSpiral(t: number): number {
  let live = 0;
  for (let i = 0; i < NS; i += 1) {
    const T = 4 + hash(i + 1) * 3;
    const u = (t / T + hash(i + 2)) % 1;
    const dir = hash(i + 3) > 0.5 ? 1 : 1;
    const R = 0.3 + Math.pow(1 - u, 1.25) * (1.8 + hash(i + 4) * 3.4);
    const th = hash(i + 5) * Math.PI * 2 + dir * (u * 7.0 + t * 0.25);
    const fade = Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.0)), 0.6);
    const sz = (0.05 + hash(i + 6) * 0.08) * fade;
    const zOff = (hash(i + 7) - 0.5) * 5.5 * (1 - u);
    if (fade > 0.03) live += 1;
    spiralT[i] = { position: [Math.cos(th) * R, CY + Math.sin(th) * R * 0.95, zOff], scale: Math.max(sz, 0.0001) };
  }
  return live;
}
function updateMotes(t: number): number {
  let live = 0;
  for (let i = 0; i < NM; i += 1) {
    const T = 5 + hash(i + 11) * 5;
    const u = (t / T + hash(i + 12)) % 1;
    const a = hash(i + 13) * Math.PI * 2, d = 0.6 + Math.sqrt(hash(i + 14)) * 3.6;
    const fade = Math.sin(Math.PI * u);
    const sz = (0.035 + hash(i + 15) * 0.05) * fade;
    if (fade > 0.03) live += 1;
    moteT[i] = {
      position: [
        Math.cos(a) * d + Math.sin(t * 0.6 + i) * 0.35 * u,
        0.6 + u * (3.5 + hash(i + 16) * 3),
        Math.sin(a) * d + Math.cos(t * 0.5 + i * 1.7) * 0.35 * u
      ],
      scale: Math.max(sz, 0.0001)
    };
  }
  return live;
}

let ready = false;
let portalActive = true;
let appliedActive: boolean | null = null;

const toggle = document.getElementById("portal-toggle") as HTMLButtonElement | null;
const syncButton = () => { if (toggle) toggle.textContent = portalActive ? "Close portal" : "Open portal"; };
toggle?.addEventListener("click", () => {
  portalActive = !portalActive;
  syncButton();
  // update the exposed state immediately, not only on the next frame
  const prev = window.__TASK_STATE__;
  window.__TASK_STATE__ = { portalActive, particleCount: portalActive ? (prev?.particleCount ?? 0) : 0, time: prev?.time ?? 0 };
});
syncButton();

app.onFrame((f) => {
  const t = f.time;
  if (appliedActive !== portalActive) {
    appliedActive = portalActive;
    for (const id of ["disc", "spiral", "motes", "innerGlow"]) app.nodes.require(id).setVisible(portalActive);
  }
  let live = 0;
  if (portalActive) {
    live = updateSpiral(t) + updateMotes(t);
    app.nodes.require("spiral").setInstances(spiralT, spiralColors);
    app.nodes.require("motes").setInstances(moteT, moteColors);
    app.nodes.require("disc").setUniform?.("clk", t);
  }

  const pulse = 0.5 + 0.5 * Math.sin(t * 1.1);
  const k = portalActive ? 1 : 0.04; // portal light dies with the portal
  app.nodes.require("cyanLight").setLight?.({ color: CYAN, intensity: (20 + 22 * pulse) * k, distance: 16 });
  app.nodes.require("violetLight").setLight?.({ color: VIOLET, intensity: (16 + 24 * (1 - pulse)) * k, distance: 16 });
  app.nodes.require("groundGlow").setLight?.({ color: "#7a7dff", intensity: (10 + 12 * pulse) * k, distance: 10 });

  const ang = Math.sin(t * 0.18) * 0.5;
  const dist = 12 + Math.sin(t * 0.11) * 0.6;
  app.camera?.setPose({
    position: [Math.sin(ang) * dist, 3.2 + Math.sin(t * 0.23) * 0.35, Math.cos(ang) * dist],
    target: [0, 2.3, 0],
    fov: 44
  }, { cut: true });

  window.__TASK_STATE__ = { portalActive, particleCount: live, time: t };
  if (!ready) { ready = true; window.__EVAL_READY__ = true; }
});
void app.ready();
