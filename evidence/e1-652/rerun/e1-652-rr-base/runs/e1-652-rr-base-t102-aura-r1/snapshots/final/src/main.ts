import {
  camera,
  createAuraApp,
  effects,
  environments,
  geometry,
  instances,
  lights,
  material,
  primitives,
  scene,
  sky,
  type AuraTransformSpec
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { portalActive: boolean; particleCount: number; time: number };
    __EVAL_READY__?: boolean;
  }
}

// ---------- deterministic rng ----------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20240611);
const rr = (a: number, b: number): number => a + (b - a) * rng();

// ---------- layout constants ----------
const CY = 2.6; // portal centre height
const RING_R = 1.75; // ring block centre radius
const DISC_R = 1.56; // energy disc radius
const PLATFORM_TOP = 0.6;

const CYAN = "#3fe6ff";
const VIOLET = "#9b5cff";

// ---------- materials ----------
const stone = material.pbr({ color: "#ffffff", roughness: 0.93, metallic: 0.02 });
const stoneDark = material.pbr({ color: "#4b4d5a", roughness: 0.95 });
const stonePlat = material.pbr({ color: "#4a4b58", roughness: 0.9 });
const groundMat = material.pbr({ color: "#171923", roughness: 1 });

// Swirling vortex disc
const vortexMat = material.custom({
  glsl: {
    vertex: `out vec2 vP;
void main() { vP = position.xy / ${DISC_R.toFixed(3)}; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec2 vP; out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
void main() {
  float r = length(vP);
  float a = atan(vP.y, vP.x);
  float t = clk;
  // twist: inner part rotates faster than the outer part
  float tw = a + 3.2 / (r + 0.35) - t * 0.9;
  vec2 q = vec2(cos(tw), sin(tw)) * (0.6 + r * 2.2);
  float n = fbm(q * 1.4 + vec2(0.0, -t * 0.25));
  float arms = 0.5 + 0.5 * sin(tw * 3.0 + n * 4.0 + r * 5.0);
  arms = pow(arms, 1.5);
  vec3 deep = vec3(0.10, 0.02, 0.38);
  vec3 vio = vec3(0.62, 0.22, 1.25);
  vec3 cya = vec3(0.10, 1.05, 1.45);
  float cmix = clamp(0.5 + 0.5 * sin(tw * 2.0 + r * 3.0 - t * 0.6) + (n - 0.5) * 0.8, 0.0, 1.0);
  vec3 col = mix(deep, mix(vio, cya, cmix), 0.25 + 0.75 * arms);
  col += cya * pow(n, 3.0) * 0.8;
  // bright core
  float core = exp(-r * r * 22.0);
  float core2 = exp(-r * 4.0);
  float pulse = 0.85 + 0.15 * sin(t * 1.3);
  col += vec3(1.0, 0.95, 1.0) * core * 3.2 * pulse + vec3(0.6, 0.9, 1.4) * core2 * 0.9;
  // bright rim near the frame
  float rim = smoothstep(0.78, 1.0, r);
  col += mix(cya, vio, 0.5 + 0.5 * sin(a * 2.0 + t)) * rim * 1.1;
  float alpha = (1.0 - smoothstep(0.97, 1.0, r)) * 0.97;
  outColor = vec4(col, alpha);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 } },
  transparent: true,
  depthWrite: false,
  side: "double"
});

// Radial glow sprite (additive), shared shader with a colour uniform pair
function glowMat(inner: string, outer: string, power: number, strength: number) {
  const c = (hex: string): string => {
    const n = parseInt(hex.slice(1), 16);
    return `vec3(${(((n >> 16) & 255) / 255).toFixed(3)}, ${(((n >> 8) & 255) / 255).toFixed(3)}, ${((n & 255) / 255).toFixed(3)})`;
  };
  return material.custom({
    glsl: {
      vertex: `out vec2 vP;
void main() { vP = position.xy; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
      fragment: `in vec2 vP; out vec4 outColor;
void main() {
  float r = length(vP) * 2.0;
  float g = pow(max(0.0, 1.0 - r), ${power.toFixed(2)});
  float a = atan(vP.y, vP.x);
  vec3 col = mix(${c(outer)}, ${c(inner)}, 0.5 + 0.5 * sin(a * 3.0 + clk * 0.7));
  float pulse = ${strength.toFixed(2)} * (0.8 + 0.2 * sin(clk * 1.1));
  outColor = vec4(col * g * pulse, 1.0);
}`
    },
    uniforms: { clk: { type: "f32", value: 0 } },
    transparent: true,
    blending: "additive",
    depthWrite: false,
    side: "double"
  });
}
const haloMat = glowMat(CYAN, VIOLET, 3.0, 0.45);
const floorGlowMat = glowMat(CYAN, VIOLET, 1.8, 0.9);

// Low drifting mist
const mistMat = material.custom({
  glsl: {
    vertex: `out vec2 vP;
void main() { vP = position.xy; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec2 vP; out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vP * 0.55;
  float n = vnoise(p * 3.0 + vec2(clk * 0.05, clk * 0.03)) * 0.6 + vnoise(p * 7.0 - vec2(clk * 0.04, 0.0)) * 0.4;
  float edge = 1.0 - smoothstep(0.25, 0.5, length(vP));
  float a = smoothstep(0.3, 0.9, n) * edge * 0.16;
  vec3 col = mix(vec3(0.28, 0.2, 0.5), vec3(0.2, 0.55, 0.7), n);
  float cyanPulse = 0.8 + 0.2 * sin(clk * 0.8);
  outColor = vec4(col * cyanPulse, a);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 } },
  transparent: true,
  depthWrite: false,
  side: "double"
});

// ---------- vortex disc geometry (flat, facing +z, radius DISC_R) ----------
function buildDisc(radius: number, rings: number, segs: number) {
  const positions = new Float32Array(((rings + 1) * (segs + 1) + 0) * 3);
  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array((rings + 1) * (segs + 1) * 2);
  const indices: number[] = [];
  for (let j = 0; j <= rings; j += 1) {
    for (let i = 0; i <= segs; i += 1) {
      const r = (j / rings) * radius;
      const a = (i / segs) * Math.PI * 2;
      const k = j * (segs + 1) + i;
      positions.set([Math.cos(a) * r, Math.sin(a) * r, 0], k * 3);
      normals.set([0, 0, 1], k * 3);
      uvs.set([0.5 + (Math.cos(a) * r) / (2 * radius), 0.5 + (Math.sin(a) * r) / (2 * radius)], k * 2);
      if (j < rings && i < segs) {
        const v = k;
        indices.push(v, v + 1, v + segs + 1, v + 1, v + segs + 2, v + segs + 1);
      }
    }
  }
  return geometry.define({
    positions,
    normals,
    indices,
    uvs,
    bounds: { min: [-radius, -radius, 0], max: [radius, radius, 0] }
  });
}
const discGeo = buildDisc(DISC_R, 14, 72);
const unitDiscGeo = buildDisc(0.5, 8, 64);

// ---------- ring blocks ----------
const BLOCKS = 24;
const ringTransforms: AuraTransformSpec[] = [];
const ringColors: string[] = [];
const tones = ["#6a6c7a", "#5a5c6b", "#777987", "#4e505e", "#656877", "#6d6a78", "#585b66"];
for (let i = 0; i < BLOCKS; i += 1) {
  const th = (i / BLOCKS) * Math.PI * 2 + Math.PI / BLOCKS;
  const rad = RING_R + rr(-0.03, 0.03);
  ringTransforms.push({
    position: [Math.cos(th) * rad, CY + Math.sin(th) * rad, rr(-0.04, 0.04)],
    rotation: [0, 0, th + rr(-0.025, 0.025)],
    scale: [0.5 + rr(-0.03, 0.06), 0.5 + rr(0.0, 0.05), 0.62 + rr(-0.06, 0.08)]
  });
  ringColors.push(tones[i % tones.length]!);
}
// Keystone-style caps on the ring
const capTransforms: AuraTransformSpec[] = [
  { position: [0, CY + RING_R + 0.38, 0], rotation: [0, 0, 0], scale: [0.62, 0.34, 0.78] },
  { position: [0, CY - RING_R - 0.38, 0], rotation: [0, 0, 0], scale: [0.7, 0.3, 0.8] }
];

// Runes on the ring face
const RUNES = 16;
const runeTransforms: AuraTransformSpec[] = [];
for (let i = 0; i < RUNES; i += 1) {
  const th = (i / RUNES) * Math.PI * 2 + 0.1;
  const tall = i % 2 === 0;
  runeTransforms.push({
    position: [Math.cos(th) * RING_R, CY + Math.sin(th) * RING_R, 0.32],
    rotation: [0, 0, th],
    scale: tall ? [0.2, 0.05, 0.02] : [0.1, 0.1, 0.02]
  });
}

// Platform runes (circle on the floor)
const FLOOR_RUNES = 20;
const floorRuneTransforms: AuraTransformSpec[] = [];
for (let i = 0; i < FLOOR_RUNES; i += 1) {
  const th = (i / FLOOR_RUNES) * Math.PI * 2;
  floorRuneTransforms.push({
    position: [Math.cos(th) * 2.9, PLATFORM_TOP + 0.012, Math.sin(th) * 2.9],
    rotation: [0, -th, 0],
    scale: i % 2 === 0 ? [0.34, 0.02, 0.1] : [0.12, 0.02, 0.12]
  });
}

// Rubble around the platform
const rubbleTransforms: AuraTransformSpec[] = [];
const rubbleColors: string[] = [];
for (let i = 0; i < 46; i += 1) {
  const a = rng() * Math.PI * 2;
  const d = rr(3.9, 11);
  const s = rr(0.12, 0.5);
  rubbleTransforms.push({
    position: [Math.cos(a) * d, s * 0.35, Math.sin(a) * d],
    rotation: [rr(-0.4, 0.4), rr(0, 3.14), rr(-0.4, 0.4)],
    scale: [s * rr(0.8, 1.6), s * rr(0.6, 1.0), s * rr(0.8, 1.4)]
  });
  rubbleColors.push(tones[Math.floor(rng() * tones.length)]!);
}

// ---------- ruined pillars ----------
interface PillarSpec {
  x: number;
  z: number;
  h: number;
  r: number;
  tilt?: number;
  cap?: boolean;
}
const pillarSpecs: PillarSpec[] = [
  { x: -4.6, z: -2.0, h: 5.2, r: 0.5, cap: true },
  { x: 5.2, z: -3.0, h: 3.4, r: 0.55 },
  { x: -6.4, z: 1.8, h: 2.1, r: 0.52 },
  { x: 3.0, z: -6.2, h: 6.2, r: 0.5, cap: true },
  { x: 6.6, z: 2.6, h: 1.3, r: 0.5 },
  { x: -2.2, z: -7.2, h: 3.0, r: 0.5 }
];
const pillarNodes = pillarSpecs.flatMap((p, i) => {
  const nodes = [
    primitives.box({ name: `pillar-base-${i}`, size: [p.r * 2.5, 0.35, p.r * 2.5], material: stoneDark, castShadow: true, receiveShadow: true })
      .position(p.x, 0.17, p.z)
      .rotate(0, 0.2 * i, 0),
    primitives.cylinder({ name: `pillar-${i}`, size: [p.r * 2, p.h, p.r * 2], material: material.pbr({ color: tones[i % tones.length]!, roughness: 0.95 }), castShadow: true, receiveShadow: true })
      .position(p.x, 0.35 + p.h / 2, p.z)
  ];
  // jagged broken top
  nodes.push(
    primitives.box({ name: `pillar-chip-${i}`, size: [p.r * 1.1, 0.35, p.r * 0.9], material: stoneDark, castShadow: true })
      .position(p.x + p.r * 0.35, 0.35 + p.h + 0.1, p.z - p.r * 0.2)
      .rotate(0.25, 0.4 * i, 0.3)
  );
  if (p.cap) {
    nodes.push(
      primitives.box({ name: `pillar-cap-${i}`, size: [p.r * 2.7, 0.35, p.r * 2.7], material: stoneDark, castShadow: true })
        .position(p.x, 0.35 + p.h + 0.17, p.z)
        .rotate(0, 0.3, 0)
    );
  }
  return nodes;
});
// a fallen column drum lying near the front
const fallen = [
  primitives.cylinder({ name: "fallen-drum", size: [1.0, 2.2, 1.0], material: material.pbr({ color: "#5d5f6d", roughness: 0.95 }), castShadow: true, receiveShadow: true })
    .position(-3.6, 0.5, 3.6)
    .rotate(0, 0.6, Math.PI / 2),
  primitives.cylinder({ name: "fallen-drum-2", size: [0.9, 1.4, 0.9], material: material.pbr({ color: "#555766", roughness: 0.95 }), castShadow: true, receiveShadow: true })
    .position(4.4, 0.45, 4.4)
    .rotate(0.2, 1.1, Math.PI / 2 - 0.1)
];

// ---------- particle pool ----------
const SPIRAL_MAX = 240;
const MOTE_MAX = 90;
const TOTAL = SPIRAL_MAX + MOTE_MAX;
const SPIRAL_RATE = 62; // per second
const MOTE_RATE = 14;

interface Particle {
  alive: boolean;
  age: number;
  life: number;
  // spiral params
  r0: number;
  th0: number;
  spin: number;
  z0: number;
  size: number;
  hue: number; // 0 cyan .. 1 violet
  // mote params
  x: number;
  z: number;
  vy: number;
  ph: number;
  swayAmp: number;
}
const spiral: Particle[] = [];
const motes: Particle[] = [];
const blank = (): Particle => ({
  alive: false, age: 0, life: 1, r0: 0, th0: 0, spin: 0, z0: 0, size: 0.05, hue: 0, x: 0, z: 0, vy: 0, ph: 0, swayAmp: 0
});
for (let i = 0; i < SPIRAL_MAX; i += 1) spiral.push(blank());
for (let i = 0; i < MOTE_MAX; i += 1) motes.push(blank());

const prng = mulberry32(777);
const pr = (a: number, b: number): number => a + (b - a) * prng();

function spawnSpiral(p: Particle, age: number): void {
  p.alive = true;
  p.age = age;
  p.life = pr(3.2, 5.2);
  p.r0 = pr(1.9, 3.1);
  p.th0 = pr(0, Math.PI * 2);
  p.spin = pr(1.6, 2.6) * (prng() < 0.12 ? -1 : 1);
  p.z0 = pr(0.5, 2.6) * (prng() < 0.78 ? 1 : -1);
  p.size = pr(0.035, 0.085);
  p.hue = prng();
}
function spawnMote(p: Particle, age: number): void {
  p.alive = true;
  p.age = age;
  p.life = pr(4.5, 8);
  const a = pr(0, Math.PI * 2);
  const d = Math.sqrt(prng()) * 3.1;
  p.x = Math.cos(a) * d;
  p.z = Math.sin(a) * d;
  p.vy = pr(0.25, 0.7);
  p.ph = pr(0, 6.28);
  p.swayAmp = pr(0.1, 0.35);
  p.size = pr(0.025, 0.06);
  p.hue = prng();
}
// prewarm so the first frame is already populated
for (const p of spiral) if (prng() < 0.85) spawnSpiral(p, pr(0, 3.5));
for (const p of motes) if (prng() < 0.7) spawnMote(p, pr(0, 5));

const matrices = new Float32Array(TOTAL * 16);
const rgba = new Float32Array(TOTAL * 4);
for (let i = 0; i < TOTAL; i += 1) matrices[i * 16 + 15] = 1;
const initialParticles: AuraTransformSpec[] = Array.from({ length: TOTAL }, () => ({ position: [0, -50, 0], scale: [0.0001, 0.0001, 0.0001] }));

let spiralAcc = 0;
let moteAcc = 0;

function writeInstance(idx: number, x: number, y: number, z: number, s: number, r: number, g: number, b: number, a: number): void {
  const o = idx * 16;
  matrices[o] = s;
  matrices[o + 5] = s;
  matrices[o + 10] = s;
  matrices[o + 12] = x;
  matrices[o + 13] = y;
  matrices[o + 14] = z;
  const c = idx * 4;
  rgba[c] = r;
  rgba[c + 1] = g;
  rgba[c + 2] = b;
  rgba[c + 3] = a;
}

function stepParticles(dt: number, time: number): number {
  let live = 0;
  spiralAcc += SPIRAL_RATE * dt;
  moteAcc += MOTE_RATE * dt;
  for (let i = 0; i < SPIRAL_MAX; i += 1) {
    const p = spiral[i]!;
    if (!p.alive && spiralAcc >= 1) {
      spiralAcc -= 1;
      spawnSpiral(p, 0);
    }
    if (p.alive) {
      p.age += dt;
      if (p.age >= p.life) p.alive = false;
    }
    if (!p.alive) {
      writeInstance(i, 0, -50, 0, 0.0001, 0, 0, 0, 1);
      continue;
    }
    live += 1;
    const u = p.age / p.life; // 0..1
    const k = Math.pow(1 - u, 1.35); // radius shrinks into the portal
    const r = p.r0 * k + 0.05;
    const th = p.th0 + p.spin * (u * 2.4 + u * u * 2.2) + time * 0.1;
    const x = Math.cos(th) * r;
    let y = CY + Math.sin(th) * r * 0.78;
    const z = p.z0 * k * k;
    if (y < PLATFORM_TOP + 0.12) y = PLATFORM_TOP + 0.12 + (PLATFORM_TOP + 0.12 - y) * 0.0;
    const fadeIn = Math.min(1, u / 0.12);
    const fadeOut = Math.min(1, (1 - u) / 0.14);
    const env = Math.max(0, Math.min(fadeIn, fadeOut));
    const s = p.size * env * (1 + (1 - u) * 0.3);
    const heat = 1 + u * 1.6;
    const cr = (0.2 + p.hue * 0.65) * heat;
    const cg = (0.95 - p.hue * 0.65) * heat;
    const cb = 1.5 * heat;
    writeInstance(i, x, y, z, s, cr, cg, cb, 1);
  }
  for (let i = 0; i < MOTE_MAX; i += 1) {
    const idx = SPIRAL_MAX + i;
    const p = motes[i]!;
    if (!p.alive && moteAcc >= 1) {
      moteAcc -= 1;
      spawnMote(p, 0);
    }
    if (p.alive) {
      p.age += dt;
      if (p.age >= p.life) p.alive = false;
    }
    if (!p.alive) {
      writeInstance(idx, 0, -50, 0, 0.0001, 0, 0, 0, 1);
      continue;
    }
    live += 1;
    const u = p.age / p.life;
    const y = PLATFORM_TOP + 0.05 + p.age * p.vy * (1 + 0.15 * u);
    const sway = p.swayAmp * Math.sin(p.age * 0.9 + p.ph);
    const x = p.x * (1 - 0.25 * u) + sway;
    const z = p.z * (1 - 0.25 * u) + p.swayAmp * Math.cos(p.age * 0.7 + p.ph);
    const env = Math.min(1, u / 0.15) * Math.min(1, (1 - u) / 0.5);
    const tw = 0.75 + 0.25 * Math.sin(time * 5 + p.ph * 3);
    const s = p.size * (0.4 + 0.6 * env);
    const b = env * tw * 1.9;
    writeInstance(idx, x, y, z, s, (0.25 + p.hue * 0.55) * b, (0.9 - p.hue * 0.55) * b, 1.3 * b, 1);
  }
  return live;
}

// ---------- scene ----------
const spiralNode = instances.sphere({
  name: "particles",
  transforms: initialParticles,
  material: material.basic({ color: "#ffffff", toneMapped: false }),
  castShadow: false
}).runtime({ id: "particles", mutable: true });

const ringNode = instances.box({
  name: "ring-blocks",
  transforms: ringTransforms,
  colors: ringColors,
  material: stone,
  castShadow: true,
  receiveShadow: true
});

const app = createAuraApp("#app", {
  scene: scene({ background: "#0a0a1a" })
    .add(sky.gradient({ zenith: "#04050d", horizon: "#34203f", ground: "#0c0c18", exponent: 0.45, horizonGlow: 0.4 }))
    .add(environments.neutral({ intensity: 0.22, background: false }))
    .add(effects.fog({ color: "#1b1631", density: 0.028 }))
    // dusk lights: cold moon-ish key and a warm afterglow rim from behind
    .add(lights.directional({ name: "dusk-key", position: [-6, 8, 7], target: [0, 1.5, 0], intensity: 0.85, color: "#8d93d8", shadow: true }))
    .add(lights.directional({ name: "afterglow", position: [7, 2.4, -9], target: [0, 1.8, 0], intensity: 1.1, color: "#ff7a58" }))
    // portal light, pulsed per frame
    .add(lights.point({ name: "portal-cyan", position: [0, CY, 1.9], intensity: 34, color: "#3fe6ff", distance: 15, decay: 2, shadow: false }).runtime({ id: "lightCyan", mutable: true }))
    .add(lights.point({ name: "portal-violet", position: [0, CY + 0.2, -1.9], intensity: 30, color: "#9b5cff", distance: 15, decay: 2, shadow: false }).runtime({ id: "lightViolet", mutable: true }))
    .add(lights.point({ name: "portal-floor", position: [0, PLATFORM_TOP + 0.9, 1.3], intensity: 18, color: "#6a8cff", distance: 9, decay: 2, shadow: false }).runtime({ id: "lightFloor", mutable: true }))
    // ground and platform
    .add(primitives.plane({ name: "ground", size: [60, 1, 60], material: groundMat, receiveShadow: true }))
    .add(primitives.cylinder({ name: "platform-lower", size: [8.6, 0.32, 8.6], material: stonePlat, castShadow: true, receiveShadow: true }).position(0, 0.16, 0))
    .add(primitives.cylinder({ name: "platform-upper", size: [7.2, 0.28, 7.2], material: material.pbr({ color: "#555664", roughness: 0.85 }), castShadow: true, receiveShadow: true }).position(0, 0.46, 0))
    // portal base feet
    .add(primitives.box({ name: "foot-l", size: [0.9, 0.4, 1.0], material: stoneDark, castShadow: true, receiveShadow: true }).position(-0.65, PLATFORM_TOP + 0.2, 0).rotate(0, 0.05, 0))
    .add(primitives.box({ name: "foot-r", size: [0.9, 0.4, 1.0], material: stoneDark, castShadow: true, receiveShadow: true }).position(0.65, PLATFORM_TOP + 0.2, 0).rotate(0, -0.04, 0))
    .add(ringNode)
    .add(instances.box({ name: "ring-caps", transforms: capTransforms, material: stoneDark, castShadow: true }))
    .add(
      instances.box({
        name: "ring-runes",
        transforms: runeTransforms,
        material: material.emissive({ color: "#bff7ff", emissive: CYAN, emissiveIntensity: 3 })
      }).runtime({ id: "ringRunes", mutable: true })
    )
    .add(
      instances.box({
        name: "floor-runes",
        transforms: floorRuneTransforms,
        material: material.emissive({ color: "#d3c2ff", emissive: VIOLET, emissiveIntensity: 2.4 })
      }).runtime({ id: "floorRunes", mutable: true })
    )
    // energy disc, inner torus rim, halo
    .add(geometry.custom(discGeo, { name: "vortex", material: vortexMat }).position(0, CY, 0.02).runtime({ id: "vortex", mutable: true }))
    .add(
      primitives.torus({
        name: "inner-rim",
        size: [(DISC_R * 2 + 0.02) / 0.95, (DISC_R * 2 + 0.02) / 0.95, 0.25],
        params: { tube: 0.02 },
        material: material.emissive({ color: "#8fe9ff", emissive: CYAN, emissiveIntensity: 2.2 })
      }).position(0, CY, 0.02).runtime({ id: "innerRim", mutable: true })
    )
    .add(geometry.custom(unitDiscGeo, { name: "halo", material: haloMat }).scale(9.5).position(0, CY, -0.35).runtime({ id: "halo", mutable: true }))
    .add(geometry.custom(unitDiscGeo, { name: "floor-glow", material: floorGlowMat }).scale(9).rotate(-Math.PI / 2, 0, 0).position(0, PLATFORM_TOP + 0.02, 0.4).runtime({ id: "floorGlow", mutable: true }))
    .add(geometry.custom(unitDiscGeo, { name: "mist", material: mistMat }).scale(30).rotate(-Math.PI / 2, 0, 0).position(0, 0.95, 0).runtime({ id: "mist", mutable: true }))
    .add(
      instances.box({ name: "rubble", transforms: rubbleTransforms, colors: rubbleColors, material: stone, castShadow: true, receiveShadow: true })
    )
    .addMany(pillarNodes)
    .addMany(fallen)
    .add(spiralNode)
    .add(effects.bloom({ intensity: 0.7, threshold: 0.85, radius: 0.6 }))
    .camera(camera.perspective({ position: [0, 3.2, 10], target: [0, 2.3, 0], fov: 42, near: 0.1, far: 120 })),
});

// ---------- per-frame ----------
let time = 0;
let frames = 0;
let portalActive = true;
window.__TASK_STATE__ = { portalActive: true, particleCount: 0, time: 0 };

// ---------- open / close button (DOM, outside the canvas) ----------
const PORTAL_PARTS = ["vortex", "innerRim", "halo", "floorGlow", "particles"];
function setPortalActive(active: boolean): void {
  portalActive = active;
  for (const id of PORTAL_PARTS) app.nodes.require(id).setVisible(active);
  if (active) {
    // restart with a populated portal
    for (const p of spiral) {
      p.alive = false;
      if (prng() < 0.85) spawnSpiral(p, pr(0, 3.5));
    }
    for (const p of motes) {
      p.alive = false;
      if (prng() < 0.7) spawnMote(p, pr(0, 5));
    }
    spiralAcc = 0;
    moteAcc = 0;
  } else {
    for (const p of spiral) p.alive = false;
    for (const p of motes) p.alive = false;
  }
  toggleButton.textContent = active ? "Close portal" : "Open portal";
  if (window.__TASK_STATE__) {
    window.__TASK_STATE__ = { portalActive: active, particleCount: 0, time };
  }
}
const toggleButton = document.createElement("button");
toggleButton.id = "portal-toggle";
toggleButton.type = "button";
toggleButton.textContent = "Close portal";
toggleButton.style.cssText = "display:block;margin:8px 0 0 8px;padding:6px 14px;font:inherit;cursor:pointer;";
toggleButton.addEventListener("click", () => setPortalActive(!portalActive));
document.body.appendChild(toggleButton);

app.onFrame((f) => {
  const dt = Math.min(f.dt, 0.05);
  time += dt;

  // gentle camera sway / orbit
  const az = 0.32 * Math.sin(time * 0.17) + 0.05;
  const dist = 10.2 + 0.5 * Math.sin(time * 0.11);
  const camY = 3.1 + 0.3 * Math.sin(time * 0.23);
  app.camera?.setPose({
    position: [Math.sin(az) * dist, camY, Math.cos(az) * dist],
    target: [0, 2.2 + 0.05 * Math.sin(time * 0.3), 0],
    fov: 42
  }, { cut: true });

  // slow light pulse
  const pulse = 0.5 + 0.5 * Math.sin(time * 1.1);
  const pulse2 = 0.5 + 0.5 * Math.sin(time * 0.9 + 2.0);
  const on = portalActive ? 1 : 0;
  app.nodes.require("lightCyan").setLight?.({ intensity: on * (8 + 8 * pulse) });
  app.nodes.require("lightViolet").setLight?.({ intensity: on * (7 + 8 * pulse2) });
  app.nodes.require("lightFloor").setLight?.({ intensity: on * (6 + 7 * pulse) });

  // shader clocks
  for (const id of ["vortex", "halo", "floorGlow", "mist"]) app.nodes.require(id).setUniform?.("clk", time);

  // rune glow (dim, not off, while the portal is closed)
  app.nodes.require("ringRunes").setEmissive?.(CYAN, portalActive ? 2.2 + 2.2 * pulse : 0.15);
  app.nodes.require("floorRunes").setEmissive?.(VIOLET, portalActive ? 1.6 + 2.0 * pulse2 : 0.1);

  // particles
  let live = 0;
  if (portalActive) {
    live = stepParticles(dt, time);
    app.nodes.require("particles").setInstanceMatrices(matrices, TOTAL, rgba);
  }

  window.__TASK_STATE__ = { portalActive, particleCount: live, time };

  frames += 1;
  if (frames === 2) {
    requestAnimationFrame(() => {
      window.__EVAL_READY__ = true;
    });
  }
});

void app.ready();
