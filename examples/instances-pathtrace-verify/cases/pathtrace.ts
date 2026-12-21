/**
 * `renderer.pathTrace` verification cases (AUDIT row 33). Each case builds a scene with one path trace node; the
 * route's main.ts wires them: `?case=<id>&backend=webgl2|webgpu`, `data-aura3d-ready` after the first frame.
 *
 * `pathTraceHandles[id]` is the case's node, so main.ts can publish `window.__diag().pathTrace = handle.stats()`
 * (backend, samples, frames, resets, lastFrameMs, denoiser, warnings). `pathTraceFrameHooks[id]` runs every frame
 * (the reset case moves the camera once). `pathTraceAppOptions[id]` are extra `createAuraApp` options.
 */
import { camera, lights, material, primitives, renderer, scene, texture, instances, environments } from "@aura3d/engine";

type Vec3 = [number, number, number];
type Builder = ReturnType<typeof renderer.pathTrace>;

export const pathTraceHandles: Record<string, Builder> = {};
export const pathTraceFrameHooks: Record<string, (app: unknown, timeSeconds: number) => void> = {};
export const pathTraceAppOptions: Record<string, object> = {};

const view = (position: Vec3, target: Vec3, fov = 45) => camera.perspective({ position, target, fov, near: 0.05, far: 200 } as never);
const pbr = (color: string, extra: Record<string, unknown> = {}) => material.pbr({ color, roughness: 0.8, ...extra } as never);

function tracer(id: string, options: Parameters<typeof renderer.pathTrace>[0] = {}): Builder {
  const handle = renderer.pathTrace({ name: id, maxBounces: 6, maxSamples: 2048, ...options });
  pathTraceHandles[id] = handle;
  return handle;
}

/** Cornell-style room: diffuse colour bleeding, an emissive ceiling panel, a mirror sphere and a glass sphere. */
function cornell(id: string, denoise: "hush" | "oidn" | "none") {
  return scene()
    .add(primitives.box({ name: "floor", size: [4, 0.1, 4], position: [0, -0.05, 0], material: pbr("#d8d8d8") }))
    .add(primitives.box({ name: "ceiling", size: [4, 0.1, 4], position: [0, 4.05, 0], material: pbr("#d8d8d8") }))
    .add(primitives.box({ name: "back", size: [4, 4, 0.1], position: [0, 2, -2.05], material: pbr("#d8d8d8") }))
    .add(primitives.box({ name: "left-red", size: [0.1, 4, 4], position: [-2.05, 2, 0], material: pbr("#c0281e") }))
    .add(primitives.box({ name: "right-green", size: [0.1, 4, 4], position: [2.05, 2, 0], material: pbr("#2a9a3a") }))
    .add(primitives.box({ name: "lamp", size: [1.2, 0.02, 1.2], position: [0, 3.99, 0], material: pbr("#ffffff", { emissive: "#ffffff", emissiveIntensity: 12 }) }))
    .add(primitives.sphere({ name: "mirror", size: [1.2, 1.2, 1.2], position: [-0.8, 0.6, -0.5], material: pbr("#ffffff", { metallic: 1, roughness: 0.04 }) }))
    .add(primitives.sphere({ name: "glass", size: [1.1, 1.1, 1.1], position: [0.85, 0.55, 0.5], material: pbr("#ffffff", { transmission: 1, ior: 1.5, roughness: 0.02 }) }))
    .add(lights.ambient({ intensity: 0 }))
    .add(tracer(id, { denoise }))
    .camera(view([0, 2, 7.2], [0, 1.9, 0], 42));
}

function checker(size = 64, a = [230, 230, 230, 255], b = [40, 60, 160, 255], alphaHoles = false): ReturnType<typeof texture.data> {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const on = ((x >> 3) + (y >> 3)) % 2 === 0;
    const c = on ? a : b;
    const o = (y * size + x) * 4;
    data[o] = c[0]!; data[o + 1] = c[1]!; data[o + 2] = c[2]!;
    data[o + 3] = alphaHoles ? (Math.hypot(x % 16 - 8, y % 16 - 8) < 5 ? 0 : 255) : 255;
  }
  return texture.data({ width: size, height: size, data, colorSpace: "srgb" } as never);
}

function bumps(size = 64): ReturnType<typeof texture.data> {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const nx = Math.sin((x / size) * Math.PI * 8) * 0.6;
    const o = (y * size + x) * 4;
    data[o] = Math.round((nx * 0.5 + 0.5) * 255); data[o + 1] = 128; data[o + 2] = 230; data[o + 3] = 255;
  }
  return texture.data({ width: size, height: size, data, colorSpace: "linear" } as never);
}

export const pathTraceCases: Record<string, () => ReturnType<typeof scene>> = {
  "pt-cornell": () => cornell("pt-cornell", "hush"),
  "pt-cornell-oidn": () => cornell("pt-cornell-oidn", "oidn"),
  "pt-cornell-raw": () => cornell("pt-cornell-raw", "none"),

  /** Textured PBR: base-colour checker, normal map ridges, an emissive textured panel, under the sun + hemisphere sky. */
  "pt-textured": () => scene()
    .add(primitives.plane({ name: "ground", size: [12, 1, 12], material: pbr("#ffffff", { texture: checker(), roughness: 0.6 }) }))
    .add(primitives.box({ name: "ridged", size: [1.6, 1.6, 1.6], position: [-1.2, 0.8, 0], material: pbr("#ffffff", { normal: bumps(), roughness: 0.35 }) }))
    .add(primitives.box({ name: "screen", size: [1.6, 1, 0.1], position: [1.4, 0.9, -0.6], material: pbr("#000000", { emissiveMap: checker(32, [255, 180, 40, 255], [20, 20, 20, 255]), emissive: "#ffffff", emissiveIntensity: 4 }) }))
    .add(lights.sun({ elevationDeg: 40, azimuthDeg: 30, intensity: 3 }))
    .add(lights.hemisphere({ skyColor: "#8fb4ff", groundColor: "#3a3020", intensity: 0.6 }))
    .add(tracer("pt-textured", { denoise: "oidn" }))
    .camera(view([0, 2.8, 6], [0, 0.6, 0], 50)),

  /** Point, spot and rect-area lights with ray-traced shadows over a grey floor. */
  "pt-lights": () => scene()
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: pbr("#9a9a9a") }))
    .add(primitives.sphere({ name: "ball", size: [1, 1, 1], position: [0, 0.5, 0], material: pbr("#e0e0e0", { roughness: 0.4 }) }))
    .add(primitives.box({ name: "pillar", size: [0.4, 2, 0.4], position: [-2, 1, -1], material: pbr("#c8b090") }))
    .add(lights.point({ position: [-2.5, 2.2, 1.5], color: "#ff6040", intensity: 25, distance: 12 }))
    .add(lights.spot({ position: [2.5, 4, 1], target: [0.5, 0, 0], angle: 0.45, penumbra: 0.3, color: "#60a0ff", intensity: 80, distance: 15 }))
    .add(lights.rect({ position: [0, 3, -3], target: [0, 0, 0], width: 2.5, height: 1, color: "#ffffff", intensity: 8 }))
    .add(tracer("pt-lights"))
    .camera(view([0, 3.2, 7], [0, 0.5, 0], 50)),

  /** 400 instanced crates with an alpha cut-out material: per-instance BLAS sharing and alpha-tested hits and shadows. */
  "pt-instanced-alpha": () => {
    const transforms = Array.from({ length: 400 }, (_, i) => ({ position: [(i % 20) * 1.1 - 10.5, 0.5, Math.floor(i / 20) * 1.1 - 16] as Vec3, rotation: [0, i * 0.37, 0] as Vec3 }));
    return scene()
      .add(primitives.plane({ name: "ground", size: [40, 1, 40], material: pbr("#7a7a6a") }))
      .add(instances.box({ name: "crates", size: [0.8, 0.8, 0.8], transforms, material: pbr("#ffffff", { texture: checker(64, [200, 140, 80, 255], [120, 70, 40, 255], true), alphaMode: "mask", alphaCutoff: 0.5, doubleSided: true }) }))
      .add(lights.sun({ elevationDeg: 35, azimuthDeg: 50, intensity: 3 }))
      .add(lights.hemisphere({ skyColor: "#a0c0ff", groundColor: "#404030", intensity: 0.5 }))
      .add(tracer("pt-instanced-alpha", { samplesPerFrame: 1 }))
      .camera(view([0, 6, 8], [0, 0, -6], 55));
  },

  /** Image-based lighting from a built-in environment: rough and smooth metal spheres reflect it. */
  "pt-environment": () => scene()
    .add(environments.studio() as never)
    .add(primitives.sphere({ name: "chrome", size: [1.4, 1.4, 1.4], position: [-0.9, 0.7, 0], material: pbr("#ffffff", { metallic: 1, roughness: 0.05 }) }))
    .add(primitives.sphere({ name: "brushed", size: [1.4, 1.4, 1.4], position: [0.9, 0.7, 0], material: pbr("#d4a060", { metallic: 1, roughness: 0.45 }) }))
    .add(primitives.plane({ name: "floor", size: [10, 1, 10], material: pbr("#606060", { roughness: 0.5 }) }))
    .add(tracer("pt-environment"))
    .camera(view([0, 1.6, 5], [0, 0.7, 0], 45)),

  /** Accumulation reset: the camera moves at t = 3 s and then holds still again. */
  "pt-reset": () => {
    let moved = false;
    pathTraceFrameHooks["pt-reset"] = (app, t) => {
      const cam = (app as { camera?: { setPose?(pose: { position: Vec3; target: Vec3 }, o?: { cut?: boolean }): void } }).camera;
      if (t > 3 && !moved) { moved = true; cam?.setPose?.({ position: [1.5, 2, 6.8], target: [0, 1.9, 0] }, { cut: true }); }
    };
    const s = cornell("pt-reset", "hush");
    return s;
  },

  /** Low quality tier: half-resolution trace, three bounces. */
  "pt-low-tier": () => cornell("pt-low-tier", "hush")
};

pathTraceAppOptions["pt-low-tier"] = { renderer: { quality: "low" } };
