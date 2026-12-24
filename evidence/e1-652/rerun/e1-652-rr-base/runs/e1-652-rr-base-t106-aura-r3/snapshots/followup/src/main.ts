import {
  camera,
  createAuraApp,
  environments,
  geometry,
  lights,
  material,
  primitives,
  scene,
  texture
} from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { spheres: { name: string }[]; keyLightX: number; selected: "glass" | "metal" | "fabric" | null };
    __EVAL_READY__?: boolean;
  }
}

// ---------- procedural textures ----------
function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

// Plain weave: thread shading doubles as colour and as bump height.
function weaveTextures(): { color: ReturnType<typeof texture.data>; height: ReturnType<typeof texture.data> } {
  const N = 128;
  const cell = 8;
  const col = new Uint8Array(N * N * 4);
  const hgt = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      const u = (x % cell) / cell;
      const v = (y % cell) / cell;
      const horizontal = ((cx + cy) & 1) === 0;
      const round = Math.sin(Math.PI * (horizontal ? v : u));
      const gap = Math.pow(round, 0.7);
      const fibre = 0.92 + 0.08 * hash(x, y);
      const streak = horizontal ? 0.9 + 0.1 * hash(x >> 1, y * 7) : 0.9 + 0.1 * hash(x * 7, y >> 1);
      const shade = (0.6 + 0.4 * gap) * fibre * streak;
      const i = (y * N + x) * 4;
      // dark red velvet
      col[i] = Math.min(255, 95 * shade + 6);
      col[i + 1] = Math.min(255, 8 * shade + 2);
      col[i + 2] = Math.min(255, 20 * shade + 4);
      col[i + 3] = 255;
      const hv = Math.min(255, 255 * gap * (0.85 + 0.15 * hash(x + 91, y + 17)));
      hgt[i] = hv;
      hgt[i + 1] = hv;
      hgt[i + 2] = hv;
      hgt[i + 3] = 255;
    }
  }
  const color = texture.data({ width: N, height: N, data: col, format: "rgba8", colorSpace: "srgb" });
  color.wrapS = "repeat";
  color.wrapT = "repeat";
  color.repeat = [4, 2];
  color.magFilter = "linear";
  color.minFilter = "linear-mipmap-linear";
  color.anisotropy = 8;
  const height = texture.data({ width: N, height: N, data: hgt, format: "rgba8", colorSpace: "linear" });
  height.wrapS = "repeat";
  height.wrapT = "repeat";
  height.repeat = [4, 2];
  height.magFilter = "linear";
  height.minFilter = "linear-mipmap-linear";
  return { color, height };
}

// Fine horizontal streaks for brushed steel (roughness variation).
function brushedRoughness(): ReturnType<typeof texture.data> {
  const W = 64;
  const H = 512;
  const d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const line = hash(0, y) * 0.7 + hash(1, y >> 1) * 0.3;
      const v = 0.25 + 0.45 * line + 0.05 * hash(x, y);
      const i = (y * W + x) * 4;
      const b = Math.min(255, v * 255);
      d[i] = b;
      d[i + 1] = b;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  const t = texture.data({ width: W, height: H, data: d, format: "rgba8", colorSpace: "linear" });
  t.wrapS = "repeat";
  t.wrapT = "repeat";
  t.repeat = [1, 2];
  return t;
}

// ---------- seamless cove floor (floor curves up into the backdrop) ----------
function coveGeometry() {
  const halfW = 16;
  const zFront = 9;
  const zArcStart = -1.2;
  const R = 3.2;
  const wallTop = 10;
  const steps = 28;
  const prof: { z: number; y: number; nz: number; ny: number }[] = [];
  prof.push({ z: zFront, y: 0, nz: 0, ny: 1 });
  prof.push({ z: zArcStart, y: 0, nz: 0, ny: 1 });
  for (let i = 1; i <= steps; i += 1) {
    const th = (i / steps) * (Math.PI / 2);
    prof.push({ z: zArcStart - R * Math.sin(th), y: R - R * Math.cos(th), nz: Math.sin(th), ny: Math.cos(th) });
  }
  prof.push({ z: zArcStart - R, y: wallTop, nz: 1, ny: 0 });
  const positions = new Float32Array(prof.length * 2 * 3);
  const normals = new Float32Array(prof.length * 2 * 3);
  const indices: number[] = [];
  prof.forEach((p, i) => {
    positions.set([-halfW, p.y, p.z], (i * 2) * 3);
    positions.set([halfW, p.y, p.z], (i * 2 + 1) * 3);
    normals.set([0, p.ny, p.nz], (i * 2) * 3);
    normals.set([0, p.ny, p.nz], (i * 2 + 1) * 3);
    if (i < prof.length - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const dd = a + 3;
      indices.push(a, b, c, b, dd, c);
    }
  });
  return geometry.define({
    positions,
    normals,
    indices,
    bounds: { min: [-halfW, 0, zArcStart - R], max: [halfW, wallTop, zFront] }
  });
}

// ---------- materials ----------
const weave = weaveTextures();

const glass = material.pbr({
  color: "#9fd0e6",
  metallic: 0,
  roughness: 0.02,
  transmission: 1,
  ior: 1.5,
  thickness: 1.2,
  attenuationColor: "#bfe3f2",
  attenuationDistance: 3,
  opacity: 0.55,
  transparent: true,
  clearcoat: 1,
  clearcoatRoughness: 0.02,
  specularIntensity: 1,
  envMapIntensity: 2.2
} as never);

const steel = material.pbr({
  color: "#c9ccd1",
  metallic: 1,
  roughness: 0.55,
  anisotropy: 1,
  anisotropyRotation: 0,
  roughnessMap: brushedRoughness(),
  envMapIntensity: 1.4
} as never);

const velvet = material.pbr({
  color: "#ffffff",
  texture: weave.color,
  bumpMap: weave.height,
  bumpFactor: 0.25,
  metallic: 0,
  roughness: 1,
  sheen: 1,
  sheenColor: "#c8404f",
  sheenRoughness: 0.45,
  specularIntensity: 0.05,
  envMapIntensity: 0.5
} as never);

const R = 0.9; // sphere radius
const SPACING = 2.15;
const spheres = [
  { name: "glass", x: -SPACING, material: glass },
  { name: "metal", x: 0, material: steel },
  { name: "fabric", x: SPACING, material: velvet }
] as const;

const TARGET: [number, number, number] = [0, R, 0];

let world = scene({ background: "#b0b2b6" })
  .add(environments.studio({ intensity: 0.6, background: false }))
  // key: large soft light, drifts side to side
  .add(
    lights
      .directional({ name: "key", position: [3, 7, 5], target: TARGET, intensity: 2.2, color: "#fff4e6", shadow: true })
      .runtime({ id: "key", mutable: true })
  )
  // fill: dimmer, opposite side
  .add(lights.directional({ name: "fill", position: [-6, 3, 4], target: TARGET, intensity: 0.5, color: "#dbe8ff" }))
  // rim from behind
  .add(lights.directional({ name: "rim", position: [1, 4.5, -7], target: TARGET, intensity: 2.4, color: "#ffffff" }))
  .add(lights.hemisphere({ name: "ambient", intensity: 0.12, skyColor: "#ffffff", groundColor: "#b9bbc0" }))
  .add(
    geometry.custom(coveGeometry(), {
      name: "floor-cove",
      material: material.pbr({ color: "#b4b6bb", roughness: 0.85, metallic: 0 })
    })
  );

for (const s of spheres) {
  world = world.add(
    primitives
      .sphere({ name: s.name, size: R * 2, material: s.material })
      .position(s.x, R, 0)
      .runtime({ id: s.name, mutable: true })
  );
}

const app = createAuraApp("#app", {
  scene: world.camera(camera.auto({ subject: ["glass", "metal", "fabric"], fill: 0.82, elevation: 0.32, azimuth: 0.2 }))
});

type SphereName = "glass" | "metal" | "fabric";
const KEY_TO_SPHERE: Record<string, SphereName> = { Digit1: "glass", Digit2: "metal", Digit3: "fabric", Numpad1: "glass", Numpad2: "metal", Numpad3: "fabric" };
const CHAR_TO_SPHERE: Record<string, SphereName> = { "1": "glass", "2": "metal", "3": "fabric" };
let selected: SphereName | null = null;
const spin: Record<SphereName, number> = { glass: 0, metal: 0, fabric: 0 };
const SPIN_SPEED = 0.8; // rad/s

window.addEventListener("keydown", (e) => {
  const pick = CHAR_TO_SPHERE[e.key] ?? KEY_TO_SPHERE[e.code];
  if (pick) selected = pick;
});

const makeState = (keyLightX: number) => ({
  spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }],
  keyLightX,
  selected
});
window.__TASK_STATE__ = makeState(0);

let first = true;
app.onFrame((f) => {
  const x = 4.5 * Math.sin(f.time * 0.45);
  app.nodes.require("key").setPosition(x, 7, 5);
  if (selected) {
    spin[selected] += SPIN_SPEED * f.dt;
    app.nodes.require(selected).setRotation(0, spin[selected], 0);
  }
  window.__TASK_STATE__ = makeState(x);
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
