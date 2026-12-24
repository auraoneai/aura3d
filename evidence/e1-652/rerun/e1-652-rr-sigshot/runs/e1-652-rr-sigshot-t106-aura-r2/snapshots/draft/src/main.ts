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
    __TASK_STATE__?: { spheres: { name: string }[]; keyLightX: number };
    __EVAL_READY__?: boolean;
  }
}

// ---------- seamless cyclorama floor: flat, then a quarter-circle sweep up into the backdrop ----------
function makeCyc() {
  const halfW = 16;
  const zFront = 12;
  const zCurve = -3.2; // where the sweep starts
  const radius = 4.5;
  const wallTop = 12;
  const profile: Array<[number, number]> = [[zFront, 0], [zCurve, 0]];
  const arcSteps = 20;
  for (let i = 1; i <= arcSteps; i += 1) {
    const a = (i / arcSteps) * (Math.PI / 2);
    profile.push([zCurve - Math.sin(a) * radius, radius - Math.cos(a) * radius]);
  }
  profile.push([zCurve - radius, wallTop]);
  const cols = 2;
  const rows = profile.length;
  const positions = new Float32Array(rows * (cols) * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const p = profile[r]!;
      positions.set([c === 0 ? -halfW : halfW, p[1], p[0]], (r * cols + c) * 3);
      uvs.set([c, r / rows], (r * cols + c) * 2);
    }
  }
  for (let r = 0; r < rows - 1; r += 1) {
    const a = r * cols;
    const b = a + 1;
    const c = a + cols;
    const d = c + 1;
    // normal faces up (+y) on the floor and toward +z on the wall
    indices.push(a, c, b, b, c, d);
  }
  const geo = geometry.define({
    positions,
    normals: geometry.computeNormals({ positions, indices }),
    indices,
    uvs,
    bounds: { min: [-halfW, 0, zCurve - radius], max: [halfW, wallTop, zFront] }
  });
  return geometry.custom(geo, {
    name: "cyc-floor",
    material: material.pbr({ color: "#c9cbd0", roughness: 0.85, metallic: 0, doubleSided: true }),
    receiveShadow: true
  });
}

// ---------- procedural woven velvet/wool texture ----------
function weaveTextures() {
  const size = 512;
  const period = 16;
  const color = new Uint8Array(size * size * 4);
  const height = new Uint8Array(size * size * 4);
  const hash = (x: number, y: number) => {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    h = h ^ (h >>> 16);
    return ((h >>> 0) % 1000) / 1000;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = x % period;
      const cy = y % period;
      const cellX = Math.floor(x / period);
      const cellY = Math.floor(y / period);
      const over = (cellX + cellY) % 2 === 0; // plain weave: warp over weft, alternating
      const u = cx / period;
      const v = cy / period;
      // thread profile: rounded bump across the thread
      const across = over ? Math.sin(u * Math.PI) : Math.sin(v * Math.PI);
      const along = over ? Math.sin(v * Math.PI) : Math.sin(u * Math.PI);
      const h = Math.pow(Math.max(0, across), 0.7) * (0.55 + 0.45 * Math.pow(Math.max(0, along), 0.5));
      const fuzz = hash(x, y);
      const fibre = (over ? hash(x, Math.floor(y / 2)) : hash(Math.floor(x / 2), y)) * 0.25;
      const shade = 0.35 + 0.65 * h;
      const k = 0.85 + fuzz * 0.15 - fibre * 0.5;
      const i = (y * size + x) * 4;
      color[i] = Math.min(255, 150 * shade * k + 14);
      color[i + 1] = Math.min(255, 12 * shade * k + 2);
      color[i + 2] = Math.min(255, 24 * shade * k + 4);
      color[i + 3] = 255;
      const hv = Math.min(255, 255 * (0.15 + 0.7 * h + 0.15 * fuzz));
      height[i] = hv;
      height[i + 1] = hv;
      height[i + 2] = hv;
      height[i + 3] = 255;
    }
  }
  return {
    color: texture.data({ width: size, height: size, data: color, format: "rgba8" }),
    height: texture.data({ width: size, height: size, data: height, format: "rgba8", colorSpace: "linear" })
  };
}

const weave = weaveTextures();

const R = 0.85;
const X = [-2.5, 0, 2.5] as const;

const glass = material.physical({
  color: "#eef8ff",
  roughness: 0.02,
  metallic: 0,
  transmission: 1,
  ior: 1.5,
  thickness: 1.2,
  attenuationColor: "#bfe6f0",
  attenuationDistance: 3,
  specularIntensity: 1,
  envMapIntensity: 1.6,
  clearcoat: 1,
  clearcoatRoughness: 0
});

const metal = material.physical({
  color: "#c3c7cc",
  metallic: 1,
  roughness: 0.38,
  anisotropy: 0.9,
  anisotropyRotation: 0,
  envMapIntensity: 1.3
});

const fabric = material.physical({
  color: "#ffffff",
  texture: weave.color,
  bumpMap: weave.height,
  bumpFactor: 1.5,
  metallic: 0,
  roughness: 1,
  sheen: 1,
  sheenRoughness: 0.35,
  sheenColor: "#ff6b6b",
  envMapIntensity: 0.35
});

const KEY_Y = 6.5;
const KEY_Z = 5;

const world = scene({ background: "#c9cbd0" })
  .add(environments.studio({ preset: "softbox", intensity: 1.0, background: false }))
  .add(makeCyc())
  // large soft key (casts soft shadows)
  .add(
    lights.key({
      name: "key",
      position: [-3, KEY_Y, KEY_Z],
      target: [0, 0.6, 0],
      intensity: 3.2,
      color: "#fff4e6",
      shadow: true
    }).runtime({ id: "key", mutable: true })
  )
  // dimmer fill from the opposite side
  .add(lights.directional({ name: "fill", position: [6, 3, 5], target: [0, 0.6, 0], intensity: 0.8, color: "#dce8ff" }))
  // rim light from behind
  .add(lights.directional({ name: "rim", position: [1, 4.5, -6], target: [0, 0.8, 0], intensity: 2.2, color: "#ffffff" }))
  .add(
    primitives.sphere({ name: "glass", size: R * 2, material: glass })
      .position(X[0], R, 0)
      .runtime({ id: "glass" })
  )
  .add(
    primitives.sphere({ name: "metal", size: R * 2, material: metal })
      .position(X[1], R, 0)
      .runtime({ id: "metal" })
  )
  .add(
    primitives.sphere({ name: "fabric", size: R * 2, material: fabric })
      .position(X[2], R, 0)
      .runtime({ id: "fabric" })
  )
  .add(effects.bloom({ intensity: 0.25, threshold: 0.9, radius: 0.4 }))
  .camera(camera.perspective({ position: [2.2, 2.7, 8.4], target: [0, 0.75, 0], fov: 34 }));

const state = { spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }], keyLightX: -3 };
window.__TASK_STATE__ = state;

const app = createAuraApp("#app", { scene: world });

let first = true;
app.onFrame((f) => {
  const x = Math.sin(f.time * 0.5) * 4.5;
  state.keyLightX = x;
  window.__TASK_STATE__ = state;
  const key = app.nodes.get("key");
  key?.setPosition(x, KEY_Y, KEY_Z);
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
