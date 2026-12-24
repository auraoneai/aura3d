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

type SphereName = "glass" | "metal" | "fabric";

declare global {
  interface Window {
    __TASK_STATE__?: {
      spheres: { name: string }[];
      keyLightX: number;
      selected: SphereName | null;
    };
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
    material: material.pbr({ color: "#80838b", roughness: 0.9, metallic: 0, doubleSided: true }),
    receiveShadow: true
  });
}

// ---------- procedural woven velvet/wool texture ----------
function weaveTextures() {
  const size = 512;
  const periodX = 16;
  const periodY = 32; // sphere UVs stretch u twice as wide as v, so cells are 1:2 in texels
  const color = new Uint8Array(size * size * 4);
  const height = new Uint8Array(size * size * 4);
  const hash = (x: number, y: number) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = x % periodX;
      const cy = y % periodY;
      const cellX = Math.floor(x / periodX);
      const cellY = Math.floor(y / periodY);
      const over = (cellX + cellY) % 2 === 0; // plain weave: alternating thread direction
      const u = cx / periodX;
      const v = cy / periodY;
      // thread profile: rounded bump across the thread, fading toward the cell ends
      const across = over ? Math.sin(u * Math.PI) : Math.sin(v * Math.PI);
      const along = over ? Math.sin(v * Math.PI) : Math.sin(u * Math.PI);
      const h = Math.pow(Math.max(0, across), 0.5) * (0.7 + 0.3 * Math.pow(Math.max(0, along), 0.5));
      const fuzz = hash(x, y);
      const shade = 0.6 + 0.4 * h;
      const k = 0.9 + fuzz * 0.1;
      const i = (y * size + x) * 4;
      color[i] = Math.min(255, 118 * shade * k + 8);
      color[i + 1] = Math.min(255, 9 * shade * k + 3);
      color[i + 2] = Math.min(255, 18 * shade * k + 5);
      color[i + 3] = 255;
      const hv = Math.min(255, 255 * (0.2 + 0.8 * h));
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

// brushed streaks: per-row variation, stretched along u
function brushTexture() {
  const w = 256;
  const h = 256;
  const data = new Uint8Array(w * h * 4);
  const rowVal: number[] = [];
  let s = 12345;
  for (let y = 0; y < h; y += 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const a = s / 4294967296;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const b = s / 4294967296;
    rowVal.push(0.5 * a + 0.5 * b);
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = Math.round(255 * (0.55 + 0.45 * rowVal[y]!));
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return texture.data({ width: w, height: h, data, format: "rgba8", colorSpace: "linear" });
}
const brush = brushTexture();

const R = 0.85;
const X = [-2.3, 0, 2.3] as const;

const glass = material.physical({
  color: "#ffffff",
  roughness: 0.02,
  metallic: 0,
  transmission: 1,
  ior: 1.5,
  thickness: 1.2,
  attenuationColor: "#c4e8ea",
  attenuationDistance: 3,
  specularIntensity: 1,
  envMapIntensity: 1.6,
  clearcoat: 1,
  clearcoatRoughness: 0
});

const metal = material.physical({
  color: "#c3c7cc",
  metallic: 1,
  roughness: 0.5,
  roughnessMap: brush,
  envMapIntensity: 1.3
});

const fabric = material.physical({
  color: "#ffffff",
  texture: weave.color,
  metallic: 0,
  roughness: 1,
  sheen: 1,
  sheenRoughness: 0.35,
  sheenColor: "#b8323a",
  envMapIntensity: 0.25
});

const KEY_Y = 6.5;
const KEY_Z = 5;

const world = scene({ background: "#80838b" })
  .add(environments.studio({ preset: "softbox", intensity: 0.28, background: false }))
  .add(makeCyc())
  // large soft key (casts soft shadows)
  .add(
    lights.key({
      name: "key",
      position: [-3, KEY_Y, KEY_Z],
      target: [0, 0.6, 0],
      intensity: 2.4,
      color: "#fff4e6",
      shadow: true
    }).runtime({ id: "key", mutable: true })
  )
  // dimmer fill from the opposite side
  .add(lights.directional({ name: "fill", position: [6, 3, 5], target: [0, 0.6, 0], intensity: 0.35, color: "#dce8ff" }))
  // rim light from behind
  .add(lights.directional({ name: "rim", position: [1, 4.5, -6], target: [0, 0.8, 0], intensity: 1.2, color: "#ffffff" }))
  .add(
    primitives.sphere({ name: "glass", size: R * 2, material: glass })
      .position(X[0], R, 0)
      .runtime({ id: "glass", mutable: true })
  )
  .add(
    primitives.sphere({ name: "metal", size: R * 2, material: metal })
      .position(X[1], R, 0)
      .runtime({ id: "metal", mutable: true })
  )
  .add(
    primitives.sphere({ name: "fabric", size: R * 2, material: fabric })
      .position(X[2], R, 0)
      .runtime({ id: "fabric", mutable: true })
  )
  .add(effects.bloom({ intensity: 0.25, threshold: 0.9, radius: 0.4 }))
  .camera(camera.perspective({ position: [2.0, 2.5, 7.6], target: [0, 0.7, 0], fov: 33 }));

const state: NonNullable<Window["__TASK_STATE__"]> = {
  spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }],
  keyLightX: -3,
  selected: null
};
window.__TASK_STATE__ = state;

const SPHERE_KEYS: Record<string, SphereName> = {
  Digit1: "glass",
  Digit2: "metal",
  Digit3: "fabric",
  Numpad1: "glass",
  Numpad2: "metal",
  Numpad3: "fabric"
};
const SPHERE_KEYS_BY_CHAR: Record<string, SphereName> = { "1": "glass", "2": "metal", "3": "fabric" };
window.addEventListener("keydown", (e) => {
  const pick = SPHERE_KEYS_BY_CHAR[e.key] ?? SPHERE_KEYS[e.code];
  if (pick) {
    state.selected = pick;
    window.__TASK_STATE__ = state;
  }
});
const spin: Record<SphereName, number> = { glass: 0, metal: 0, fabric: 0 };
const SPIN_SPEED = 0.8; // rad/s

const app = createAuraApp("#app", { scene: world });

let first = true;
app.onFrame((f) => {
  const x = Math.sin(f.time * 0.5) * 4.5;
  state.keyLightX = x;
  window.__TASK_STATE__ = state;
  const key = app.nodes.get("key");
  key?.setPosition(x, KEY_Y, KEY_Z);
  if (state.selected) {
    spin[state.selected] += SPIN_SPEED * f.dt;
    app.nodes.get(state.selected)?.setRotation(0, spin[state.selected], 0);
  }
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
