import { camera, createAuraApp, environments, geometry, lights, material, primitives, scene, texture } from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__?: { spheres: { name: string }[]; keyLightX: number; selected: "glass" | "metal" | "fabric" | null };
    __EVAL_READY__?: boolean;
  }
}

// ---------- Procedural cove: floor that curves up into a seamless backdrop ----------
function buildCove() {
  const profile: [number, number][] = []; // [y, z]
  const zFront = 9, zCurve = -2.5, radius = 3.2, wallTop = 10;
  for (let k = 0; k <= 10; k += 1) profile.push([0, zFront + (zCurve - zFront) * (k / 10)]);
  const arcSteps = 16;
  for (let k = 1; k <= arcSteps; k += 1) {
    const a = (k / arcSteps) * (Math.PI / 2);
    profile.push([radius - Math.cos(a) * radius, zCurve - Math.sin(a) * radius]);
  }
  profile.push([wallTop, zCurve - radius]);
  const cols = 24, xMin = -16, xMax = 16;
  const rows = profile.length;
  const positions = new Float32Array(rows * (cols + 1) * 3);
  const uvs = new Float32Array(rows * (cols + 1) * 2);
  const indices: number[] = [];
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const v = j * (cols + 1) + i;
      const x = xMin + ((xMax - xMin) * i) / cols;
      positions.set([x, profile[j]![0], profile[j]![1]], v * 3);
      uvs.set([i / cols, j / (rows - 1)], v * 2);
      if (i < cols && j < rows - 1) indices.push(v, v + 1, v + cols + 1, v + 1, v + cols + 2, v + cols + 1);
    }
  }
  const normals = geometry.computeNormals({ positions, indices });
  return geometry.define({
    positions, normals, indices, uvs,
    bounds: { min: [xMin, 0, -6], max: [xMax, wallTop, zFront] }
  });
}

// ---------- Procedural woven fabric textures ----------
function weaveCanvases(): { color: HTMLCanvasElement; height: HTMLCanvasElement } {
  const size = 256, cells = 16, cs = size / cells;
  const color = document.createElement("canvas");
  const height = document.createElement("canvas");
  color.width = color.height = height.width = height.height = size;
  const c = color.getContext("2d")!;
  const h = height.getContext("2d")!;
  c.fillStyle = "#5a0a14"; c.fillRect(0, 0, size, size);
  h.fillStyle = "#000"; h.fillRect(0, 0, size, size);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let gy = 0; gy < cells; gy += 1) {
    for (let gx = 0; gx < cells; gx += 1) {
      const warpOver = (gx + gy) % 2 === 0;
      const x = gx * cs, y = gy * cs;
      // Each cell shows either a vertical or a horizontal thread, shaded like a rounded cylinder.
      const grad = warpOver ? c.createLinearGradient(x, 0, x + cs, 0) : c.createLinearGradient(0, y, 0, y + cs);
      const base = warpOver ? [150, 22, 40] : [118, 14, 30];
      const jitter = (rnd() - 0.5) * 18;
      const shade = (f: number) => `rgb(${Math.max(0, base[0]! * f + jitter)|0},${Math.max(0, base[1]! * f)|0},${Math.max(0, base[2]! * f)|0})`;
      grad.addColorStop(0, shade(0.6)); grad.addColorStop(0.5, shade(1.1)); grad.addColorStop(1, shade(0.6));
      c.fillStyle = grad; c.fillRect(x, y, cs, cs);
      const hg = warpOver ? h.createLinearGradient(x, 0, x + cs, 0) : h.createLinearGradient(0, y, 0, y + cs);
      hg.addColorStop(0, warpOver ? "#303030" : "#202020"); hg.addColorStop(0.5, warpOver ? "#ffffff" : "#d8d8d8"); hg.addColorStop(1, warpOver ? "#303030" : "#202020");
      h.fillStyle = hg; h.fillRect(x, y, cs, cs);
    }
  }
  // Fine fibre noise.
  for (let n = 0; n < 5000; n += 1) {
    const x = rnd() * size, y = rnd() * size;
    c.fillStyle = rnd() > 0.5 ? "rgba(255,120,130,0.10)" : "rgba(0,0,0,0.18)";
    c.fillRect(x, y, 1, 1 + rnd() * 2);
  }
  return { color, height };
}

const weave = weaveCanvases();
const weaveColor = texture.canvas({ canvas: weave.color, colorSpace: "srgb" });
weaveColor.wrapS = "repeat"; weaveColor.wrapT = "repeat"; weaveColor.repeat = [2.5, 1.25];
weaveColor.generateMipmaps = true; weaveColor.minFilter = "linear-mipmap-linear"; weaveColor.magFilter = "linear"; weaveColor.anisotropy = 8;
const weaveHeight = texture.canvas({ canvas: weave.height, colorSpace: "linear" });
weaveHeight.wrapS = "repeat"; weaveHeight.wrapT = "repeat"; weaveHeight.repeat = [2.5, 1.25];
weaveHeight.generateMipmaps = true; weaveHeight.minFilter = "linear-mipmap-linear";

// ---------- Materials ----------
const glass = material.pbr({
  name: "glass", color: "#dff3ff", metallic: 0, roughness: 0.02, transmission: 1, ior: 1.5, thickness: 0.8,
  opacity: 0.28, attenuationColor: "#bfe6ff", attenuationDistance: 2, clearcoat: 1, clearcoatRoughness: 0,
  specularIntensity: 1, envMapIntensity: 2.4
});
const steel = material.pbr({
  name: "brushed-steel", color: "#c9ccd1", metallic: 1, roughness: 0.5, anisotropy: 0.9, anisotropyRotation: 0, envMapIntensity: 1.3
});
const fabric = material.pbr({
  name: "velvet", color: "#ffffff", texture: weaveColor, metallic: 0, roughness: 1,
  sheen: 1, sheenColor: "#ff6a78", sheenRoughness: 0.45, envMapIntensity: 0.5
});

const R = 0.85; // sphere radius
const spacing = 2.3;
const items = [
  { name: "glass", x: -spacing, mat: glass },
  { name: "metal", x: 0, mat: steel },
  { name: "fabric", x: spacing, mat: fabric }
] as const;

let world = scene({ background: "#8f9298" })
  .add(environments.studio({ preset: "softbox", intensity: 0.3, background: false }))
  // Large soft key (drifts side to side)
  .add(lights.key({ name: "key", position: [-3, 6, 5], target: [0, 0.6, 0], intensity: 2.8, shadow: { softness: 3, bias: 0.002 } }).runtime({ id: "key", mutable: true }))
  // Dimmer fill from the opposite side
  .add(lights.directional({ name: "fill", position: [6, 3, 4], target: [0, 0.6, 0], intensity: 0.35, color: "#e8eeff", shadow: false }))
  // Rim from behind
  .add(lights.directional({ name: "rim", position: [0, 4, -6], target: [0, 0.8, 0], intensity: 1.0, color: "#fff4e6", shadow: false }))
  .add(geometry.custom(buildCove(), { name: "floor", material: material.pbr({ color: "#9ea1a7", roughness: 0.85, metallic: 0 }) }));

for (const it of items) {
  world = world.add(primitives.sphere({ name: it.name, size: R * 2, material: it.mat }).position(it.x, R, 0).runtime({ id: it.name, mutable: true }));
}

const app = createAuraApp("#app", {
  scene: world.camera(camera.auto({ fill: 0.9, azimuth: 0.18, elevation: 0.3 }))
});

type SphereName = "glass" | "metal" | "fabric";
let selected: SphereName | null = null;
const angles: Record<SphereName, number> = { glass: 0, metal: 0, fabric: 0 };
const keyMap: Record<string, SphereName> = { Digit1: "glass", Digit2: "metal", Digit3: "fabric", Numpad1: "glass", Numpad2: "metal", Numpad3: "fabric" };
window.addEventListener("keydown", (e) => {
  const pick = keyMap[e.code] ?? (e.key === "1" ? "glass" : e.key === "2" ? "metal" : e.key === "3" ? "fabric" : undefined);
  if (pick) selected = pick;
});

const publish = (kx: number): void => {
  window.__TASK_STATE__ = { spheres: [{ name: "glass" }, { name: "metal" }, { name: "fabric" }], keyLightX: kx, selected };
};
publish(-3);

let ready = false;
app.onFrame((f) => {
  const kx = Math.sin(f.time * 0.5) * 4;
  app.nodes.require("key").setPosition(kx, 6, 5);
  if (selected) {
    angles[selected] += f.dt * 0.8;
    app.nodes.require(selected).setRotation(0, angles[selected], 0);
  }
  publish(kx);
  if (!ready) { ready = true; window.__EVAL_READY__ = true; }
});
void app.ready();
