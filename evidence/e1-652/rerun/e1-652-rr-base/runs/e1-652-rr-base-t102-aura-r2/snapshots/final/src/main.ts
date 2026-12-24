import {
  camera, createAuraApp, effects, environments, instances, lights, material, primitives, scene, sky,
  type AuraTransformSpec
} from "@aura3d/engine";

declare global {
  interface Window {
    __EVAL_READY__?: boolean;
    __TASK_STATE__?: { portalActive: boolean; particleCount: number; time: number };
  }
}

// ---------- deterministic random ----------
let seed = 20240611;
const rand = (): number => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const range = (a: number, b: number): number => a + (b - a) * rand();

// ---------- layout constants ----------
const PLATFORM_TOP = 0.5;
const RING_R_IN = 1.9;
const RING_R_MID = 2.2;
const CY = 2.9; // portal centre height
const PI2 = Math.PI * 2;

// ---------- stone ring (instanced blocks) ----------
const ringBlocks: AuraTransformSpec[] = [];
const ringColors: string[] = [];
const runes: AuraTransformSpec[] = [];
const SEG = 20;
const stoneTones = ["#5d5b68", "#6a6674", "#514f5d", "#74707c", "#4a4856"];
for (let i = 0; i < SEG; i += 1) {
  const a = (i / SEG) * PI2;
  const radial = 0.62 + range(-0.05, 0.1);
  const rm = RING_R_MID + range(-0.04, 0.04);
  const depth = 0.78 + range(-0.08, 0.1);
  ringBlocks.push({
    position: [Math.cos(a) * rm, CY + Math.sin(a) * rm, range(-0.04, 0.04)],
    rotation: [0, 0, a + range(-0.025, 0.025)],
    scale: [radial, ((PI2 * rm) / SEG) * 1.06, depth]
  });
  ringColors.push(stoneTones[i % stoneTones.length]!);
  if (i % 2 === 0) {
    const rr = RING_R_MID;
    runes.push({
      position: [Math.cos(a) * rr, CY + Math.sin(a) * rr, depth / 2 + 0.01],
      rotation: [0, 0, a],
      scale: [0.22, 0.09, 0.03]
    });
    runes.push({
      position: [Math.cos(a) * rr, CY + Math.sin(a) * rr, -depth / 2 - 0.01],
      rotation: [0, 0, a],
      scale: [0.22, 0.09, 0.03]
    });
  }
}

// ---------- pillars and rubble ----------
const shafts: AuraTransformSpec[] = [];
const shaftColors: string[] = [];
const blocks: AuraTransformSpec[] = [];
const blockColors: string[] = [];
const pillarDefs: Array<[number, number, number, boolean]> = [
  [-5.6, -1.8, 4.6, false], [5.4, -2.6, 3.4, true], [-4.2, -6.0, 5.4, false],
  [4.0, -6.6, 2.4, true], [-7.4, 2.2, 2.0, true], [6.9, 2.8, 4.0, false]
];
for (const [x, z, h, broken] of pillarDefs) {
  shafts.push({ position: [x, h / 2, z], scale: [0.95, h, 0.95], rotation: [0, rand() * 3, 0] });
  shaftColors.push(stoneTones[Math.floor(rand() * stoneTones.length)]!);
  blocks.push({ position: [x, 0.2, z], scale: [1.45, 0.4, 1.45] });
  blockColors.push("#4a4856");
  if (!broken) {
    blocks.push({ position: [x, h + 0.15, z], scale: [1.35, 0.3, 1.35] });
    blockColors.push("#6a6674");
  } else {
    // a fallen chunk of the shaft nearby
    blocks.push({
      position: [x + range(0.9, 1.6), 0.3, z + range(0.6, 1.3)],
      rotation: [0.1, rand() * 3, 0.15],
      scale: [0.8, 0.6, 1.1]
    });
    blockColors.push("#5d5b68");
  }
}
// a toppled column lying on the ground
const toppled: AuraTransformSpec = { position: [-2.4, 0.42, 5.2], rotation: [0, 0, Math.PI / 2], scale: [0.85, 3.2, 0.85] };
for (let i = 0; i < 34; i += 1) {
  const a = rand() * PI2;
  const d = range(4.9, 10);
  const s = range(0.15, 0.55);
  blocks.push({
    position: [Math.cos(a) * d, s * 0.35, Math.sin(a) * d - 1],
    rotation: [range(-0.4, 0.4), rand() * 3, range(-0.4, 0.4)],
    scale: [s * range(0.8, 1.6), s * 0.7, s * range(0.8, 1.4)]
  });
  blockColors.push(stoneTones[i % stoneTones.length]!);
}
// fallen stones on the platform edge
for (let i = 0; i < 8; i += 1) {
  const a = rand() * PI2;
  const d = range(3.0, 4.1);
  const s = range(0.12, 0.3);
  blocks.push({
    position: [Math.cos(a) * d, PLATFORM_TOP + s * 0.3, Math.sin(a) * d],
    rotation: [range(-0.3, 0.3), rand() * 3, range(-0.3, 0.3)],
    scale: [s * 1.3, s * 0.7, s]
  });
  blockColors.push("#5d5b68");
}

// ---------- swirling vortex shader ----------
const vortex = material.custom({
  glsl: {
    vertex: `out vec3 vP; void main() { vP = position; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
    fragment: `in vec3 vP; out vec4 outColor;
void main() {
  vec2 p = vP.xy / 1.92;
  float r = length(p);
  float a = atan(p.y, p.x);
  float lr = log(r + 0.04);
  float arms1 = 0.5 + 0.5 * sin(3.0 * a - 5.5 * lr - clk * 1.7);
  float arms2 = 0.5 + 0.5 * sin(5.0 * a + 3.0 * lr + clk * 1.1 + 2.0 * sin(r * 6.0 - clk));
  float ripple = 0.5 + 0.5 * sin(r * 22.0 - clk * 3.0 + a * 2.0);
  float swirl = pow(arms1, 1.6) * 0.75 + pow(arms2, 2.2) * 0.45;
  vec3 violet = vec3(0.42, 0.10, 0.95);
  vec3 cyan = vec3(0.10, 0.85, 1.0);
  vec3 col = mix(violet * 0.55, cyan, clamp(swirl + 0.25 * ripple * (1.0 - r), 0.0, 1.0));
  col *= 0.55 + 1.1 * swirl;
  col *= 0.8;
  float core = 0.05 / (r * r + 0.025);
  col += vec3(0.75, 0.95, 1.0) * core * (0.85 + 0.15 * sin(clk * 2.3));
  float rim = smoothstep(0.78, 1.0, r);
  col = mix(col, cyan * 1.7 + vec3(0.25, 0.1, 0.5), rim * 0.55);
  col *= 1.0 - 0.25 * smoothstep(0.55, 0.95, r) * (1.0 - swirl);
  outColor = vec4(col, 1.0);
}`
  },
  uniforms: { clk: { type: "f32", value: 0 } },
  side: "double",
  fog: false
});

// ---------- particle pools ----------
interface Particle {
  alive: boolean;
  age: number;
  life: number;
  a0: number;
  r0: number;
  z0: number;
  spin: number;
  size: number;
  phase: number;
  vy: number;
}
interface Pool {
  items: Particle[];
  rate: number;
  acc: number;
  spawn: (p: Particle) => void;
  place: (p: Particle, u: number, out: AuraTransformSpec[], i: number) => void;
}
const HIDDEN: AuraTransformSpec = { position: [0, -50, 0], scale: [0.0001, 0.0001, 0.0001] };
const makeItems = (n: number): Particle[] =>
  Array.from({ length: n }, () => ({ alive: false, age: 0, life: 1, a0: 0, r0: 0, z0: 0, spin: 1, size: 0.1, phase: 0, vy: 0 }));
const envelope = (u: number, fadeIn: number, fadeOut: number): number => {
  const a = Math.min(u / fadeIn, 1);
  const b = Math.min((1 - u) / fadeOut, 1);
  const e = Math.max(0, Math.min(a, b));
  return e * e * (3 - 2 * e);
};

const makeSpiral = (n: number, rate: number, dir: number, sizeMin: number, sizeMax: number): Pool => ({
  items: makeItems(n),
  rate,
  acc: 0,
  spawn: (p) => {
    p.life = range(2.8, 4.6);
    p.a0 = rand() * PI2;
    p.r0 = range(2.3, 3.5);
    p.z0 = (rand() < 0.5 ? -1 : 1) * range(0.2, 1.7);
    p.spin = dir * range(1.6, 2.6);
    p.size = range(sizeMin, sizeMax);
    p.phase = rand() * PI2;
  },
  place: (p, u, out, i) => {
    const k = 1 - u;
    const rr = p.r0 * Math.pow(k, 1.35) + 0.12;
    const th = p.a0 + p.spin * (u * 1.2 + 1.6 * u * u) * 2.0;
    const z = p.z0 * k * k + 0.08 * Math.sin(p.phase + p.age * 3);
    const s = p.size * envelope(u, 0.1, 0.28);
    out[i] = { position: [rr * Math.cos(th), CY + 0.8 * rr * Math.sin(th), z], scale: [s, s, s] };
  }
});

const motePool: Pool = {
  items: makeItems(80),
  rate: 14,
  acc: 0,
  spawn: (p) => {
    p.life = range(4.5, 8);
    p.a0 = rand() * PI2;
    p.r0 = Math.sqrt(rand()) * 3.7;
    p.vy = range(0.35, 0.8);
    p.size = range(0.05, 0.1);
    p.phase = rand() * PI2;
    p.spin = range(0.4, 1.0);
  },
  place: (p, u, out, i) => {
    const t = p.age;
    const x = Math.cos(p.a0) * p.r0 + Math.sin(t * p.spin + p.phase) * 0.3;
    const z = Math.sin(p.a0) * p.r0 + Math.cos(t * p.spin * 0.8 + p.phase) * 0.3;
    const y = PLATFORM_TOP + 0.1 + p.vy * t;
    const s = p.size * envelope(u, 0.15, 0.55);
    out[i] = { position: [x, y, z], scale: [s, s, s] };
  }
};
const cyanPool = makeSpiral(130, 36, 1, 0.08, 0.16);
const violetPool = makeSpiral(110, 30, -1, 0.08, 0.15);
const pools = [cyanPool, violetPool, motePool];

const transformsFor = (pool: Pool): AuraTransformSpec[] => pool.items.map(() => HIDDEN);
const cyanT = transformsFor(cyanPool);
const violetT = transformsFor(violetPool);
const moteT = transformsFor(motePool);
const outFor = new Map<Pool, AuraTransformSpec[]>([[cyanPool, cyanT], [violetPool, violetT], [motePool, moteT]]);

const stepPool = (pool: Pool, dt: number): number => {
  const out = outFor.get(pool)!;
  pool.acc += pool.rate * dt;
  let live = 0;
  for (let i = 0; i < pool.items.length; i += 1) {
    const p = pool.items[i]!;
    if (!p.alive && pool.acc >= 1) {
      pool.acc -= 1;
      p.alive = true;
      p.age = rand() * dt;
      pool.spawn(p);
    }
    if (p.alive) {
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        out[i] = HIDDEN;
      } else {
        pool.place(p, p.age / p.life, out, i);
        live += 1;
      }
    }
  }
  if (pool.acc > 3) pool.acc = 3;
  return live;
};

// pre-warm so the first frame already holds a populated swirl
let liveCount = 0;
for (let k = 0; k < 300; k += 1) {
  liveCount = 0;
  for (const pool of pools) liveCount += stepPool(pool, 1 / 60);
}

const glowMat = (color: string, intensity: number) =>
  material.emissive({ color, emissive: color, emissiveIntensity: intensity });
const SPHERE_PARAMS = { widthSegments: 10, heightSegments: 6 };

// ---------- camera ----------
const camPose = (t: number): { position: [number, number, number]; target: [number, number, number] } => {
  const az = 0.2 + 0.45 * Math.sin(t * 0.14);
  const d = 12.8 + 0.6 * Math.sin(t * 0.09);
  return {
    position: [Math.sin(az) * d, 3.5 + 0.45 * Math.sin(t * 0.21), Math.cos(az) * d],
    target: [0, 2.55, 0]
  };
};
const cam0 = camPose(0);

// ---------- scene ----------
const stone = (color: string, rough = 0.92) => material.pbr({ color, roughness: rough, metallic: 0.02 });

const stage = scene({ background: "#1a1230" })
  .add(sky.gradient({
    zenith: "#05040f", horizon: "#6a2f5e", ground: "#0a0712", exponent: 0.45, horizonGlow: 0.35, intensity: 0.8, captureEnvironment: false, affectsFog: false
  }))
  .add(environments.neutral({ intensity: 0.22, background: false }))
  .add(lights.directional({ name: "dusk-key", position: [-7, 9, -9], target: [0, 1.5, 0], intensity: 1.2, color: "#a58be0", shadow: true }))
  .add(lights.directional({ name: "dusk-fill", position: [8, 3, 9], target: [0, 1.5, 0], intensity: 0.35, color: "#e8809a" }))
  .add(lights.point({ name: "portal-front", position: [0, CY, 2.4], intensity: 48, color: "#3fd8ff", distance: 15, decay: 2, shadow: false }).runtime({ id: "portal-front", mutable: true }))
  .add(lights.point({ name: "portal-back", position: [0, CY, -2.4], intensity: 38, color: "#8a4dff", distance: 14, decay: 2, shadow: false }).runtime({ id: "portal-back", mutable: true }))
  .add(lights.point({ name: "portal-floor", position: [0, 1.0, 1.4], intensity: 22, color: "#6a7dff", distance: 9, decay: 2, shadow: false }).runtime({ id: "portal-floor", mutable: true }))
  .add(primitives.plane({ name: "ground", size: [80, 1, 80], material: stone("#1f1c28", 1) }))
  .add(primitives.cylinder({ name: "step", size: [11, 0.3, 11], material: stone("#3c3a47") }).position(0, 0.15, 0))
  .add(primitives.cylinder({ name: "platform", size: [9, PLATFORM_TOP, 9], material: stone("#4a4856", 0.85) }).position(0, PLATFORM_TOP / 2, 0))
  .add(primitives.ring({ name: "rune-ring-outer", params: { innerRadius: 3.55, outerRadius: 3.7 }, material: material.emissive({ color: "#7a4dff", emissive: "#7a4dff", emissiveIntensity: 2.2 }) }).position(0, PLATFORM_TOP + 0.01, 0).rotate(-Math.PI / 2, 0, 0))
  .add(primitives.ring({ name: "rune-ring-inner", params: { innerRadius: 2.85, outerRadius: 2.93 }, material: material.emissive({ color: "#35d6ff", emissive: "#35d6ff", emissiveIntensity: 2.2 }) }).position(0, PLATFORM_TOP + 0.012, 0).rotate(-Math.PI / 2, 0, 0))
  .add(instances.box({ name: "ring-stones", transforms: ringBlocks, colors: ringColors, material: stone("#ffffff", 0.88) }))
  .add(instances.box({ name: "ring-runes", transforms: runes, material: material.emissive({ color: "#4fe3ff", emissive: "#4fe3ff", emissiveIntensity: 3.2 }), castShadow: false }))
  .add(primitives.circle({ name: "vortex", params: { radius: 1.92 }, material: vortex, castShadow: false }).position(0, CY, 0).runtime({ id: "vortex", mutable: true }))
  .add(instances.cylinder({ name: "pillars", transforms: shafts, colors: shaftColors, material: stone("#ffffff", 0.9) }))
  .add(instances.box({ name: "rubble", transforms: blocks, colors: blockColors, material: stone("#ffffff", 0.95) }))
  .add(primitives.cylinder({ name: "toppled", size: [0.85, 3.2, 0.85], material: stone("#5d5b68") }).position(...toppled.position!).rotate(...toppled.rotation!))
  .add(instances.sphere({ name: "p-cyan", transforms: cyanT, params: SPHERE_PARAMS, material: glowMat("#4fe6ff", 4.5), castShadow: false }).runtime({ id: "p-cyan", mutable: true }))
  .add(instances.sphere({ name: "p-violet", transforms: violetT, params: SPHERE_PARAMS, material: glowMat("#a46bff", 4.5), castShadow: false }).runtime({ id: "p-violet", mutable: true }))
  .add(instances.sphere({ name: "p-motes", transforms: moteT, params: SPHERE_PARAMS, material: glowMat("#d6c9ff", 4), castShadow: false }).runtime({ id: "p-motes", mutable: true }))
  .add(effects.fog({ color: "#24173a", density: 0.03 }))
  .add(effects.bloom({ intensity: 1.1, threshold: 0.8, radius: 0.75 }))
  .camera(camera.perspective({ position: cam0.position, target: cam0.target, fov: 44, near: 0.2, far: 120 }));

const app = createAuraApp("#app", { scene: stage });

const state = { portalActive: true, particleCount: liveCount, time: 0 };
window.__TASK_STATE__ = state;

// ---------- open / close toggle ----------
let active = true;
let glow = 1; // eased 0..1 multiplier on the portal lights
const button = document.createElement("button");
button.id = "portal-toggle";
button.type = "button";
button.textContent = "Close portal";
button.style.cssText = "display:block;margin:8px 0;padding:6px 14px;font:inherit;cursor:pointer;";
const canvasEl = document.getElementById("app");
canvasEl?.insertAdjacentElement("afterend", button);

const pushParticles = (): void => {
  app.nodes.require("p-cyan").setInstances?.(cyanT);
  app.nodes.require("p-violet").setInstances?.(violetT);
  app.nodes.require("p-motes").setInstances?.(moteT);
};
const setPortal = (open: boolean): void => {
  active = open;
  button.textContent = open ? "Close portal" : "Open portal";
  app.nodes.require("vortex").setVisible?.(open);
  if (open) {
    let live = 0;
    for (let k = 0; k < 120; k += 1) {
      live = 0;
      for (const pool of pools) live += stepPool(pool, 1 / 60);
    }
    state.particleCount = live;
  } else {
    for (const pool of pools) {
      const out = outFor.get(pool)!;
      pool.acc = 0;
      for (let i = 0; i < pool.items.length; i += 1) {
        pool.items[i]!.alive = false;
        out[i] = HIDDEN;
      }
    }
    state.particleCount = 0;
  }
  state.portalActive = open;
  pushParticles();
};
button.addEventListener("click", () => setPortal(!active));

let elapsed = 0;
let first = true;
app.onFrame((f) => {
  const dt = Math.min(Math.max(f.dt, 0), 0.05);
  elapsed += dt;
  const t = elapsed;

  // particles (none while the portal is closed)
  let live = 0;
  if (active) {
    for (const pool of pools) live += stepPool(pool, dt);
    pushParticles();
  }

  // vortex + pulsing light
  app.nodes.require("vortex").setUniform?.("clk", t);
  glow += ((active ? 1 : 0.06) - glow) * Math.min(1, dt * 6);
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.1);
  const flick = 0.04 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 11.1);
  const k = (0.7 + 0.5 * pulse + flick) * glow;
  app.nodes.require("portal-front").setLight?.({ intensity: 48 * k });
  app.nodes.require("portal-back").setLight?.({ intensity: 38 * (1.2 - 0.5 * pulse + flick) * glow });
  app.nodes.require("portal-floor").setLight?.({ intensity: 22 * k });

  // gentle camera sway
  const pose = camPose(t);
  app.camera?.setPose({ position: pose.position, target: pose.target });

  state.portalActive = active;
  state.particleCount = active ? live : 0;
  state.time = t;

  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
