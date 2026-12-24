import {
  camera,
  createAuraApp,
  effects,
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

// ---------- deterministic noise ----------
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

// ---------- fabric: tileable plain weave (base colour + height) ----------
const WEAVE_N = 8; // thread cells per tile
const WEAVE_PX = 16; // pixels per cell
const WEAVE_SIZE = WEAVE_N * WEAVE_PX;
const weaveColor = new Uint8Array(WEAVE_SIZE * WEAVE_SIZE * 4);
const weaveHeight = new Uint8Array(WEAVE_SIZE * WEAVE_SIZE * 4);
for (let y = 0; y < WEAVE_SIZE; y += 1) {
  for (let x = 0; x < WEAVE_SIZE; x += 1) {
    const cx = Math.floor(x / WEAVE_PX);
    const cy = Math.floor(y / WEAVE_PX);
    const fx = (x % WEAVE_PX) / WEAVE_PX;
    const fy = (y % WEAVE_PX) / WEAVE_PX;
    const warpOnTop = (cx + cy) % 2 === 0;
    // thread cross-section: round across the thread, dipping at both ends where it goes under
    const across = warpOnTop ? Math.sin(Math.PI * fx) : Math.sin(Math.PI * fy);
    const along = warpOnTop ? Math.sin(Math.PI * fy) : Math.sin(Math.PI * fx);
    const profile = Math.pow(across, 0.7) * (0.55 + 0.45 * Math.pow(along, 0.5));
    // fibre fuzz, periodic so the tile repeats cleanly
    const fuzz = hash(x, y, 3) * 0.35 + hash(x >> 1, y >> 1, 9) * 0.2;
    const shade = 0.62 + 0.38 * profile;
    const v = Math.min(1, Math.max(0, shade * (0.8 + fuzz * 0.5)));
    const i = (y * WEAVE_SIZE + x) * 4;
    weaveColor[i] = Math.round(255 * Math.min(1, 0.5 + 0.5 * v));
    weaveColor[i + 1] = Math.round(255 * Math.min(1, 0.45 + 0.55 * v));
    weaveColor[i + 2] = Math.round(255 * Math.min(1, 0.45 + 0.55 * v));
    weaveColor[i + 3] = 255;
    const hgt = Math.round(255 * Math.min(1, profile * 0.85 + fuzz * 0.15));
    weaveHeight[i] = hgt;
    weaveHeight[i + 1] = hgt;
    weaveHeight[i + 2] = hgt;
    weaveHeight[i + 3] = 255;
  }
}
const fabricColorTex = texture.data({ width: WEAVE_SIZE, height: WEAVE_SIZE, data: weaveColor, format: "rgba8", colorSpace: "srgb" });
const fabricBumpTex = texture.data({ width: WEAVE_SIZE, height: WEAVE_SIZE, data: weaveHeight, format: "rgba8", colorSpace: "linear" });
for (const t of [fabricColorTex, fabricBumpTex]) {
  t.wrapS = "repeat";
  t.wrapT = "repeat";
  t.repeat = [8, 4];
}

// ---------- brushed metal: fine streaks (rows of constant value) ----------
const BR_W = 128;
const BR_H = 512;
const brushRough = new Uint8Array(BR_W * BR_H * 4);
const brushBump = new Uint8Array(BR_W * BR_H * 4);
for (let y = 0; y < BR_H; y += 1) {
  const streak = hash(y, 1, 5) * 0.6 + hash(y >> 2, 2, 7) * 0.4;
  for (let x = 0; x < BR_W; x += 1) {
    const i = (y * BR_W + x) * 4;
    const s = Math.min(1, Math.max(0, streak + (hash(x >> 3, y, 11) - 0.5) * 0.25));
    const r = Math.round(255 * (0.3 + 0.4 * s));
    brushRough[i] = r;
    brushRough[i + 1] = r;
    brushRough[i + 2] = r;
    brushRough[i + 3] = 255;
    const b = Math.round(255 * s);
    brushBump[i] = b;
    brushBump[i + 1] = b;
    brushBump[i + 2] = b;
    brushBump[i + 3] = 255;
  }
}
const brushRoughTex = texture.data({ width: BR_W, height: BR_H, data: brushRough, format: "rgba8", colorSpace: "linear" });
const brushBumpTex = texture.data({ width: BR_W, height: BR_H, data: brushBump, format: "rgba8", colorSpace: "linear" });
for (const t of [brushRoughTex, brushBumpTex]) {
  t.wrapS = "repeat";
  t.wrapT = "repeat";
}

for (const t of [fabricColorTex, fabricBumpTex, brushRoughTex, brushBumpTex]) {
  t.generateMipmaps = true;
  t.minFilter = "linear-mipmap-linear";
  t.magFilter = "linear";
  t.anisotropy = 8;
}
// ---------- seamless cove floor: flat, quarter-circle sweep, wall ----------
const COVE_R = 3.2;
const FLAT_FRONT = 7;
const FLAT_BACK = -2.6;
const WALL_TOP = 9;
const profile: Array<[number, number]> = []; // [y, z]
profile.push([0, FLAT_FRONT]);
profile.push([0, FLAT_BACK]);
const ARC_STEPS = 24;
for (let k = 1; k <= ARC_STEPS; k += 1) {
  const a = (k / ARC_STEPS) * (Math.PI / 2);
  profile.push([COVE_R - COVE_R * Math.cos(a), FLAT_BACK - COVE_R * Math.sin(a)]);
}
profile.push([WALL_TOP, FLAT_BACK - COVE_R]);

const X_STEPS = 2;
const X_HALF = 16;
const cols = X_STEPS + 1;
const rows = profile.length;
const cvPos = new Float32Array(cols * rows * 3);
const cvUv = new Float32Array(cols * rows * 2);
const cvIdx: number[] = [];
for (let j = 0; j < rows; j += 1) {
  for (let i = 0; i < cols; i += 1) {
    const [y, z] = profile[j]!;
    const v = j * cols + i;
    cvPos.set([-X_HALF + (2 * X_HALF * i) / X_STEPS, y, z], v * 3);
    cvUv.set([i / X_STEPS, j / (rows - 1)], v * 2);
    if (i < cols - 1 && j < rows - 1) {
      cvIdx.push(v, v + 1, v + cols, v + 1, v + cols + 1, v + cols);
    }
  }
}
const coveGeo = geometry.define({
  positions: cvPos,
  normals: geometry.computeNormals({ positions: cvPos, indices: cvIdx }),
  uvs: cvUv,
  indices: cvIdx,
  bounds: { min: [-X_HALF, 0, FLAT_BACK - COVE_R], max: [X_HALF, WALL_TOP, FLAT_FRONT] }
});

// ---------- scene ----------
const R = 0.95;
const SPACING = 2.3;
const KEY_Y = 6.5;
const KEY_Z = 5;
const KEY_TARGET: [number, number, number] = [0, 0.6, 0];

const world = scene({ background: "#c9ccd2" })
  .add(environments.studio({ preset: "softbox", intensity: 0.3, background: false }))
  // large soft key
  .add(lights.key({ name: "key", position: [0, KEY_Y, KEY_Z], target: KEY_TARGET, intensity: 1.8, color: "#fff4e8" }).runtime({ id: "key", mutable: true }))
  .add(lights.softbox({ name: "keyBox", position: [-3, 5.5, 5.5], target: KEY_TARGET, width: 5, height: 4, intensity: 1.0, color: "#fff6ec" }).runtime({ id: "keyBox", mutable: true }))
  // dimmer fill from the opposite side
  .add(lights.softbox({ name: "fill", position: [6, 3, 4], target: KEY_TARGET, width: 4, height: 4, intensity: 0.4, color: "#dfe8ff" }))
  // rim from behind
  .add(lights.directional({ name: "rim", position: [-1, 4.5, -6], target: KEY_TARGET, intensity: 0.9, color: "#ffffff", shadow: false }))
  .add(lights.directional({ name: "rim2", position: [5, 3.5, -5], target: KEY_TARGET, intensity: 0.5, color: "#ffe9d6", shadow: false }))
  .add(geometry.custom(coveGeo, { name: "cove", material: material.pbr({ color: "#a9acb2", roughness: 0.85, metallic: 0 }) }))
  // glass
  .add(
    primitives.sphere({
      name: "glass",
      size: R * 2,
      material: material.physical({
        color: "#eef6f8",
        metallic: 0,
        roughness: 0.02,
        transmission: 1,
        ior: 1.5,
        thickness: 1.2,
        opacity: 0.35,
        specularIntensity: 1,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
        envMapIntensity: 2.2,
        attenuationColor: "#bfe6ea",
        attenuationDistance: 2.5
      })
    })
      .position(-SPACING, R, 0)
      .runtime({ id: "glass", mutable: true })
  )
  // brushed steel
  .add(
    primitives.sphere({
      name: "metal",
      size: R * 2,
      material: material.physical({
        color: "#c9ccd2",
        metallic: 1,
        roughness: 0.32,
        anisotropy: 0.9,
        anisotropyRotation: 0,
        envMapIntensity: 1.5
      })
    })
      .position(0, R, 0)
      .runtime({ id: "metal", mutable: true })
  )
  // dark red wool / velvet
  .add(
    primitives.sphere({
      name: "fabric",
      size: R * 2,
      material: material.physical({
        color: "#a01a2c",
        texture: fabricColorTex,
        bumpMap: fabricBumpTex,
        bumpFactor: 0.04,
        metallic: 0,
        roughness: 1,
        sheen: 1,
        sheenRoughness: 0.45,
        sheenColor: "#a8303f",
        specularIntensity: 0,
        envMapIntensity: 0.5
      })
    })
      .position(SPACING, R, 0)
      .runtime({ id: "fabric", mutable: true })
  )
  .add(effects.bloom({ intensity: 0.15, threshold: 1.2, radius: 0.4 }))
  .camera(camera.perspective({ position: [2.0, 2.7, 7.4], target: [0, 0.8, 0], fov: 34 }));

const app = createAuraApp("#app", { scene: world });

type SphereName = "glass" | "metal" | "fabric";
const state: { spheres: { name: string }[]; keyLightX: number; selected: SphereName | null } = {
  spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }],
  keyLightX: 0,
  selected: null
};
window.__TASK_STATE__ = state;

const KEY_TO_SPHERE: Record<string, SphereName> = { Digit1: "glass", Digit2: "metal", Digit3: "fabric", Numpad1: "glass", Numpad2: "metal", Numpad3: "fabric" };
const SPIN_SPEED = 0.8; // rad/s
const angles: Record<SphereName, number> = { glass: 0, metal: 0, fabric: 0 };
window.addEventListener("keydown", (e) => {
  const name = KEY_TO_SPHERE[e.code] ?? (e.key === "1" ? "glass" : e.key === "2" ? "metal" : e.key === "3" ? "fabric" : undefined);
  if (name) state.selected = name;
});

let ready = false;
app.onFrame((f) => {
  // slow side-to-side drift of the key light
  const x = 4.5 * Math.sin(f.time * 0.45);
  state.keyLightX = x;
  app.nodes.get("key")?.setPosition(x, KEY_Y, KEY_Z);
  app.nodes.get("keyBox")?.setPosition(x - 3, 5.5, 5.5);
  if (state.selected) {
    angles[state.selected] += SPIN_SPEED * f.dt;
    app.nodes.get(state.selected)?.setRotation(0, angles[state.selected], 0);
  }
  window.__TASK_STATE__ = state;
  if (!ready) {
    ready = true;
    window.__EVAL_READY__ = true;
  }
});

void app.ready();
