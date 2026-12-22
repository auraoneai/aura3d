/**
 * `renderer.pathTrace` verification cases (AUDIT row 33). Each case builds a scene with one path trace node; the
 * route's main.ts wires them: `?case=<id>&backend=webgl2|webgpu`, `data-aura3d-ready` after the first frame.
 *
 * `pathTraceHandles[id]` is the case's node, so main.ts can publish `window.__diag().pathTrace = handle.stats()`
 * (backend, samples, frames, resets, lastFrameMs, denoiser, warnings). `pathTraceFrameHooks[id]` runs every frame
 * (the reset case moves the camera once). `pathTraceAppOptions[id]` are extra `createAuraApp` options.
 */
import { attachRootRenderSource, camera, cameras, lights, material, primitives, renderer, scene, texture, instances, environments } from "@aura3d/engine";
import { Geometry, PBRMaterial, VertexBuffer, VertexFormat } from "@aura3d/engine/renderer";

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

  /**
   * Custom shader material (`material.custom`): camera rays show its own stripe shader; the mirror sphere and the floor
   * bounce see it through its declared colour uniform `baseColor` (orange).
   */
  "pt-custom-material": () => scene()
    .add(primitives.plane({ name: "floor", size: [10, 1, 10], material: pbr("#d0d0d0") }))
    .add(primitives.sphere({ name: "striped", size: [1.4, 1.4, 1.4], position: [-0.9, 0.7, 0], material: material.custom({
      glsl: {
        vertex: `out vec3 vP; void main() { vP = position; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`,
        fragment: `in vec3 vP; out vec4 outColor; uniform vec3 baseColor;
void main() { float s = step(0.5, fract(vP.y * 6.0)); outColor = vec4(mix(baseColor, vec3(0.05, 0.1, 0.6), s), 1.0); }`
      },
      wgsl: {
        vertex: `/* @aura3d-bindings */
struct Striped { @builtin(position) position: vec4<f32>, @location(0) p: vec3<f32> };
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> Striped {
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  var out: Striped;
  out.position = vec4<f32>(clip.xy, (clip.z + clip.w) * 0.5, clip.w); out.p = a_position;
  return out;
}`,
        fragment: `/* @aura3d-bindings */
@fragment fn fs_main(@location(0) p: vec3<f32>) -> @location(0) vec4<f32> {
  let s = step(0.5, fract(p.y * 6.0));
  return vec4<f32>(mix(aura.u_baseColor.xyz, vec3<f32>(0.05, 0.1, 0.6), s), 1.0);
}`
      },
      uniforms: { baseColor: { type: "vec3", value: [1, 0.45, 0.05] } }
    } as never) }))
    .add(primitives.sphere({ name: "mirror", size: [1.4, 1.4, 1.4], position: [0.9, 0.7, 0], material: pbr("#ffffff", { metallic: 1, roughness: 0.03 }) }))
    .add(lights.sun({ elevationDeg: 45, azimuthDeg: 20, intensity: 3 }))
    .add(lights.hemisphere({ skyColor: "#a0c0ff", groundColor: "#404040", intensity: 0.4 }))
    .add(tracer("pt-custom-material"))
    .camera(view([0, 1.4, 5], [0, 0.7, 0], 45)),

  /**
   * GPU-only vertex stream (WebGL2 `BorrowedWebGLVertexStream`; the API exists only on WebGL2 devices): a box whose
   * positions live only in a WebGL buffer is attached through `attachRootRenderSource`; it appears in the trace once
   * the fenced readback lands (`pathTrace.pendingGeometry` returns to 0).
   */
  "pt-gpu-stream": () => {
    pathTraceFrameHooks["pt-gpu-stream"] = (app) => attachBorrowedBox(app);
    return scene()
      .add(primitives.plane({ name: "floor", size: [10, 1, 10], material: pbr("#c8c8c8") }))
      .add(primitives.sphere({ name: "ref", size: [0.8, 0.8, 0.8], position: [1.4, 0.4, 0], material: pbr("#4060e0") }))
      .add(lights.sun({ elevationDeg: 40, azimuthDeg: 30, intensity: 3 }))
      .add(tracer("pt-gpu-stream"))
      .camera(view([0, 2, 5.5], [0, 0.5, 0], 45));
  },

  /** cameras.stereo: both eyes traced with their own accumulation (side by side). */
  "pt-stereo": () => cornell("pt-stereo", "hush").add(cameras.stereo({ eyeSeparation: 0.2, focus: 7 }) as never),

  /** cameras.array: four quadrant views of the room from different cameras, each traced independently. */
  "pt-camera-array": () => cornell("pt-camera-array", "hush").add(cameras.array({
    cameras: [
      { id: "front", viewport: { x: 0, y: 0.5, width: 0.5, height: 0.5 } },
      { id: "left", viewport: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, camera: { position: [-1.5, 2, 6.5], target: [0, 1.5, 0] } },
      { id: "high", viewport: { x: 0, y: 0, width: 0.5, height: 0.5 }, camera: { position: [0, 3.5, 6], target: [0, 1, 0] } },
      { id: "right", viewport: { x: 0.5, y: 0, width: 0.5, height: 0.5 }, camera: { position: [1.5, 1.5, 6.5], target: [0, 1.5, 0] } }
    ]
  } as never) as never),

  /** Low quality tier: half-resolution trace, five bounces. */
  "pt-low-tier": () => cornell("pt-low-tier", "hush")
};

pathTraceAppOptions["pt-low-tier"] = { renderer: { quality: "low" } };

let borrowedAttached = false;
/** Creates a box whose positions exist only in a WebGL buffer and draws it through the app's root render source. */
function attachBorrowedBox(app: unknown): void {
  if (borrowedAttached) return;
  const renderer = (app as Record<symbol, { device?: { kind?: string; generation?: number; withExternalContext?<T>(f: (gl: WebGL2RenderingContext) => T): T } } | undefined>)[Symbol.for("a3d.prd01.renderer")];
  const device = renderer?.device;
  const canvas = document.querySelector("canvas");
  if (!device?.withExternalContext || device.kind !== "webgl2" || !canvas) return;
  borrowedAttached = true;
  const corners: number[][] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => corners.push(a, b, c, a, c, d);
  const p = (x: number, y: number, z: number) => [x * 0.6 - 0.9, y * 0.6 + 0.6, z * 0.6];
  quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)); quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1));
  quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)); quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1));
  quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)); quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1));
  // Position and normal per vertex (a lit material needs normals): the face normal of each triangle pair.
  const faces = [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]];
  const data = new Float32Array(corners.flatMap((corner, i) => [...corner, ...faces[Math.floor(i / 6)]!]));
  const handle = device.withExternalContext((gl) => {
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return buffer;
  });
  const vertices = new VertexBuffer(VertexFormat.P3N3, corners.length, 0, {
    device: device as never, handle, generation: device.generation ?? 1, bounds: { min: [-1.5, 0, -0.6], max: [-0.3, 1.2, 0.6] }
  });
  const item = { geometry: new Geometry(vertices), material: new PBRMaterial({ baseColor: [0.9, 0.2, 0.2, 1], roughness: 0.5 }) };
  attachRootRenderSource(canvas as HTMLCanvasElement, { source: { collectRenderItems: () => [item] } as never }, app as object);
}
