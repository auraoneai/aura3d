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
    __TASK_STATE__?: {
      spheres: { name: string }[];
      keyLightX: number;
      selected: "glass" | "metal" | "fabric" | null;
    };
    __EVAL_READY__?: boolean;
  }
}

/* ---------- seamless studio cyclorama: floor curving up into the backdrop ---------- */
function buildCyclorama() {
  const profile: [number, number][] = []; // [z, y]
  const floorFront = 10;
  const radius = 4.5;
  const backZ = -4;
  profile.push([floorFront, 0], [3, 0], [backZ, 0]);
  const arc = 16;
  for (let k = 1; k <= arc; k += 1) {
    const th = (k / arc) * (Math.PI / 2);
    profile.push([backZ - radius * Math.sin(th), radius - radius * Math.cos(th)]);
  }
  profile.push([backZ - radius, radius + 10]);
  const xs = 24;
  const halfW = 22;
  const rows = profile.length;
  const positions = new Float32Array((xs + 1) * rows * 3);
  const indices: number[] = [];
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i <= xs; i += 1) {
      const p = profile[j]!;
      positions.set([-halfW + (i / xs) * halfW * 2, p[1], p[0]], (j * (xs + 1) + i) * 3);
      if (i < xs && j < rows - 1) {
        const a = j * (xs + 1) + i;
        const b = a + 1;
        const c = a + xs + 1;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  return geometry.define({
    positions,
    normals: geometry.computeNormals({ positions, indices }),
    indices,
    bounds: { min: [-halfW, 0, backZ - radius], max: [halfW, radius + 10, floorFront] }
  });
}

/* ---------- procedural woven fabric (albedo + tangent normal map) ---------- */
function buildWeave() {
  const N = 256;
  const P = 8; // pixels per thread
  const h = new Float32Array(N * N);
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const fibre = new Float32Array(N * N);
  for (let i = 0; i < fibre.length; i += 1) fibre[i] = rnd();
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const cx = Math.floor(x / P);
      const cy = Math.floor(y / P);
      const u = (x % P) / P;
      const v = (y % P) / P;
      const warpOver = ((cx + cy) & 1) === 0;
      const t = warpOver ? Math.sin(Math.PI * u) : Math.sin(Math.PI * v);
      // twist lines along each thread plus fibre noise
      const twist = 0.5 + 0.5 * Math.sin((warpOver ? y : x) * 1.7 + (warpOver ? cx : cy) * 2.3);
      h[y * N + x] = 0.65 * t + 0.15 * twist + 0.2 * fibre[y * N + x]!;
    }
  }
  const albedo = new Uint8Array(N * N * 4);
  const normal = new Uint8Array(N * N * 4);
  const base = [112, 14, 30];
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const i = y * N + x;
      const hv = h[i]!;
      const shade = 0.35 + 0.95 * hv;
      const tone = 0.9 + 0.2 * fibre[i]!;
      albedo[i * 4] = Math.min(255, base[0]! * shade * tone);
      albedo[i * 4 + 1] = Math.min(255, base[1]! * shade * tone);
      albedo[i * 4 + 2] = Math.min(255, base[2]! * shade * tone);
      albedo[i * 4 + 3] = 255;
      const hl = h[y * N + ((x + N - 1) % N)]!;
      const hr = h[y * N + ((x + 1) % N)]!;
      const hd = h[((y + N - 1) % N) * N + x]!;
      const hu = h[((y + 1) % N) * N + x]!;
      let nx = (hl - hr) * 2.2;
      let ny = (hd - hu) * 2.2;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      normal[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[i * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[i * 4 + 3] = 255;
    }
  }
  const albedoTex = texture.data({ width: N, height: N, data: albedo, format: "rgba8", colorSpace: "srgb" });
  const normalTex = texture.data({ width: N, height: N, data: normal, format: "rgba8", colorSpace: "linear" });
  for (const t of [albedoTex, normalTex]) {
    t.wrapS = "repeat";
    t.wrapT = "repeat";
    t.repeat = [6, 3];
    t.generateMipmaps = true;
  }
  return { albedoTex, normalTex };
}

const weave = buildWeave();

const SPHERE = 1.5;
const R = SPHERE / 2;
const GAP = 1.9;

const glass = material.pbr({
  color: "#a9d4dc",
  metallic: 0,
  roughness: 0.02,
  opacity: 0.14,
  ior: 1.5,
  clearcoat: 1,
  clearcoatRoughness: 0,
  specularIntensity: 1,
  envMapIntensity: 4
});

// inner back-face shell: darkens the silhouette like the thick edge of refracting glass
const glassShell = material.pbr({
  color: "#2d5560",
  metallic: 0,
  roughness: 0.05,
  opacity: 0.3,
  side: "back",
  envMapIntensity: 1.5
});

const metal = material.pbr({
  color: "#cfd3d8",
  metallic: 1,
  roughness: 0.38,
  anisotropy: 0.85,
  anisotropyRotation: Math.PI / 2,
  envMapIntensity: 1.6
});

const fabric = material.pbr({
  color: "#ffffff",
  texture: weave.albedoTex,
  normal: weave.normalTex,
  normalScale: 1.2,
  roughness: 1,
  metallic: 0,
  sheen: 1,
  sheenRoughness: 0.45,
  sheenColor: "#ff6a7a",
  envMapIntensity: 0.5
});

const world = scene({ background: "#a0a3a9" })
  .add(environments.studio({ preset: "softbox", intensity: 0.45, background: false }))
  .add(
    lights.key({
      name: "key",
      position: [0, 7, 5],
      target: [0, R, 0],
      intensity: 1.9,
      color: "#fff6ea",
      shadow: { mapSize: 2048, softness: 4, bias: 0.002 }
    }).runtime({ id: "key", mutable: true })
  )
  .add(lights.directional({ name: "fill", position: [-6, 3.5, 5], target: [0, R, 0], intensity: 0.5, color: "#dbe8ff", shadow: false }))
  .add(lights.directional({ name: "rim", position: [1, 4, -7], target: [0, R, 0], intensity: 1.5, color: "#ffffff", shadow: false }))
  .add(geometry.custom(buildCyclorama(), { name: "cyc-floor", material: material.pbr({ color: "#9a9da3", roughness: 0.85, metallic: 0 }) }))
  .add(primitives.sphere({ name: "glass-shell", size: SPHERE * 0.97, material: glassShell }).position(-GAP, R, 0).runtime({ id: "glass-shell", mutable: true }))
  .add(primitives.sphere({ name: "glass", size: SPHERE, material: glass }).position(-GAP, R, 0).runtime({ id: "glass", mutable: true }))
  .add(primitives.sphere({ name: "metal", size: SPHERE, material: metal }).position(0, R, 0).runtime({ id: "metal", mutable: true }))
  .add(primitives.sphere({ name: "fabric", size: SPHERE, material: fabric }).position(GAP, R, 0).runtime({ id: "fabric", mutable: true }))
  .camera(camera.perspective({ position: [2.54, 3.15, 6.97], target: [0, 0.7, 0], fov: 30 }));

const app = createAuraApp("#app", { scene: world });

type SphereName = "glass" | "metal" | "fabric";
const angles: Record<SphereName, number> = { glass: 0, metal: 0, fabric: 0 };
let selected: SphereName | null = null;
const SPIN_SPEED = 0.8; // rad/s

window.addEventListener("keydown", (e) => {
  if (e.key === "1") selected = "glass";
  else if (e.key === "2") selected = "metal";
  else if (e.key === "3") selected = "fabric";
});

const publish = (keyLightX: number) => {
  window.__TASK_STATE__ = {
    spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }],
    keyLightX,
    selected
  };
};
publish(0);

let first = true;
app.onFrame((f) => {
  const x = 4.2 * Math.sin(f.time * 0.45);
  app.nodes.require("key").setPosition(x, 7, 5);
  if (selected) angles[selected] += SPIN_SPEED * f.dt;
  (["glass", "metal", "fabric"] as const).forEach((n) => {
    app.nodes.require(n).setRotation(0, angles[n], 0);
  });
  app.nodes.require("glass-shell").setRotation(0, angles.glass, 0);
  publish(x);
  if (first) {
    first = false;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
