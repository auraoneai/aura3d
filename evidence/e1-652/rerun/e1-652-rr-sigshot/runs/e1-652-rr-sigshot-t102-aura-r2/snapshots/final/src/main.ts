import {
  camera,
  createAuraApp,
  effects,
  environments,
  instances,
  lights,
  material,
  primitives,
  scene,
  sky,
  type AuraTransformSpec
} from "@aura3d/engine";

// Look brief: dusk in an ancient ruin. Palette: deep indigo shadows, dusty violet haze, cyan + violet portal
// energy against weathered grey stone, a faint warm horizon. Mood: quiet, charged, mysterious.

declare global {
  interface Window {
    __EVAL_READY__?: boolean;
    __TASK_STATE__?: { portalActive: boolean; particleCount: number; time: number };
  }
}

// ---------- deterministic rng ----------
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
const rand = rng(20240611);
const range = (a: number, b: number): number => a + (b - a) * rand();

// ---------- layout constants ----------
const CY = 2.75; // portal centre height
const RING_R = 2.0; // ring centre-line radius
const PLATFORM_TOP = 0.6;

// ---------- materials ----------
const stone = material.pbr({ color: "#ffffff", roughness: 0.92, metallic: 0 });
const darkStone = material.pbr({ color: "#4b4854", roughness: 0.95 });
const groundMat = material.pbr({ color: "#2b2833", roughness: 0.96 });
const platformMat = material.pbr({ color: "#5a5662", roughness: 0.9 });
const glowMat = material.emissive({ color: "#6fe8ff", emissive: "#6fe8ff", emissiveIntensity: 3 });
const particleMat = material.emissive({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 1.4 });

// swirling energy disc
const vortex = material.custom({
  glsl: {
    vertex: `out vec3 vP;
void main() { vP = position; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec3 vP; out vec4 outColor;
uniform float clk;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 p = vP.xy;
  float r = length(p);
  float a = atan(p.y, p.x);
  // twist grows toward the centre: logarithmic spiral arms
  float tw = a * 3.0 + 4.0 * log(r + 0.06) - clk * 1.6;
  float arms = 0.5 + 0.5 * sin(tw);
  float arms2 = 0.5 + 0.5 * sin(a * 5.0 - 7.0 * r + clk * 2.3);
  float n = noise(vec2(cos(a + clk * 0.4 - r * 3.0), sin(a + clk * 0.4 - r * 3.0)) * 2.5 + r * 4.0 - clk * 0.8);
  float swirl = clamp(arms * 0.65 + arms2 * 0.25 + n * 0.35, 0.0, 1.2);
  vec3 deep = vec3(0.10, 0.03, 0.30);
  vec3 violet = vec3(0.55, 0.20, 1.00);
  vec3 cyan = vec3(0.10, 0.85, 1.00);
  vec3 col = mix(deep, violet, smoothstep(0.1, 0.55, swirl));
  col = mix(col, cyan, smoothstep(0.5, 1.0, swirl) * (0.5 + 0.5 * smoothstep(0.9, 0.2, r)));
  // bright core
  float core = exp(-r * r * 14.0);
  float pulse = 0.85 + 0.15 * sin(clk * 1.7);
  col += vec3(0.85, 0.95, 1.0) * core * 2.2 * pulse;
  col += cyan * exp(-r * 4.0) * 0.5;
  // rim glow and soft edge
  float rim = smoothstep(0.78, 0.98, r);
  col += mix(violet, cyan, 0.5 + 0.5 * sin(a * 2.0 + clk)) * rim * 0.9;
  float edge = 1.0 - smoothstep(0.97, 1.0, r);
  col *= edge;
  outColor = vec4(col * 1.25, 1.0);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 } },
  side: "double",
  toneMapped: false,
  fog: false
});

// ---------- ring built of stone blocks ----------
const BLOCKS = 14;
const ringBlocks: AuraTransformSpec[] = [];
const ringColors: string[] = [];
const runes: AuraTransformSpec[] = [];
const stoneTones = ["#8a8576", "#767282", "#948d80", "#686572", "#807a88"];
for (let i = 0; i < BLOCKS; i += 1) {
  const a = (i / BLOCKS) * Math.PI * 2 + 0.1;
  const w = 0.88 + range(-0.04, 0.04);
  const th = 0.46 + range(-0.04, 0.07);
  const dp = 0.74 + range(-0.06, 0.1);
  const rr = RING_R + range(-0.03, 0.03);
  ringBlocks.push({
    position: [Math.cos(a) * rr, CY + Math.sin(a) * rr, range(-0.04, 0.04)],
    rotation: [range(-0.03, 0.03), range(-0.04, 0.04), a + Math.PI / 2 + range(-0.02, 0.02)],
    scale: [w, th, dp]
  });
  ringColors.push(stoneTones[i % stoneTones.length]!);
  if (i % 2 === 0) {
    const rrr = RING_R + 0.02;
    runes.push({
      position: [Math.cos(a) * rrr, CY + Math.sin(a) * rrr, dp / 2 + 0.01],
      rotation: [0, 0, a + Math.PI / 2],
      scale: [0.34, 0.07, 0.03]
    });
    runes.push({
      position: [Math.cos(a) * (rrr + 0.01), CY + Math.sin(a) * (rrr + 0.01), dp / 2 + 0.012],
      rotation: [0, 0, a],
      scale: [0.26, 0.06, 0.03]
    });
  }
}
const runeColors = runes.map((_, i) => (i % 4 < 2 ? "#7defff" : "#b58cff"));

// ---------- ruined pillars and rubble ----------
interface PillarSpec { x: number; z: number; h: number; d: number; lean: number; cap: boolean }
const pillarSpecs: PillarSpec[] = [
  { x: -5.2, z: -1.8, h: 4.2, d: 0.9, lean: 0.0, cap: true },
  { x: 5.6, z: -2.4, h: 2.6, d: 0.9, lean: 0.04, cap: false },
  { x: -3.4, z: -5.2, h: 5.2, d: 1.0, lean: -0.02, cap: true },
  { x: 3.8, z: -5.6, h: 3.2, d: 0.95, lean: 0.03, cap: false },
  { x: -7.4, z: 1.6, h: 1.4, d: 0.9, lean: 0.0, cap: false },
  { x: 7.2, z: 1.2, h: 3.6, d: 0.9, lean: -0.03, cap: true }
];
const pillarNodes = pillarSpecs.flatMap((p, i) => {
  const nodes = [
    primitives.cylinder({ name: `pillar-${i}`, size: [p.d, p.h, p.d], material: darkStone, castShadow: true, receiveShadow: true })
      .position(p.x, p.h / 2, p.z).rotation(0, i, p.lean),
    primitives.cylinder({ name: `pillar-base-${i}`, size: [p.d * 1.3, 0.3, p.d * 1.3], material: platformMat, castShadow: true, receiveShadow: true })
      .position(p.x, 0.15, p.z)
  ];
  if (p.cap) {
    nodes.push(
      primitives.box({ name: `capital-${i}`, size: [p.d * 1.45, 0.35, p.d * 1.45], material: platformMat, castShadow: true, receiveShadow: true })
        .position(p.x + p.lean * p.h, p.h + 0.15, p.z).rotation(0, 0.3 + i, p.lean)
    );
  } else {
    // jagged broken top
    nodes.push(
      primitives.box({ name: `broken-${i}`, size: [p.d * 0.55, 0.4, p.d * 0.5], material: darkStone, castShadow: true })
        .position(p.x + p.lean * p.h + 0.12, p.h + 0.12, p.z).rotation(0.2, i, 0.35)
    );
  }
  return nodes;
});

const rubble: AuraTransformSpec[] = [];
const rubbleColors: string[] = [];
for (let i = 0; i < 26; i += 1) {
  const ang = range(0, Math.PI * 2);
  const dist = range(4.6, 9.5);
  const s = range(0.18, 0.6);
  rubble.push({
    position: [Math.cos(ang) * dist, s * 0.35, Math.sin(ang) * dist - 1],
    rotation: [range(-0.4, 0.4), range(0, 3), range(-0.4, 0.4)],
    scale: [s * range(0.9, 1.6), s * 0.7, s * range(0.8, 1.3)]
  });
  rubbleColors.push(stoneTones[i % stoneTones.length]!);
}

// ---------- particles (CPU simulated, drawn as instanced emissive spheres) ----------
const SPIRAL_N = 240;
const MOTE_N = 70;
interface Spiral { r0: number; a0: number; z0: number; spin: number; life: number; age: number; size: number; hue: number }
interface Mote { x: number; z: number; v: number; sway: number; ph: number; life: number; age: number; size: number }

const spiralColorsBase = ["#5ff0ff", "#9a6bff", "#c8f6ff", "#7b8cff"];
const spirals: Spiral[] = [];
const spawnSpiral = (s: Spiral, delay: number): void => {
  s.r0 = range(1.9, 4.6);
  s.a0 = range(0, Math.PI * 2);
  s.z0 = range(-2.6, 3.2);
  s.spin = range(2.2, 4.4) * (rand() < 0.88 ? 1 : -1);
  s.life = range(2.8, 5.2);
  s.age = -delay;
  s.size = range(0.05, 0.12);
  s.hue = Math.floor(rand() * spiralColorsBase.length);
};
for (let i = 0; i < SPIRAL_N; i += 1) {
  const s: Spiral = { r0: 0, a0: 0, z0: 0, spin: 0, life: 1, age: 0, size: 0, hue: 0 };
  spawnSpiral(s, 0);
  s.age = range(0, s.life); // stagger initial state
  spirals.push(s);
}
const spiralColors = spirals.map((s) => spiralColorsBase[s.hue]!);

const moteColorsBase = ["#a9f4ff", "#c9a8ff", "#ffd7a0"];
const motes: Mote[] = [];
const spawnMote = (m: Mote): void => {
  const a = range(0, Math.PI * 2);
  const d = Math.sqrt(rand()) * 3.5;
  m.x = Math.cos(a) * d;
  m.z = Math.sin(a) * d;
  m.v = range(0.28, 0.7);
  m.sway = range(0.1, 0.35);
  m.ph = range(0, 6.28);
  m.life = range(4, 7.5);
  m.age = -range(0, 1.2);
  m.size = range(0.035, 0.08);
};
for (let i = 0; i < MOTE_N; i += 1) {
  const m: Mote = { x: 0, z: 0, v: 0, sway: 0, ph: 0, life: 1, age: 0, size: 0 };
  spawnMote(m);
  m.age = range(0, m.life);
  motes.push(m);
}
const moteColors = motes.map((_, i) => moteColorsBase[i % moteColorsBase.length]!);

const HIDDEN: AuraTransformSpec = { position: [0, -50, 0], scale: 0.0001 };
const spiralT: AuraTransformSpec[] = spirals.map(() => HIDDEN);
const moteT: AuraTransformSpec[] = motes.map(() => HIDDEN);

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function stepParticles(dt: number, time: number): number {
  let live = 0;
  for (let i = 0; i < SPIRAL_N; i += 1) {
    const s = spirals[i]!;
    s.age += dt;
    if (s.age >= s.life) spawnSpiral(s, range(0, 0.6));
    if (s.age < 0) { spiralT[i] = HIDDEN; continue; }
    const u = s.age / s.life;
    const inv = 1 - u;
    const r = s.r0 * Math.pow(inv, 1.25) + 0.05;
    const ang = s.a0 + s.spin * (1 - inv * inv) * 2.0 + time * 0.25;
    const z = s.z0 * inv * inv;
    const fade = smooth(0, 0.12, u) * (1 - smooth(0.88, 1, u));
    const sc = s.size * fade * (0.6 + 0.8 * inv);
    spiralT[i] = { position: [Math.cos(ang) * r, CY + Math.sin(ang) * r, z], scale: Math.max(sc, 0.0001) };
    live += 1;
  }
  for (let i = 0; i < MOTE_N; i += 1) {
    const m = motes[i]!;
    m.age += dt;
    if (m.age >= m.life) spawnMote(m);
    if (m.age < 0) { moteT[i] = HIDDEN; continue; }
    const u = m.age / m.life;
    const y = PLATFORM_TOP + 0.05 + m.v * m.age;
    const x = m.x + Math.sin(time * 0.7 + m.ph) * m.sway * (0.4 + u);
    const z = m.z + Math.cos(time * 0.55 + m.ph) * m.sway * (0.4 + u);
    const fade = smooth(0, 0.1, u) * (1 - smooth(0.55, 1, u));
    const tw = 0.75 + 0.25 * Math.sin(time * 3 + m.ph * 3);
    moteT[i] = { position: [x, y, z], scale: Math.max(m.size * fade * tw, 0.0001) };
    live += 1;
  }
  return live;
}

// ---------- scene ----------
const baseScene = scene({ background: "#0b0818" })
    .add(sky.gradient({ zenith: "#0d0a22", horizon: "#6b3f6e", ground: "#0a0812" }))
    .add(environments.neutral({ intensity: 0.28, background: false }))
    .add(lights.hemisphere({ skyColor: "#4a3d86", groundColor: "#14101e", intensity: 0.35 }))
    .add(lights.directional({ name: "moon", position: [-6, 10, 6], target: [0, 1.5, 0], intensity: 1.5, color: "#9db0ff", shadow: true }))
    .add(lights.directional({ name: "dusk-rim", position: [7, 3, -9], target: [0, 2, 0], intensity: 0.8, color: "#ff8c6b", shadow: false }))
    .add(lights.point({ name: "cyan-front", position: [0, CY, 2.2], intensity: 40, color: "#46e6ff", distance: 16, decay: 2, shadow: false }).runtime({ id: "cyanFront", mutable: true }))
    .add(lights.point({ name: "violet-back", position: [0, CY, -2.2], intensity: 36, color: "#9a5cff", distance: 16, decay: 2, shadow: false }).runtime({ id: "violetBack", mutable: true }))
    .add(lights.point({ name: "floor-glow", position: [0, 1.1, 1.6], intensity: 22, color: "#6a8cff", distance: 10, decay: 2, shadow: false }).runtime({ id: "floorGlow", mutable: true }))
    .add(primitives.plane({ name: "ground", size: [60, 1, 60], material: groundMat, receiveShadow: true }))
    // platform: wide step, narrower step, plinth
    .add(primitives.cylinder({ name: "platform-lower", size: [9.2, 0.36, 9.2], material: platformMat, castShadow: true, receiveShadow: true }).position(0, 0.18, 0))
    .add(primitives.cylinder({ name: "platform-upper", size: [7.4, 0.28, 7.4], material: platformMat, castShadow: true, receiveShadow: true }).position(0, 0.46, 0))
    .add(primitives.box({ name: "plinth", size: [2.9, 0.6, 1.3], material: darkStone, castShadow: true, receiveShadow: true }).position(0, PLATFORM_TOP + 0.3, 0))
    // ring
    .add(instances.box({ name: "ring-blocks", transforms: ringBlocks, colors: ringColors, material: stone, castShadow: true, receiveShadow: true }))
    .add(instances.box({ name: "runes", transforms: runes, colors: runeColors, material: glowMat }))
    .add(primitives.torus({ name: "inner-rim", size: 3.5, material: glowMat, params: { tube: 0.012 } }).position(0, CY, 0))
    // portal disc
    .add(primitives.circle({ name: "vortex", size: 1.78, material: vortex }).position(0, CY, 0).runtime({ id: "vortex", mutable: true }))
    .add(instances.box({ name: "rubble", transforms: rubble, colors: rubbleColors, material: stone, castShadow: true, receiveShadow: true }))
    .add(instances.sphere({ name: "spiral", transforms: spiralT, colors: spiralColors, material: particleMat }).runtime({ id: "spiral", mutable: true }))
    .add(instances.sphere({ name: "motes", transforms: moteT, colors: moteColors, material: particleMat }).runtime({ id: "motes", mutable: true }))
    .add(effects.fog({ mode: "exp2", color: "#2a1f45", density: 0.032 }))
    .add(effects.bloom({ intensity: 0.8, threshold: 0.85, radius: 0.7 }))
    .camera(camera.perspective({ position: [0, 3.4, 10.5], target: [0, 2.3, 0], fov: 42 }));
const fullScene = pillarNodes.reduce((s, n) => s.add(n), baseScene);
const app = createAuraApp("#app", { scene: fullScene });

window.__TASK_STATE__ = { portalActive: true, particleCount: 0, time: 0 };

// ---------- open / close control (DOM, outside the canvas) ----------
let portalActive = true;
const toggle = document.createElement("button");
toggle.id = "portal-toggle";
toggle.type = "button";
toggle.textContent = "Close portal";
toggle.style.cssText = "display:block;margin:8px 0;padding:6px 14px;font:inherit;cursor:pointer;";
document.body.appendChild(toggle);
const applyPortalVisibility = (): void => {
  app.nodes.require("vortex").setVisible(portalActive);
  app.nodes.require("spiral").setVisible(portalActive);
  app.nodes.require("motes").setVisible(portalActive);
  toggle.textContent = portalActive ? "Close portal" : "Open portal";
};
toggle.addEventListener("click", () => {
  portalActive = !portalActive;
  applyPortalVisibility();
  if (window.__TASK_STATE__) {
    window.__TASK_STATE__.portalActive = portalActive;
    if (!portalActive) window.__TASK_STATE__.particleCount = 0;
  }
});

let first = true;
app.onFrame((f) => {
  const t = f.time;
  const dt = Math.min(f.dt, 0.05);
  let live = 0;
  if (portalActive) {
    live = stepParticles(dt, t);
    app.nodes.require("spiral").setInstances(spiralT, spiralColors);
    app.nodes.require("motes").setInstances(moteT, moteColors);
    app.nodes.require("vortex").setUniform?.("clk", t);
  }

  // slow pulse of portal light on stones and platform (dark when closed)
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.1);
  const k = portalActive ? 1 : 0;
  app.nodes.require("cyanFront").setLight?.({ intensity: k * (9 + 14 * pulse) });
  app.nodes.require("violetBack").setLight?.({ intensity: k * (16 + 16 * (1 - pulse)) });
  app.nodes.require("floorGlow").setLight?.({ intensity: k * (8 + 12 * pulse) });

  // gentle orbit sway
  const az = 0.5 * Math.sin(t * 0.17);
  const dist = 10.5 + 0.5 * Math.sin(t * 0.11);
  app.camera?.setPose(
    { position: [Math.sin(az) * dist, 3.3 + 0.35 * Math.sin(t * 0.23), Math.cos(az) * dist], target: [0, 2.3, 0], fov: 42 },
    { cut: true }
  );

  window.__TASK_STATE__ = { portalActive, particleCount: live, time: t };
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
