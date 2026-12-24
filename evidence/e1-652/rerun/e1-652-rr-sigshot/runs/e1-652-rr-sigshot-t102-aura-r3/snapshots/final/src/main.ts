import {
  camera, createAuraApp, effects, environments, geometry, instances, lights, material, primitives, scene, sky,
  type AuraTransformSpec
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { portalActive: boolean; particleCount: number; time: number };
    __EVAL_READY__?: boolean;
  }
}

// ---------- look brief ----------
// Dusk ruin. Palette: deep indigo night, plum horizon, weathered grey-violet stone,
// cyan + violet portal energy, small amber rim light as the complementary accent.

// ---------- helpers ----------
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number): number => {
  const x = clamp01((v - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const hex = (r: number, g: number, b: number): string => {
  const c = (v: number): string => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
};

const CY = 3.1; // portal centre height
const RING_R = 2.1;
const DISC_R = 1.9;

// ---------- portal disc: custom swirling shader ----------
const DISC_RINGS = 28;
const DISC_SEGS = 72;
function buildDisc() {
  const count = (DISC_RINGS + 1) * (DISC_SEGS + 1);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const indices: number[] = [];
  for (let j = 0; j <= DISC_RINGS; j += 1) {
    for (let i = 0; i <= DISC_SEGS; i += 1) {
      const r = (j / DISC_RINGS) * DISC_R;
      const a = (i / DISC_SEGS) * Math.PI * 2;
      const v = j * (DISC_SEGS + 1) + i;
      positions.set([Math.cos(a) * r, Math.sin(a) * r, 0], v * 3);
      normals.set([0, 0, 1], v * 3);
      if (i < DISC_SEGS && j < DISC_RINGS) {
        indices.push(v, v + 1, v + DISC_SEGS + 1, v + 1, v + DISC_SEGS + 2, v + DISC_SEGS + 1);
      }
    }
  }
  return geometry.define({
    positions, normals, indices,
    bounds: { min: [-DISC_R, -DISC_R, -0.01], max: [DISC_R, DISC_R, 0.01] }
  });
}

const vortex = material.custom({
  glsl: {
    vertex: `out vec3 vP;
void main() { vP = position; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec3 vP; out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vP.xy / ${DISC_R.toFixed(3)};
  float r = length(p);
  float a = atan(p.y, p.x);
  float t = clk;
  // logarithmic spiral arms, drawn inward over time
  float tw = a + 2.2 / (r + 0.35) - t * 0.9;
  float n = vnoise(vec2(cos(tw), sin(tw)) * 1.6 + vec2(r * 3.5 - t * 1.2, r * 2.0));
  float arms = 0.5 + 0.5 * sin(3.0 * a - 7.0 * log(r + 0.06) + t * 2.2 + n * 2.5);
  float fine = 0.5 + 0.5 * sin(9.0 * a + 14.0 * r - t * 3.4 + n * 4.0);
  float streak = pow(arms, 1.6) * (0.65 + 0.35 * fine);
  vec3 cyan = vec3(0.08, 0.85, 1.0);
  vec3 violet = vec3(0.55, 0.16, 1.0);
  vec3 col = mix(violet, cyan, smoothstep(0.15, 0.85, 0.5 + 0.5 * sin(tw + n * 2.0)));
  col *= 0.35 + 1.6 * streak;
  float core = exp(-r * r * 22.0);
  float halo = exp(-r * r * 4.5);
  col += vec3(0.75, 0.95, 1.0) * core * (2.8 + 0.8 * sin(t * 1.7)) * pulse;
  col += mix(violet, cyan, 0.5) * halo * 0.55;
  // bright, slightly flickering lip near the stone frame
  float lip = smoothstep(0.78, 1.0, r);
  col += cyan * lip * (0.9 + 0.5 * sin(a * 6.0 - t * 2.0));
  col *= 0.85 + 0.3 * pulse;
  float alpha = 1.0 - smoothstep(0.97, 1.0, r);
  outColor = vec4(col * alpha, 1.0);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 }, pulse: { type: "f32", value: 1 } },
  side: "double",
  transparent: true,
  blending: "additive",
  depthWrite: false
});

// ---------- stone ----------
const stone = material.pbr({ color: "#7b7688", roughness: 0.92, metallic: 0 });
const stoneDark = material.pbr({ color: "#5a5668", roughness: 0.95, metallic: 0 });
const ground = material.pbr({ color: "#262431", roughness: 1, metallic: 0 });

const rand = rng(1337);

// ring blocks
const ringBlocks: AuraTransformSpec[] = [];
const ringColors: string[] = [];
const BLOCKS = 18;
for (let i = 0; i < BLOCKS; i += 1) {
  const a = (i / BLOCKS) * Math.PI * 2 + 0.17;
  if (i === 5) continue; // a broken-out block
  const jr = (rand() - 0.5) * 0.06;
  const tone = 0.78 + rand() * 0.3;
  ringBlocks.push({
    position: [Math.cos(a) * (RING_R + jr), CY + Math.sin(a) * (RING_R + jr), (rand() - 0.5) * 0.06],
    rotation: [0, 0, a + (rand() - 0.5) * 0.05],
    scale: [0.5 + rand() * 0.08, 0.86 + rand() * 0.1, 0.72 + rand() * 0.1]
  });
  ringColors.push(hex(0.5 * tone, 0.47 * tone, 0.58 * tone));
}

// runes on the front face of the ring (pulsed live)
const RUNES = 14;
const runeAt = (i: number): AuraTransformSpec => {
  const a = (i / RUNES) * Math.PI * 2 + 0.3;
  return {
    position: [Math.cos(a) * RING_R, CY + Math.sin(a) * RING_R, 0.375],
    rotation: [0, 0, a],
    scale: [0.04, 0.34, 0.03]
  };
};
const runes = Array.from({ length: RUNES }, (_, i) => runeAt(i));
const runeColors = (t: number): string[] =>
  runes.map((_, i) => {
    const k = 0.55 + 0.45 * Math.sin(t * 0.9 - i * 0.45);
    return hex(0.15 * k, 0.8 * k, 1.0 * k);
  });

// rubble
const rubble: AuraTransformSpec[] = [];
const rubbleColors: string[] = [];
for (let i = 0; i < 46; i += 1) {
  const a = rand() * Math.PI * 2;
  const d = 3.4 + rand() * 7.5;
  const s = 0.15 + rand() * 0.45;
  const onPlatform = d < 4.7;
  rubble.push({
    position: [Math.cos(a) * d, (onPlatform ? 0.6 : 0) + s * 0.3, Math.sin(a) * d - 0.5],
    rotation: [rand() * 0.6, rand() * 6.28, rand() * 0.6],
    scale: [s * (0.8 + rand() * 0.8), s * 0.7, s * (0.8 + rand() * 0.7)]
  });
  const tone = 0.7 + rand() * 0.4;
  rubbleColors.push(hex(0.42 * tone, 0.4 * tone, 0.5 * tone));
}

// ---------- ruined pillars ----------
type Pillar = { x: number; z: number; h: number; d: number; tilt?: number; cap?: boolean };
const pillars: Pillar[] = [
  { x: -5.6, z: -1.2, h: 5.2, d: 0.95, cap: true },
  { x: 5.9, z: -2.4, h: 3.6, d: 0.9, tilt: 0.18 },
  { x: -7.4, z: 3.2, h: 2.2, d: 1.0, tilt: -0.12 },
  { x: 5.0, z: 4.6, h: 1.3, d: 0.95 },
  { x: -3.4, z: -6.2, h: 6.2, d: 1.05, cap: true },
  { x: 3.2, z: -6.8, h: 4.2, d: 1.0, tilt: 0.1 },
  { x: 8.8, z: 1.2, h: 2.6, d: 0.9 }
];
let sceneBuilder = scene({ background: "#120d24" });
sceneBuilder = sceneBuilder
  .add(sky.gradient({
    zenith: "#0a0820", horizon: "#3b2552", ground: "#3b2552",
    horizonGlow: 0.5, exponent: 0.7, intensity: 0.8
  }))
  .add(environments.neutral({ intensity: 0.22, background: false }))
  .add(effects.fog({ mode: "exp2", color: "#3b2552", density: 0.03 }))
  // cold moon key from behind-left, casts the shadows
  .add(lights.directional({ name: "moon", position: [-7, 9, -6], target: [0, 1, 0], intensity: 0.9, color: "#8a94ff", shadow: true }))
  // last warm dusk light low on the right: complementary accent on stone edges
  .add(lights.directional({ name: "dusk", position: [10, 2.2, -3], target: [0, 2, 0], intensity: 1.8, color: "#ff8c4d", shadow: false }))
  // portal light
  .add(lights.point({ name: "portalFront", position: [0, CY, 2.0], intensity: 16, color: "#4fd8ff", distance: 14, decay: 2, shadow: false }).runtime({ id: "portalFront", mutable: true }))
  .add(lights.point({ name: "portalViolet", position: [0, CY + 0.4, -1.8], intensity: 12, color: "#9150ff", distance: 12, decay: 2, shadow: false }).runtime({ id: "portalViolet", mutable: true }))
  .add(lights.point({ name: "portalFloor", position: [0, 1.4, 1.4], intensity: 8, color: "#46c8ff", distance: 9, decay: 2, shadow: false }).runtime({ id: "portalFloor", mutable: true }))
  // ground & platform
  .add(primitives.plane({ name: "ground", size: [80, 1, 80], material: ground, receiveShadow: true }))
  .add(primitives.cylinder({ name: "tier1", size: [10.4, 0.3, 10.4], material: stoneDark, castShadow: true, receiveShadow: true }).position(0, 0.15, 0))
  .add(primitives.cylinder({ name: "tier2", size: [7.6, 0.3, 7.6], material: stone, castShadow: true, receiveShadow: true }).position(0, 0.45, 0))
  .add(primitives.box({ name: "plinth", size: [2.8, 0.5, 1.3], material: stoneDark, castShadow: true, receiveShadow: true }).position(0, 0.85, 0))
  .add(primitives.box({ name: "plinthL", size: [0.9, 1.3, 1.0], material: stone, castShadow: true, receiveShadow: true }).position(-2.5, 1.25, 0).rotate(0, 0.05, 0.03))
  .add(primitives.box({ name: "plinthR", size: [0.8, 0.9, 1.0], material: stone, castShadow: true, receiveShadow: true }).position(2.55, 1.05, 0.02).rotate(0, -0.06, -0.04))
  // fallen ring block
  .add(primitives.box({ name: "fallen", size: [0.55, 0.9, 0.75], material: stone, castShadow: true, receiveShadow: true }).position(1.9, 0.73, 1.9).rotate(0.1, 0.7, 1.5))
  .add(instances.box({ name: "ringBlocks", transforms: ringBlocks, colors: ringColors, material: material.pbr({ color: "#ffffff", roughness: 0.9 }), castShadow: true, receiveShadow: true }))
  .add(instances.box({ name: "rubble", transforms: rubble, colors: rubbleColors, material: material.pbr({ color: "#ffffff", roughness: 0.95 }), castShadow: true, receiveShadow: true }));

pillars.forEach((p, i) => {
  const shaft = primitives.cylinder({
    name: `pillar${i}`, size: [p.d, p.h, p.d], material: i % 2 ? stoneDark : stone, castShadow: true, receiveShadow: true
  }).position(p.x, p.h / 2, p.z);
  sceneBuilder = sceneBuilder.add(shaft)
    .add(primitives.cylinder({ name: `base${i}`, size: [p.d * 1.35, 0.35, p.d * 1.35], material: stoneDark, castShadow: true, receiveShadow: true }).position(p.x, 0.17, p.z));
  if (p.cap) {
    sceneBuilder = sceneBuilder.add(primitives.box({ name: `cap${i}`, size: [p.d * 1.45, 0.4, p.d * 1.45], material: stone, castShadow: true, receiveShadow: true }).position(p.x, p.h + 0.2, p.z));
  } else {
    // jagged broken top
    sceneBuilder = sceneBuilder.add(primitives.box({ name: `broken${i}`, size: [p.d * 0.7, 0.5, p.d * 0.6], material: stone, castShadow: true, receiveShadow: true })
      .position(p.x + 0.12, p.h + 0.12, p.z).rotate(0.25, 0.4, p.tilt ?? 0.2));
    // fallen drum
    sceneBuilder = sceneBuilder.add(primitives.cylinder({ name: `drum${i}`, size: [p.d * 0.95, 0.7, p.d * 0.95], material: stone, castShadow: true, receiveShadow: true })
      .position(p.x + 1.4, p.d * 0.45, p.z + 1.2).rotate(0, 0.5, Math.PI / 2 - 0.1));
  }
});

// ---------- portal pieces ----------
const PARTICLES = 280;
const MOTES = 80;
const zeros = (n: number): AuraTransformSpec[] => Array.from({ length: n }, () => ({ position: [0, -50, 0] as [number, number, number], scale: 0.0001 }));
const blackColors = (n: number): string[] => Array.from({ length: n }, () => "#000000");

const glowMat = (c: string, i: number) => material.emissive({ color: c, emissive: c, emissiveIntensity: i });
const whites = (n: number): string[] => Array.from({ length: n }, () => "#ffffff");
const SH = PARTICLES / 2;
const MH = MOTES / 2;

sceneBuilder = sceneBuilder
  .add(geometry.custom(buildDisc(), { name: "vortex", material: vortex }).position(0, CY, 0.02).runtime({ id: "vortex", mutable: true }))
  .add(instances.box({ name: "runes", transforms: runes, colors: whites(RUNES), material: glowMat("#3fd6ff", 2.5) }).runtime({ id: "runes", mutable: true }))
  .add(instances.sphere({ name: "spiralA", transforms: zeros(SH), colors: whites(SH), material: glowMat("#3fd6ff", 2.6) }).runtime({ id: "spiralA", mutable: true }))
  .add(instances.sphere({ name: "spiralB", transforms: zeros(SH), colors: whites(SH), material: glowMat("#9a5cff", 2.6) }).runtime({ id: "spiralB", mutable: true }))
  .add(instances.sphere({ name: "motesA", transforms: zeros(MH), colors: whites(MH), material: glowMat("#ffb066", 2.4) }).runtime({ id: "motesA", mutable: true }))
  .add(instances.sphere({ name: "motesB", transforms: zeros(MH), colors: whites(MH), material: glowMat("#7fe4ff", 2.4) }).runtime({ id: "motesB", mutable: true }))
  .add(effects.bloom({ intensity: 1.4, threshold: 0.7, radius: 0.8 }))
  .camera(camera.perspective({ position: [0, 3.4, 12.5], target: [0, 2.9, 0], fov: 42 }));

const app = createAuraApp("#app", { scene: sceneBuilder });

// ---------- particle simulation ----------
interface Spiral { age: number; life: number; a0: number; r0: number; spin: number; z0: number; hue: number; alive: boolean; size: number }
interface Mote { age: number; life: number; x: number; z: number; ph: number; rise: number; hue: number; alive: boolean; size: number; sway: number }
const sim = rng(2024);
const spirals: Spiral[] = Array.from({ length: PARTICLES }, () => ({
  age: 0, life: 1, a0: 0, r0: 3, spin: 1, z0: 0, hue: 0, alive: false, size: 0.1
}));
const motes: Mote[] = Array.from({ length: MOTES }, () => ({
  age: 0, life: 1, x: 0, z: 0, ph: 0, rise: 1, hue: 0, alive: false, size: 0.05, sway: 0.3
}));
function spawnSpiral(p: Spiral): void {
  p.alive = true; p.age = 0; p.life = 3.2 + sim() * 3.0;
  p.a0 = sim() * Math.PI * 2; p.r0 = 2.5 + sim() * 2.6;
  p.spin = (1.6 + sim() * 1.2) * (sim() < 0.9 ? 1 : -0.5);
  p.z0 = (sim() - 0.5) * 2.2; p.hue = sim(); p.size = 0.05 + sim() * 0.09;
}
function spawnMote(m: Mote): void {
  m.alive = true; m.age = 0; m.life = 4 + sim() * 4;
  const a = sim() * Math.PI * 2, d = Math.sqrt(sim()) * 3.6;
  m.x = Math.cos(a) * d; m.z = Math.sin(a) * d; m.ph = sim() * 6.28;
  m.rise = 0.45 + sim() * 0.5; m.hue = sim(); m.size = 0.025 + sim() * 0.045; m.sway = 0.2 + sim() * 0.4;
}
// warm start so the first frame already holds a populated scene
spirals.forEach((p, i) => { if (i < PARTICLES * 0.7) { spawnSpiral(p); p.age = sim() * p.life * 0.9; } });
motes.forEach((m, i) => { if (i < MOTES * 0.7) { spawnMote(m); m.age = sim() * m.life * 0.9; } });

const spiralT: AuraTransformSpec[] = zeros(PARTICLES);
const spiralC: string[] = blackColors(PARTICLES);
const moteT: AuraTransformSpec[] = zeros(MOTES);
const moteC: string[] = blackColors(MOTES);

let elapsed = 0;
let ready = false;
let active = true;
window.__TASK_STATE__ = { portalActive: true, particleCount: 0, time: 0 };

const toggle = document.getElementById("portal-toggle");
toggle?.addEventListener("click", () => {
  active = !active;
  if (toggle) toggle.textContent = active ? "Close portal" : "Open portal";
  app.nodes.get("vortex")?.setVisible(active);
  if (!active) {
    spirals.forEach((p) => { p.alive = false; });
    motes.forEach((m) => { m.alive = false; });
  }
  const st = window.__TASK_STATE__;
  window.__TASK_STATE__ = { portalActive: active, particleCount: 0, time: st ? st.time : elapsed };
});

app.onFrame((f) => {
  const dt = Math.min(f.dt, 0.05);
  elapsed += dt;
  const t = elapsed;
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.1); // slow pulse 0..1
  let live = 0;

  // spiral particles
  for (let i = 0; i < PARTICLES; i += 1) {
    const p = spirals[i]!;
    if (!p.alive) {
      if (active && sim() < dt * 70) spawnSpiral(p);
      else { spiralT[i] = { position: [0, -50, 0], scale: 0.0001 }; spiralC[i] = "#000000"; continue; }
    }
    p.age += dt;
    const u = p.age / p.life;
    if (u >= 1) { p.alive = false; spiralT[i] = { position: [0, -50, 0], scale: 0.0001 }; spiralC[i] = "#000000"; continue; }
    live += 1;
    const e = Math.pow(u, 1.6);
    const r = 0.12 + p.r0 * (1 - e);
    const ang = p.a0 + p.spin * (u * 3.2 + u * u * 4.0);
    const x = Math.cos(ang) * r;
    const y = CY + Math.sin(ang) * r * 0.95;
    const z = p.z0 * (1 - e) * (0.4 + 0.6 * Math.sin(u * 3.0 + p.a0)) + 0.02;
    const fade = smooth(0, 0.12, u) * (1 - smooth(0.82, 1, u));
    const s = p.size * 0.75 * Math.pow(fade, 0.8) + 0.0001;
    spiralT[i] = { position: [x, y, z], scale: s };
    const k = fade * (0.55 + 0.45 * pulse);
    spiralC[i] = p.hue < 0.5 ? hex(0.2 * k + 0.1 * p.hue, 0.85 * k, 1.0 * k) : hex(0.62 * k, 0.28 * k, 1.0 * k);
  }

  // rising motes
  for (let i = 0; i < MOTES; i += 1) {
    const m = motes[i]!;
    if (!m.alive) {
      if (active && sim() < dt * 14) spawnMote(m);
      else { moteT[i] = { position: [0, -50, 0], scale: 0.0001 }; moteC[i] = "#000000"; continue; }
    }
    m.age += dt;
    const u = m.age / m.life;
    if (u >= 1) { m.alive = false; moteT[i] = { position: [0, -50, 0], scale: 0.0001 }; moteC[i] = "#000000"; continue; }
    live += 1;
    const y = 0.7 + m.age * m.rise * 0.9 + u * u * 1.5;
    const x = m.x + Math.sin(t * 0.6 + m.ph) * m.sway;
    const z = m.z + Math.cos(t * 0.5 + m.ph * 1.3) * m.sway;
    const fade = smooth(0, 0.15, u) * (1 - smooth(0.5, 1, u));
    moteT[i] = { position: [x, y, z], scale: m.size * Math.pow(fade, 0.8) * (0.8 + 0.4 * Math.sin(t * 2 + m.ph)) + 0.0001 };
    const k = fade * (0.6 + 0.4 * Math.sin(t * 2 + m.ph));
    moteC[i] = m.hue < 0.35 ? hex(1.0 * k, 0.7 * k, 0.4 * k) : hex(0.35 * k, 0.9 * k, 1.0 * k);
  }
  app.nodes.require("spiralA").setInstances(spiralT.slice(0, SH), whites(SH));
  app.nodes.require("spiralB").setInstances(spiralT.slice(SH), whites(SH));
  app.nodes.require("motesA").setInstances(moteT.slice(0, MH), whites(MH));
  app.nodes.require("motesB").setInstances(moteT.slice(MH), whites(MH));

  // portal surface, runes, lights
  const vortexNode = app.nodes.require("vortex");
  vortexNode.setUniform?.("clk", t);
  vortexNode.setUniform?.("pulse", 0.85 + 0.3 * pulse);
  const on = active ? 1 : 0.04; // a closed portal stops lighting the ruin
  app.nodes.require("runes").setEmissive?.("#3fd6ff", active ? 1.6 + 1.8 * pulse : 0.2);
  app.nodes.require("portalFront").setLight?.({ color: "#4fd8ff", intensity: (10 + 8 * pulse) * on, distance: 14 });
  app.nodes.require("portalViolet").setLight?.({ color: "#9150ff", intensity: (8 + 7 * (1 - pulse)) * on, distance: 12 });
  app.nodes.require("portalFloor").setLight?.({ color: "#46c8ff", intensity: (5 + 5 * pulse) * on, distance: 9 });

  // slow camera sway
  const az = 0.5 * Math.sin(t * 0.17);
  const rad = 12.8 + 0.8 * Math.sin(t * 0.11);
  app.camera?.setPose({
    position: [Math.sin(az) * rad, 3.2 + 0.55 * Math.sin(t * 0.13), Math.cos(az) * rad],
    target: [0, 2.9, 0],
    fov: 42
  });

  window.__TASK_STATE__ = { portalActive: active, particleCount: active ? live : 0, time: t };
  if (!ready) { ready = true; window.__EVAL_READY__ = true; }
});

void app.ready();
