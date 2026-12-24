import {
  camera, createAuraApp, effects, environments, instances, lights, material, primitives, scene,
  type AuraTransformSpec
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { portalActive: boolean; particleCount: number; time: number };
    __EVAL_READY__?: boolean;
  }
}

// ---------- deterministic RNG ----------
let seed = 1337;
const rnd = (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const rr = (a: number, b: number): number => a + (b - a) * rnd();

// ---------- layout ----------
const CY = 3.1; // portal centre height
const RING_R = 2.3; // ring block centre radius
const DISC_R = 2.0; // energy disc radius
const PLATFORM_TOP = 0.55;

const stone = material.pbr({ color: "#5d5a63", roughness: 0.93, metallic: 0.02 });
const darkStone = material.pbr({ color: "#3f3d47", roughness: 0.96 });
const mossStone = material.pbr({ color: "#4a5048", roughness: 0.97 });

// ---------- vortex disc shader ----------
const vortex = material.custom({
  glsl: {
    vertex: `out vec3 vP;
void main() { vP = position; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec3 vP; out vec4 outColor;
uniform float clk;
uniform float pulse;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  vec2 p = vP.xz * 2.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float tw = 5.0 / (r * 4.0 + 0.6);
  float sa = a + tw - clk * 0.9;
  float arms = 0.5 + 0.5 * sin(sa * 3.0 + noise(vec2(sa * 1.3, r * 4.0 - clk * 0.6)) * 3.0);
  float arms2 = 0.5 + 0.5 * sin(sa * 5.0 - clk * 0.5 + r * 8.0);
  float n = noise(vec2(cos(sa), sin(sa)) * (2.0 + r * 4.0) + vec2(clk * 0.3, -clk * 0.2));
  float streak = clamp(arms * 0.7 + arms2 * 0.25 + n * 0.35, 0.0, 1.2);
  vec3 cyan = vec3(0.05, 0.85, 1.0);
  vec3 violet = vec3(0.55, 0.15, 1.0);
  vec3 deep = vec3(0.06, 0.03, 0.25);
  vec3 col = mix(deep, mix(violet, cyan, smoothstep(0.2, 0.9, streak + 0.15 * sin(clk * 0.7 + r * 3.0))), smoothstep(0.0, 0.7, streak));
  col *= 0.9 + 0.5 * streak;
  // bright core
  float core = exp(-r * r * 22.0);
  float halo = exp(-r * r * 4.0);
  col += vec3(0.8, 0.95, 1.0) * core * (2.2 + 0.8 * pulse);
  col += vec3(0.3, 0.6, 1.0) * halo * 0.3;
  // bright rim feeding into the frame
  float rim = smoothstep(0.78, 1.0, r);
  col += mix(cyan, violet, 0.5 + 0.5 * sin(a * 2.0 + clk)) * rim * (1.4 + 0.5 * pulse);
  col *= 0.85 + 0.25 * pulse;
  outColor = vec4(col, 1.0);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 }, pulse: { type: "f32", value: 0 } },
  toneMapped: false,
  side: "double"
});

// ---------- scene ----------
const root = scene({ background: "#0a0716" });

root.add(environments.neutral({ intensity: 0.22, background: false }));
root.add(lights.hemisphere({ name: "dusk-sky", skyColor: "#5b4a9a", groundColor: "#1a1226", intensity: 0.55 }));
root.add(lights.directional({
  name: "dusk-sun", position: [-14, 5, -9], target: [0, 1.5, 0], intensity: 1.5, color: "#ff9a6a", shadow: true
}));
root.add(lights.directional({ name: "moon-fill", position: [10, 12, 8], target: [0, 1, 0], intensity: 0.4, color: "#7f8fe8", shadow: false }));
root.add(lights.point({ name: "pl-front", position: [0, CY, 2.6], intensity: 55, color: "#38d8ff", distance: 22, decay: 2, shadow: false }).runtime({ id: "pl-front", mutable: true }));
root.add(lights.point({ name: "pl-back", position: [0, CY, -2.6], intensity: 40, color: "#9a4dff", distance: 20, decay: 2, shadow: false }).runtime({ id: "pl-back", mutable: true }));
root.add(lights.point({ name: "pl-low", position: [0, 0.9, 1.8], intensity: 30, color: "#6a6dff", distance: 14, decay: 2, shadow: false }).runtime({ id: "pl-low", mutable: true }));

// ground + platform
root.add(primitives.plane({ name: "ground", size: [90, 1, 90], material: material.pbr({ color: "#262332", roughness: 1 }) }));
root.add(primitives.cylinder({ name: "step", size: [12.4, 0.28, 12.4], material: darkStone }).position(0, 0.14, 0));
root.add(primitives.cylinder({ name: "platform", size: [10, PLATFORM_TOP, 10], material: stone }).position(0, PLATFORM_TOP / 2 + 0.0, 0));
// rune circle on platform
root.add(primitives.ring({ name: "rune-ring", size: [8.2, 1, 8.2], material: material.pbr({ color: "#222", emissive: "#3a7bff", emissiveIntensity: 1.2, roughness: 0.6 }) })
  .position(0, PLATFORM_TOP + 0.01, 0).rotate(-Math.PI / 2, 0, 0).runtime({ id: "rune-ring" }));

// portal ring: stone blocks
const ringBlocks: AuraTransformSpec[] = [];
const runeBlocks: AuraTransformSpec[] = [];
const NB = 18;
for (let i = 0; i < NB; i += 1) {
  const a = (i / NB) * Math.PI * 2;
  const wobble = rr(-0.05, 0.05);
  ringBlocks.push({
    position: [Math.cos(a) * RING_R, CY + Math.sin(a) * RING_R, wobble],
    rotation: [0, 0, a],
    scale: [0.62 + rr(-0.05, 0.1), 0.78, 0.95 + rr(-0.05, 0.1)]
  });
  runeBlocks.push({
    position: [Math.cos(a) * RING_R, CY + Math.sin(a) * RING_R, 0.5],
    rotation: [0, 0, a],
    scale: [0.08, 0.34, 0.04]
  });
  runeBlocks.push({
    position: [Math.cos(a) * RING_R, CY + Math.sin(a) * RING_R, -0.5],
    rotation: [0, 0, a],
    scale: [0.08, 0.34, 0.04]
  });
}
root.add(instances.box({ name: "ring-blocks", transforms: ringBlocks, material: stone }));
root.add(instances.box({ name: "ring-runes", transforms: runeBlocks, material: material.pbr({ color: "#0b1d2a", emissive: "#40e0ff", emissiveIntensity: 5, roughness: 0.5 }) }));
// inner glowing lip
root.add(primitives.torus({ name: "ring-lip", size: [DISC_R * 2 + 0.1, DISC_R * 2 + 0.1, 0.18], material: material.pbr({ color: "#102030", emissive: "#6ad8ff", emissiveIntensity: 3 }) })
  .position(0, CY, 0).runtime({ id: "ring-lip" }));
// plinth + buttress blocks
root.add(primitives.box({ name: "plinth", size: [2.2, 0.55, 1.5], material: darkStone }).position(0, PLATFORM_TOP + 0.27, 0));
root.add(primitives.box({ name: "plinth-l", size: [0.9, 1.1, 1.1], material: stone }).position(-1.9, PLATFORM_TOP + 0.55, 0).rotate(0, 0.1, 0));
root.add(primitives.box({ name: "plinth-r", size: [0.9, 0.8, 1.1], material: stone }).position(1.9, PLATFORM_TOP + 0.4, 0).rotate(0, -0.12, 0.04));

// vortex disc: plane rotated to stand upright facing +z
root.add(primitives.plane({ name: "portal-disc", size: [DISC_R * 2, 1, DISC_R * 2], material: vortex, castShadow: false, receiveShadow: false })
  .position(0, CY, 0).rotate(Math.PI / 2, 0, 0).runtime({ id: "portal-disc", mutable: true }));

// pillars
interface Pillar { x: number; z: number; h: number; r: number; tilt?: number; mat: typeof stone }
const pillars: Pillar[] = [
  { x: -5.6, z: 1.8, h: 5.2, r: 0.55, mat: stone },
  { x: 5.4, z: -1.6, h: 3.6, r: 0.55, mat: mossStone },
  { x: -4.2, z: -4.4, h: 2.2, r: 0.5, mat: stone },
  { x: 4.6, z: 3.8, h: 4.4, r: 0.5, mat: stone },
  { x: -8.6, z: -3.0, h: 3.0, r: 0.6, mat: mossStone },
  { x: 8.8, z: 2.0, h: 6.0, r: 0.6, mat: stone },
  { x: 0.5, z: -8.5, h: 4.0, r: 0.6, mat: darkStone }
];
pillars.forEach((p, i) => {
  const base = p.x * p.x + p.z * p.z < 36 ? PLATFORM_TOP : 0;
  root.add(primitives.box({ name: `pbase${i}`, size: [p.r * 2.8, 0.4, p.r * 2.8], material: darkStone }).position(p.x, base + 0.2, p.z));
  root.add(primitives.cylinder({ name: `pillar${i}`, size: [p.r * 2, p.h, p.r * 2], material: p.mat }).position(p.x, base + 0.4 + p.h / 2, p.z));
  root.add(primitives.box({ name: `pcap${i}`, size: [p.r * 2.5, 0.3, p.r * 2.5], material: stone }).position(p.x, base + 0.4 + p.h + 0.15, p.z).rotate(0, i * 0.4, 0));
  // broken chunk lying near each pillar
  root.add(primitives.box({ name: `chunk${i}`, size: [rr(0.5, 0.9), rr(0.3, 0.55), rr(0.5, 0.9)], material: darkStone })
    .position(p.x + rr(-1.2, 1.2), 0.2, p.z + rr(0.8, 1.6)).rotate(rr(-0.2, 0.2), rr(0, 3), rr(-0.2, 0.2)));
});
// fallen pillar
root.add(primitives.cylinder({ name: "fallen", size: [1.0, 4.2, 1.0], material: mossStone }).position(-7.2, 0.5, 4.8).rotate(0.06, 0.5, Math.PI / 2));
root.add(primitives.cylinder({ name: "fallen2", size: [1.0, 2.2, 1.0], material: stone }).position(6.9, 0.5, -5.4).rotate(0.1, -0.9, Math.PI / 2));
// rubble
const rubble: AuraTransformSpec[] = [];
for (let i = 0; i < 40; i += 1) {
  const a = rnd() * Math.PI * 2;
  const d = rr(4.2, 14);
  const s = rr(0.15, 0.55);
  rubble.push({ position: [Math.cos(a) * d, s * 0.3, Math.sin(a) * d], rotation: [rr(0, 3), rr(0, 3), rr(0, 3)], scale: [s, s * 0.7, s * rr(0.7, 1.3)] });
}
root.add(instances.box({ name: "rubble", transforms: rubble, material: darkStone }));

// ---------- particle systems (CPU, instanced) ----------
const hide: AuraTransformSpec = { position: [0, -50, 0], scale: [0.0001, 0.0001, 0.0001] };

interface Spiral { life: number; age: number; a0: number; dir: number; r0: number; z0: number; spd: number; size: number; violet: boolean }
const NSPIRAL = 150;
const spirals: Spiral[] = [];
const spawnSpiral = (s: Spiral | undefined, age: number): Spiral => {
  const o = s ?? { life: 0, age: 0, a0: 0, dir: 1, r0: 0, z0: 0, spd: 0, size: 0, violet: false };
  o.life = rr(3.2, 5.2);
  o.age = age;
  o.a0 = rr(0, Math.PI * 2);
  o.dir = rnd() < 0.85 ? 1 : -1;
  o.r0 = rr(3.0, 5.2);
  o.z0 = rr(-1, 1) * rr(0.6, 2.4);
  o.spd = rr(1.2, 2.0);
  o.size = rr(0.05, 0.11);
  o.violet = rnd() < 0.45;
  return o;
};
for (let i = 0; i < NSPIRAL; i += 1) spirals.push(spawnSpiral(undefined, rr(0, 4)));

interface Mote { life: number; age: number; x: number; z: number; vx: number; vz: number; vy: number; size: number; ph: number }
const NMOTE = 70;
const motes: Mote[] = [];
const spawnMote = (m: Mote | undefined, age: number): Mote => {
  const o = m ?? { life: 0, age: 0, x: 0, z: 0, vx: 0, vz: 0, vy: 0, size: 0, ph: 0 };
  const a = rnd() * Math.PI * 2;
  const d = Math.sqrt(rnd()) * 4.6;
  o.life = rr(4, 8);
  o.age = age;
  o.x = Math.cos(a) * d;
  o.z = Math.sin(a) * d;
  o.vx = rr(-0.12, 0.12);
  o.vz = rr(-0.12, 0.12);
  o.vy = rr(0.35, 0.8);
  o.size = rr(0.03, 0.075);
  o.ph = rr(0, 6.28);
  return o;
};
for (let i = 0; i < NMOTE; i += 1) motes.push(spawnMote(undefined, rr(0, 6)));

const sparkMat = (c: string, e: string) => material.pbr({ color: c, emissive: e, emissiveIntensity: 8, roughness: 0.5 });
const idleSpirals = Array.from({ length: NSPIRAL }, () => hide);
const idleMotes = Array.from({ length: NMOTE }, () => hide);
root.add(instances.sphere({ name: "spiral-cyan", transforms: idleSpirals, material: sparkMat("#bff6ff", "#3ee0ff") }).runtime({ id: "spiral-cyan", mutable: true }));
root.add(instances.sphere({ name: "spiral-violet", transforms: idleSpirals, material: sparkMat("#e0c4ff", "#a45bff") }).runtime({ id: "spiral-violet", mutable: true }));
root.add(instances.sphere({ name: "motes", transforms: idleMotes, material: sparkMat("#d8f4ff", "#7fd0ff") }).runtime({ id: "motes", mutable: true }));

// atmosphere + post
root.add(effects.fog({ color: "#1d1535", density: 0.028 }));
root.add(effects.bloom({ intensity: 1.15, threshold: 0.7, radius: 0.85 }));
root.add(effects.vignette({ intensity: 0.45 }));
root.camera(camera.perspective({ position: [0, 4.2, 13], target: [0, 2.6, 0], fov: 46, near: 0.1, far: 120 }));

const app = createAuraApp("#app", { scene: root });

const state = { portalActive: true, particleCount: 0, time: 0 };
window.__TASK_STATE__ = state;

const tmpC: AuraTransformSpec[] = new Array<AuraTransformSpec>(NSPIRAL);
const tmpV: AuraTransformSpec[] = new Array<AuraTransformSpec>(NSPIRAL);
const tmpM: AuraTransformSpec[] = new Array<AuraTransformSpec>(NMOTE);
let firstFrame = true;
let portalOpen = true;

const PORTAL_NODES = ["portal-disc", "spiral-cyan", "spiral-violet", "motes", "pl-front", "pl-back", "pl-low"];
const button = document.createElement("button");
button.id = "portal-toggle";
button.type = "button";
button.textContent = "Close portal";
button.style.cssText = "display:block;margin:8px 0 0 8px;padding:6px 14px;font:inherit;cursor:pointer;";
const canvasEl = document.getElementById("app");
canvasEl?.insertAdjacentElement("afterend", button);
button.addEventListener("click", () => {
  portalOpen = !portalOpen;
  for (const id of PORTAL_NODES) app.nodes.require(id).setVisible(portalOpen);
  button.textContent = portalOpen ? "Close portal" : "Open portal";
  state.portalActive = portalOpen;
  if (!portalOpen) state.particleCount = 0;
  window.__TASK_STATE__ = state;
});

app.onFrame((f) => {
  const dt = Math.min(f.dt, 0.05);
  const t = f.time;
  state.time = t;

  // camera sway / slow orbit
  const az = Math.sin(t * 0.12) * 0.55;
  const dist = 12.5 + Math.sin(t * 0.09) * 0.8;
  app.camera?.setPose({
    position: [Math.sin(az) * dist, 3.6 + Math.sin(t * 0.17) * 0.5, Math.cos(az) * dist],
    target: [0, 2.7, 0]
  }, { cut: true });

  if (!portalOpen) {
    state.portalActive = false;
    state.particleCount = 0;
    window.__TASK_STATE__ = state;
    if (firstFrame) {
      firstFrame = false;
      window.__EVAL_READY__ = true;
    }
    return;
  }
  state.portalActive = true;

  // slow pulse
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.1);
  const flick = 0.04 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 11.9);
  const k = 0.75 + 0.5 * pulse + flick;

  app.nodes.require("portal-disc").setUniform?.("clk", t);
  app.nodes.require("portal-disc").setUniform?.("pulse", pulse);
  app.nodes.require("pl-front").setLight?.({ intensity: 55 * k });
  app.nodes.require("pl-back").setLight?.({ intensity: 40 * k });
  app.nodes.require("pl-low").setLight?.({ intensity: 30 * (0.7 + 0.6 * (1 - pulse)) });

  // spirals
  let live = 0;
  let nc = 0, nv = 0;
  for (let i = 0; i < NSPIRAL; i += 1) {
    const s = spirals[i]!;
    s.age += dt;
    if (s.age >= s.life) spawnSpiral(s, 0);
    const u = s.age / s.life; // 0..1
    const e = u * u * (0.4 + 0.6 * u) + u * 0.25; // accelerate inward
    const r = s.r0 * (1 - Math.min(1, e)) + 0.15;
    const ang = s.a0 + s.dir * (s.spd * s.age + 3.0 * (1 - r / s.r0));
    const z = s.z0 * (1 - u) * (1 - u);
    const x = Math.cos(ang) * r;
    const y = CY + Math.sin(ang) * r * 0.95;
    const fade = Math.min(1, u * 6) * Math.min(1, (1 - u) * 5);
    const sc = s.size * fade * (0.7 + 0.5 * (1 - u));
    // the particle is only live while visible
    if (sc > 0.002) live += 1;
    const pos: [number, number, number] = [x, Math.max(0.7, y), z];
    const spec: AuraTransformSpec = { position: pos, scale: [sc, sc, sc * (1 + 2.5 * u)], rotation: [0, 0, ang + Math.PI / 2] };
    if (s.violet) tmpV[nv++] = spec; else tmpC[nc++] = spec;
  }
  for (let i = nc; i < NSPIRAL; i += 1) tmpC[i] = hide;
  for (let i = nv; i < NSPIRAL; i += 1) tmpV[i] = hide;
  app.nodes.require("spiral-cyan").setInstances(tmpC);
  app.nodes.require("spiral-violet").setInstances(tmpV);

  // motes
  for (let i = 0; i < NMOTE; i += 1) {
    const m = motes[i]!;
    m.age += dt;
    if (m.age >= m.life) spawnMote(m, 0);
    const u = m.age / m.life;
    const x = m.x + m.vx * m.age + Math.sin(t * 0.8 + m.ph) * 0.25;
    const z = m.z + m.vz * m.age + Math.cos(t * 0.7 + m.ph) * 0.25;
    const y = PLATFORM_TOP + 0.1 + m.vy * m.age;
    const fade = Math.min(1, u * 8) * (1 - u) * (1 - u);
    const sc = m.size * fade * (1 + 0.3 * Math.sin(t * 5 + m.ph));
    if (sc > 0.002) live += 1;
    tmpM[i] = { position: [x, y, z], scale: [sc, sc, sc] };
  }
  app.nodes.require("motes").setInstances(tmpM);
  state.particleCount = live;

  window.__TASK_STATE__ = state;
  if (firstFrame) {
    firstFrame = false;
    window.__EVAL_READY__ = true;
  }
});

void app.ready();
