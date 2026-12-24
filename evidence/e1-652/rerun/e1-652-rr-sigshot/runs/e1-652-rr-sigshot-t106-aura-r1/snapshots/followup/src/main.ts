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

// ---------- seamless cyclorama: flat floor curving up into the backdrop ----------
function cyclorama() {
  const halfW = 14;
  const zFront = 9;
  const zCurve = -3.5; // where the floor starts to curve
  const radius = 4;
  const wallTop = 12;
  const prof: [number, number][] = []; // [y, z]
  prof.push([0, zFront]);
  prof.push([0, zCurve]);
  const arcSteps = 24;
  for (let i = 1; i <= arcSteps; i += 1) {
    const a = (i / arcSteps) * (Math.PI / 2);
    prof.push([radius - Math.cos(a) * radius, zCurve - Math.sin(a) * radius]);
  }
  prof.push([wallTop, zCurve - radius]);
  const cols = 8;
  const positions = new Float32Array(prof.length * (cols + 1) * 3);
  const indices: number[] = [];
  for (let j = 0; j < prof.length; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const x = -halfW + (i / cols) * halfW * 2;
      const p = prof[j]!;
      positions.set([x, p[0], p[1]], (j * (cols + 1) + i) * 3);
      if (i < cols && j < prof.length - 1) {
        const v = j * (cols + 1) + i;
        const w = v + cols + 1;
        // profile runs from front (+z) to back (-z); faces point up / toward camera
        indices.push(v, v + 1, w, v + 1, w + 1, w);
      }
    }
  }
  let normals = geometry.computeNormals({ positions, indices });
  // make sure normals face up/forward
  if ((normals[1] ?? 0) < 0) {
    indices.length = 0;
    for (let j = 0; j < prof.length - 1; j += 1) {
      for (let i = 0; i < cols; i += 1) {
        const v = j * (cols + 1) + i;
        const w = v + cols + 1;
        indices.push(v, w, v + 1, v + 1, w, w + 1);
      }
    }
    normals = geometry.computeNormals({ positions, indices });
  }
  return geometry.define({
    positions,
    normals,
    indices,
    bounds: { min: [-halfW, 0, zCurve - radius], max: [halfW, wallTop, zFront] }
  });
}

// ---------- procedural woven velvet/wool texture ----------
function weaveTextures() {
  const W = 1024;
  const H = 512;
  const cell = 16;
  const color = new Uint8Array(W * H * 4);
  const height = new Uint8Array(W * H * 4);
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  void rnd;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      const fx = ((x % cell) + 0.5) / cell; // 0..1 inside cell
      const fy = ((y % cell) + 0.5) / cell;
      const warpOver = (cx + cy) % 2 === 0; // horizontal vs vertical thread on top
      // thread profile: rounded across its width, fades toward crossing ends
      const across = warpOver ? Math.sin(fy * Math.PI) : Math.sin(fx * Math.PI);
      const along = warpOver ? Math.sin(fx * Math.PI) : Math.sin(fy * Math.PI);
      const h = Math.pow(across, 0.7) * (0.55 + 0.45 * Math.pow(along, 0.5));
      const fuzz = 0.5 + 0.5 * Math.sin(x * 1.7 + y * 0.9) * Math.sin(y * 2.3 - x * 0.4);
      const shade = 0.55 + 0.45 * h;
      const v = shade * (0.95 + 0.05 * fuzz);
      const i = (y * W + x) * 4;
      color[i] = Math.min(255, Math.round(130 * v + 10));
      color[i + 1] = Math.round(8 * v + 2);
      color[i + 2] = Math.round(16 * v + 4);
      color[i + 3] = 255;
      const hv = Math.round(255 * Math.min(1, h * (0.9 + 0.1 * fuzz)));
      height[i] = hv;
      height[i + 1] = hv;
      height[i + 2] = hv;
      height[i + 3] = 255;
    }
  }
  return {
    color: texture.data({ width: W, height: H, data: color, format: "rgba8", colorSpace: "srgb" }),
    height: texture.data({ width: W, height: H, data: height, format: "rgba8", colorSpace: "linear" })
  };
}

const weave = weaveTextures();

const R = 0.85;
const SPACING = 2.4;
const spheres = [
  {
    name: "glass",
    x: -SPACING,
    material: material.physical({
      color: "#ffffff",
      metallic: 0,
      roughness: 0.03,
      transmission: 1,
      ior: 1.5,
      thickness: 1.0,
      opacity: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.0,
      attenuationColor: "#d4eef5",
      attenuationDistance: 6,
      envMapIntensity: 3.5
    })
  },
  {
    name: "metal",
    x: 0,
    material: material.pbr({
      color: "#c5c9cf",
      metallic: 1,
      roughness: 0.42,
      anisotropy: 1,
      anisotropyRotation: 0,
      envMapIntensity: 1.4
    })
  },
  {
    name: "fabric",
    x: SPACING,
    material: material.pbr({
      color: "#ffffff",
      texture: weave.color,
      metallic: 0,
      roughness: 1,
      sheen: 1,
      sheenRoughness: 0.5,
      sheenColor: "#ff8a80",
      envMapIntensity: 0.35
    })
  }
] as const;

let world = scene({ background: "#c9ccd1" })
  .add(environments.studio({ preset: "softbox", intensity: 0.25, background: false }))
  .add(
    lights.key({
      name: "key",
      position: [-4, 7, 6],
      target: [0, 0.8, 0],
      intensity: 1.9,
      color: "#fff6ea",
      shadow: true
    }).runtime({ id: "key", mutable: true })
  )
  .add(
    lights.directional({
      name: "fill",
      position: [6, 3.5, 5],
      target: [0, 0.8, 0],
      intensity: 0.35,
      color: "#dbe7ff"
    })
  )
  .add(
    lights.directional({
      name: "rim",
      position: [0, 5, -7],
      target: [0, 0.8, 0],
      intensity: 0.9,
      color: "#ffffff"
    })
  )
  .add(lights.hemisphere({ skyColor: "#ffffff", groundColor: "#b8bcc2", intensity: 0.08 }))
  .add(
    geometry.custom(cyclorama(), {
      name: "floor",
      material: material.pbr({ color: "#7d8087", roughness: 0.9, metallic: 0 })
    })
  );

for (const s of spheres) {
  world = world.add(
    primitives
      .sphere({ name: s.name, size: R * 2, material: s.material, castShadow: true })
      .position(s.x, R, 0)
      .runtime({ id: s.name, mutable: true })
  );
}

const app = createAuraApp("#app", {
  scene: world
    .add(effects.bloom({ intensity: 0.15, threshold: 0.95, radius: 0.3 }))
    .camera(camera.perspective({ position: [0, 2.8, 8.2], target: [0, 0.8, 0], fov: 32 }))
});

const state: {
  spheres: { name: string }[];
  keyLightX: number;
  selected: SphereName | null;
} = {
  spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }],
  keyLightX: -4,
  selected: null
};
window.__TASK_STATE__ = state;

const keyMap: Record<string, SphereName> = {
  Digit1: "glass",
  Digit2: "metal",
  Digit3: "fabric",
  Numpad1: "glass",
  Numpad2: "metal",
  Numpad3: "fabric"
};
window.addEventListener("keydown", (e) => {
  const name = keyMap[e.code] ?? (e.key === "1" ? "glass" : e.key === "2" ? "metal" : e.key === "3" ? "fabric" : undefined);
  if (name) state.selected = name;
});

const angles: Record<SphereName, number> = { glass: 0, metal: 0, fabric: 0 };
const SPIN_SPEED = 0.8; // rad/s

app.onFrame((f) => {
  if (state.selected) {
    angles[state.selected] += SPIN_SPEED * f.dt;
    app.nodes.get(state.selected)?.setRotation(0, angles[state.selected], 0);
  }
  const x = Math.sin(f.time * 0.5) * 5;
  state.keyLightX = x;
  app.nodes.get("key")?.setPosition(x, 7, 6);
  window.__TASK_STATE__ = state;
});

void app.ready().then(() => {
  window.__EVAL_READY__ = true;
});
