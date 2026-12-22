import type {
  AuraApp,
  AuraAppTarget,
  AuraCameraSpec,
  AuraColor,
  AuraCreateAppOptions,
  AuraDiagnostics,
  AuraFrameCallback,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraSceneNode,
  AuraSceneSnapshot
} from "../nodes/types.js";
import type { AuraReadyOutcome, AuraRenderTermination } from "../nodes/types/runtime.js";
import type { AuraSceneBuilder } from "../nodes/scene.js";
import { lookAtColumns, multiplyMat4 } from "../nodeTransformMath.js";
import { parseMinimalSrgb, primitiveSize, srgbToLinearChannelPure } from "../sceneMathCore.js";
import { collectLocalNodes, localNodeHandle, localNodeRegistry, localNodeWorld, type LocalNode, type LocalNodeHost } from "./localNodes.js";

/** Exact WebGL2 resource counts for the minimal direct-path kernel (`{0,0,1,2}`). */
export interface DirectWebGL2ResourceCounts {
  readonly framebuffers: number;
  readonly renderbuffers: number;
  readonly programs: number;
  readonly shaders: number;
}

/** Primitive fields that need the full renderer. */
const FULL_PRIMITIVE_FIELDS = "params geometry text3D lod instances instanceColors physics animation interaction lookAt";
const anySet = (value: object, fields: string): boolean => fields.split(" ").some((field) => (value as Record<string, unknown>)[field] !== undefined);
const MINIMAL_PRIMITIVES: ReadonlySet<string> = new Set(["box", "sphere", "plane"]);

/** Shader text of a material that lights, samples or discards. */
const LIT_SHADER = /a3dEnvDiffuse|a3dHemiLight|nDotL|u_clSpecular|clToonBand|clSoftThreshold|vClNormal|vClColor|discard|texture(Lod)?\(|texelFetch\(/;

/** Unwrap either an `AuraSceneBuilder` or a plain `AuraSceneSnapshot` without importing `scene.ts`. */
export function normalizeMinimalSnapshot(sceneInput: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneSnapshot {
  if (sceneInput && typeof sceneInput === "object") {
    const maybe = sceneInput as { readonly toJSON?: unknown; readonly snapshot?: unknown };
    if (typeof maybe.toJSON === "function") {
      return (maybe.toJSON as () => AuraSceneSnapshot)();
    }
    if (typeof maybe.snapshot === "function") {
      return (maybe.snapshot as () => AuraSceneSnapshot)();
    }
  }
  return sceneInput as AuraSceneSnapshot;
}

type Rgb = readonly [number, number, number];

/** sRGB channels of a colour; `fallback` for one that is missing or that raw scene JSON spelled wrong. */
function parseColorSrgb(input: AuraColor | undefined, fallback: Rgb): Rgb {
  if (input === undefined || input === null) return fallback;
  try {
    const [r, g, b] = parseMinimalSrgb(input);
    return [r, g, b];
  } catch {
    return fallback;
  }
}

const isRgb = (value: unknown): value is Rgb => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Material fields that need the full renderer. */
const FULL_MATERIAL_FIELDS = "clipping blend blendEquation clearcoat roughness metalness metallic map normalMap envMap emissive emissiveMap aoMap lightMap alphaMap shader";

function isMinimalBasicMaterial(materialSpec: AuraMaterialSpec | undefined): boolean {
  if (!materialSpec || typeof materialSpec !== "object") return false;
  const mat = materialSpec as Record<string, unknown>;
  if (
    anySet(mat, FULL_MATERIAL_FIELDS) ||
    mat.transparent === true || mat.wireframe === true || mat.vertexColors === true ||
    (typeof mat.opacity === "number" && mat.opacity < 1) ||
    (mat.alphaMode !== undefined && mat.alphaMode !== "opaque") ||
    (typeof mat.transmission === "number" && mat.transmission > 0) ||
    (typeof mat.alphaTest === "number" && mat.alphaTest > 0)
  ) {
    return false;
  }

  // Plain synthetic basic/unlit spec.
  if (mat.kind === "basic" || mat.kind === "unlit") {
    return true;
  }

  // `material.basic({ color })` emitted by `buildClassicMaterial("basic", ...)`.
  if (mat.kind === "custom" && mat.custom && typeof mat.custom === "object") {
    const custom = mat.custom as Record<string, unknown>;
    if (custom.transparent === true) return false;
    if (anySet(custom, "wireframe depthWrite depthTest")) return false;
    const aliases = custom.uniformAliases as Record<string, unknown> | undefined;
    const uniforms = custom.uniforms as Record<string, { readonly type?: unknown; readonly value?: unknown } | undefined> | undefined;
    const fragment = (custom.glsl as { readonly fragment?: unknown } | undefined)?.fragment;
    return Object.keys(aliases ?? {}).length === 2 && aliases?.color === "clColor" && aliases.opacity === "clOpacity"
      && Object.keys(uniforms ?? {}).length === 2 && uniforms?.clColor?.type === "vec3" && isRgb(uniforms.clColor.value)
      && uniforms.clOpacity?.type === "f32" && uniforms.clOpacity.value === 1
      && typeof fragment === "string" && !LIT_SHADER.test(fragment);
  }

  return false;
}

function linearColor(color: AuraColor | undefined): Rgb {
  const [r, g, b] = parseColorSrgb(color, [1, 1, 1]);
  return [srgbToLinearChannelPure(r), srgbToLinearChannelPure(g), srgbToLinearChannelPure(b)];
}

type CustomSpec = { readonly uniforms?: Readonly<Record<string, { readonly value?: unknown } | undefined>>; readonly side?: unknown };

/** Linear colour and drawn faces of a material the kernel accepts. */
function materialColor(material: AuraMaterialSpec | undefined): Rgb {
  const value = (material?.custom as CustomSpec | undefined)?.uniforms?.clColor?.value;
  return isRgb(value) ? value : linearColor(material?.color as AuraColor | undefined);
}

function materialSide(material: AuraMaterialSpec | undefined): "front" | "back" | "double" {
  const side = (material?.custom as CustomSpec | undefined)?.side ?? material?.side;
  return side === "back" || side === "double" ? side : "front";
}

/**
 * Returns `true` iff this mount qualifies for the zero-overhead minimal WebGL2 direct-path boot kernel:
 * 1. Requested backend is `"webgl2"` (or omitted) AND `options.effects === false`.
 * 2. Environment is explicitly `environments.none()` (no HDRI, no embedded neutral/softbox IBL).
 * 3. Every node is a basic unlit primitive (`box`/`sphere`/`plane` using `material.basic`) or unshadowed basic light
 *    with no shadows, PBR, glTF models, post-processing, physics, particles, XR, or compute.
 */
export function isMinimalDirectWebGL2Scene(
  snapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions
): boolean {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.nodes)) return false;
  if (!options || options.effects !== false) return false;
  if (options.worker) return false;
  if (options.renderer?.output !== undefined) return false;
  if (options.renderer?.backend !== undefined && options.renderer.backend !== "webgl2") return false;
  if (options.renderer?.qualityProfile === "experimental-webgpu") return false;
  if (options.renderer?.mode !== undefined && options.renderer.mode !== "production") return false;
  if (options.quality !== undefined && options.quality !== "auto" && options.quality !== "safe-basic") return false;
  if (
    options.diagnostics &&
    typeof options.diagnostics === "object" &&
    (options.diagnostics as { readonly overlay?: unknown }).overlay === true
  ) {
    return false;
  }
  const optRecord = options as unknown as Record<string, unknown>;
  if (anySet(optRecord, "physics output xr loading assets qualityRebuild formatRegistry onAssetError")) return false;
  if (anySet(snapshot, "backgroundImage clipping overrideMaterial timeline physics")) return false;
  if (snapshot.camera) {
    const cam = snapshot.camera as AuraCameraSpec & Record<string, unknown>;
    if (cam.mode !== undefined && cam.mode !== "perspective") return false;
    if (anySet(cam, "viewOffset focalLength filmOffset")) return false;
  }

  let hasNoneEnvironment = false;
  let primitiveCount = 0;

  const inspectNodes = (nodes: readonly AuraSceneNode[]): boolean => {
    for (const raw of nodes) {
      if (!raw || typeof raw !== "object") return false;
      const node = raw as unknown as Record<string, unknown>;
      const kind = node.kind;
      if (kind === "group") {
        if (anySet(node, "physics animation clipping")) return false;
        const children = node.children;
        if (!Array.isArray(children) || !inspectNodes(children as readonly AuraSceneNode[])) return false;
        continue;
      }
      if (kind === "environment") {
        if (node.environment !== "none" || node.background === true || anySet(node, "preset url texture")) return false;
        hasNoneEnvironment = true;
        continue;
      }
      if (kind === "light") {
        if (node.shadow !== undefined && node.shadow !== false) return false;
        if (node.castShadow === true) return false;
        continue;
      }
      if (kind === "primitive") {
        const prim = node.primitive;
        if (typeof prim !== "string" || !MINIMAL_PRIMITIVES.has(prim)) return false;
        if (anySet(node, FULL_PRIMITIVE_FIELDS) || node.castShadow === true) return false;
        if (!isMinimalBasicMaterial(node.material as AuraMaterialSpec | undefined)) return false;
        primitiveCount += 1;
        continue;
      }
      return false;
    }
    return true;
  };

  if (!inspectNodes(snapshot.nodes)) return false;
  return hasNoneEnvironment && primitiveCount > 0;
}

// ---------------------------------------------------------------------------
// Minimal WebGL2 geometry & math helpers
// ---------------------------------------------------------------------------

interface PrimitiveMeshData {
  readonly positions: Float32Array;
  readonly indices: Uint16Array;
}

function buildBoxMesh(): PrimitiveMeshData {
  const positions = new Float32Array([
    -0.5, -0.5,  0.5,
     0.5, -0.5,  0.5,
     0.5,  0.5,  0.5,
    -0.5,  0.5,  0.5,
    -0.5, -0.5, -0.5,
     0.5, -0.5, -0.5,
     0.5,  0.5, -0.5,
    -0.5,  0.5, -0.5
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3, // +Z
    5, 4, 7, 5, 7, 6, // -Z
    1, 5, 6, 1, 6, 2, // +X
    4, 0, 3, 4, 3, 7, // -X
    3, 2, 6, 3, 6, 7, // +Y
    4, 5, 1, 4, 1, 0  // -Y
  ]);
  return { positions, indices };
}

function buildPlaneMesh(): PrimitiveMeshData {
  const positions = new Float32Array([
    -0.5, 0,  0.5,
     0.5, 0,  0.5,
     0.5, 0, -0.5,
    -0.5, 0, -0.5
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  return { positions, indices };
}

function buildSphereMesh(widthSegments = 24, heightSegments = 16): PrimitiveMeshData {
  const radius = 0.5;
  const vertCount = (heightSegments + 1) * (widthSegments + 1);
  const positions = new Float32Array(vertCount * 3);
  let p = 0;
  for (let iy = 0; iy <= heightSegments; iy += 1) {
    const v = iy / heightSegments;
    const theta = v * Math.PI;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    for (let ix = 0; ix <= widthSegments; ix += 1) {
      const u = ix / widthSegments;
      const phi = u * Math.PI * 2;
      positions[p++] = -radius * Math.cos(phi) * sinTheta;
      positions[p++] = radius * cosTheta;
      positions[p++] = radius * Math.sin(phi) * sinTheta;
    }
  }
  const indices: number[] = [];
  const stride = widthSegments + 1;
  for (let iy = 0; iy < heightSegments; iy += 1) {
    for (let ix = 0; ix < widthSegments; ix += 1) {
      const a = iy * stride + ix + 1;
      const b = iy * stride + ix;
      const c = (iy + 1) * stride + ix;
      const d = (iy + 1) * stride + ix + 1;
      if (iy !== 0) indices.push(a, b, d);
      if (iy !== heightSegments - 1) indices.push(b, c, d);
    }
  }
  return { positions, indices: new Uint16Array(indices) };
}

function setPerspective(out: Float32Array, fovDeg: number, aspect: number, near: number, far: number): void {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / (aspect > 0 ? aspect : 1);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

type Vec3 = readonly [number, number, number];

/** View matrix looking from `eye` to `target`; `roll` turns the camera about its view axis, like `cameraUpWithRoll`. */
function setView(out: Float32Array, eye: Vec3, target: Vec3, up: Vec3, roll: number | undefined): void {
  const [x, y, z] = lookAtColumns(eye, target, up), angle = typeof roll === "number" && Number.isFinite(roll) ? roll : 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  const axes = [x.map((v, i) => v * c - y[i]! * s), y.map((v, i) => v * c + x[i]! * s), z];
  out[15] = 1;
  axes.forEach((axis, row) => {
    out[12 + row] = 0;
    axis.forEach((v, i) => {
      out[i * 4 + row] = v;
      out[12 + row]! -= v * eye[i]!;
    });
  });
}

const DIRECT_VERTEX_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "layout(location = 0) in vec3 aPosition;",
  "uniform mat4 uMvp;",
  "void main() {",
  "  gl_Position = uMvp * vec4(aPosition, 1.0);",
  "}"
].join("\n");

const DIRECT_FRAGMENT_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform vec4 uColor;",
  "out vec4 outColor;",
  "vec3 linearToSrgb(vec3 c) {",
  "  vec3 clamped = max(c, vec3(0.0));",
  "  vec3 lo = clamped * 12.92;",
  "  vec3 hi = 1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055;",
  "  return mix(lo, hi, step(vec3(0.0031308), clamped));",
  "}",
  "void main() {",
  "  outColor = vec4(linearToSrgb(uColor.rgb), uColor.a);",
  "}"
].join("\n");

type KernelPrimitive = "box" | "sphere" | "plane";

/** One draw: a primitive with its world matrix, linear colour and faces, refreshed when a node changes. */
interface KernelDraw {
  readonly mesh: GpuMeshHandles;
  readonly matrix: Float32Array;
  readonly color: Rgb;
  readonly side: "front" | "back" | "double";
}

interface GpuMeshHandles {
  readonly vao: WebGLVertexArrayObject | null;
  readonly vbo: WebGLBuffer | null;
  readonly ibo: WebGLBuffer | null;
  readonly indexCount: number;
  readonly triangles: number;
}

function resolveKernelCanvas(target: AuraAppTarget, pixelRatio: number): HTMLCanvasElement | undefined {
  let element: Partial<HTMLCanvasElement> | null = target as HTMLCanvasElement;
  if (typeof target === "string") {
    const missing = `Aura3D could not find canvas target "${target}"`;
    if (typeof document === "undefined") throw new Error(`${missing} because document is unavailable.`);
    element = document.querySelector(target);
    if (!element) throw new Error(`${missing}.`);
  }
  let canvas: HTMLCanvasElement | undefined;
  if (typeof element?.getContext === "function") {
    canvas = element as HTMLCanvasElement;
    if ((canvas.width && canvas.height) || typeof canvas.getBoundingClientRect !== "function") return canvas;
  } else if (typeof document !== "undefined" && typeof element?.appendChild === "function") {
    canvas = document.createElement("canvas");
    canvas.dataset.aura3dCanvas = "true";
    Object.assign(canvas.style, { width: "100%", height: "100%", display: "block" });
  } else return undefined;
  const rect = element!.getBoundingClientRect?.();
  canvas.width = Math.max(1, Math.round((rect?.width || element.clientWidth || 400) * pixelRatio));
  canvas.height = Math.max(1, Math.round((rect?.height || element.clientHeight || 300) * pixelRatio));
  if (canvas !== element) (element as HTMLElement).appendChild(canvas);
  return canvas;
}

const noCompute = (): never => { throw new Error("compute-requires-webgpu"); };

/**
 * Ultra-lean self-contained WebGL2 direct-path kernel (`0` FBOs, `0` renderbuffers,
 * `1` program, `2` shaders, `1` draw call per primitive, `0` WASM).
 */
export function createDirectWebGL2Kernel(
  target: AuraAppTarget,
  initialSnapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions
): AuraApp {
  const pixelRatio = typeof options.pixelRatio === "number" && options.pixelRatio > 0 ? options.pixelRatio : 1;
  const canvas = resolveKernelCanvas(target, pixelRatio);
  const errors: string[] = [];

  let currentSnapshot = initialSnapshot;
  // The app has no other registry, so handles stay local; `stale` rebuilds the draw list after a change.
  let stale = true;
  const host: LocalNodeHost = {
    index: new Map(),
    onWrite(entry, feature) {
      // An authored quaternion would hide a new Euler rotation.
      if (feature === "rotation") entry.quaternion = undefined;
      else if (feature) throw new Error(`Aura3D ${feature} is not available in the minimal WebGL2 path: create the app without effects: false, or with a scene that needs the full renderer.`);
      stale = true;
    },
    method: (entry, key) => key === "setColor"
      ? (color) => localNodeHandle(entry, host).setMaterial({ color: color as AuraColor, side: materialSide(entry.material) })
      : undefined
  };
  let entries = collectLocalNodes(currentSnapshot.nodes, host.index);

  const gl = canvas
    ? (canvas.getContext("webgl2", {
        antialias: true,
        alpha: false,
        depth: true,
        stencil: false,
        preserveDrawingBuffer: Boolean(options.preserveDrawingBuffer),
        powerPreference: "high-performance"
      }) as WebGL2RenderingContext | null)
    : null;

  let program: WebGLProgram | null = null;
  let uMvpLoc: WebGLUniformLocation | null = null;
  let uColorLoc: WebGLUniformLocation | null = null;
  const shaders: WebGLShader[] = [];
  const gpuMeshes = new Map<KernelPrimitive, GpuMeshHandles>();
  const resourceCounts = { framebuffers: 0, renderbuffers: 0, programs: 0, shaders: 0 };
  const fail = (what: string): void => { errors.push(`Aura3D minimal WebGL2 kernel failed to ${what}.`); };

  if (!gl) fail("acquire a WebGL2 context");
  else {
    program = gl.createProgram();
    for (const [name, type, source] of [["Vertex", gl.VERTEX_SHADER, DIRECT_VERTEX_SHADER], ["Fragment", gl.FRAGMENT_SHADER, DIRECT_FRAGMENT_SHADER]] as const) {
      const shader = gl.createShader(type);
      if (!shader) { fail("allocate shaders"); break; }
      resourceCounts.shaders = shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) === false) errors.push(`${name} shader compile error: ${gl.getShaderInfoLog(shader) ?? "unknown"}`);
      if (program) gl.attachShader(program, shader);
    }
    if (!program) fail("allocate shader program");
    else {
      resourceCounts.programs = 1;
      gl.linkProgram(program);
      if (gl.getProgramParameter(program, gl.LINK_STATUS) === false) errors.push(`Program link error: ${gl.getProgramInfoLog(program) ?? "unknown"}`);
      uMvpLoc = gl.getUniformLocation(program, "uMvp");
      uColorLoc = gl.getUniformLocation(program, "uColor");
    }
  }

  const ensureGpuMesh = (gl: WebGL2RenderingContext, kind: KernelPrimitive): GpuMeshHandles => {
    const existing = gpuMeshes.get(kind);
    if (existing) return existing;
    const data = kind === "box" ? buildBoxMesh() : kind === "plane" ? buildPlaneMesh() : buildSphereMesh();
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const handles: GpuMeshHandles = {
      vao,
      vbo,
      ibo,
      indexCount: data.indices.length,
      triangles: Math.floor(data.indices.length / 3)
    };
    gpuMeshes.set(kind, handles);
    return handles;
  };

  let draws: KernelDraw[] = [];
  const refreshDraws = (): void => {
    if (!stale || !gl || errors.length > 0) return;
    stale = false;
    draws = entries.flatMap((entry) => {
      for (let node: LocalNode | undefined = entry; node; node = node.parent) if (!node.visible) return [];
      // The camera draws layer 0, like the full renderer's default camera mask.
      if (entry.kind !== "primitive" || !(entry.mask & 1)) return [];
      return [{
        mesh: ensureGpuMesh(gl, (entry.node as AuraPrimitiveNode).primitive as KernelPrimitive),
        matrix: localNodeWorld(entry, new Float32Array(16), primitiveSize(entry.node as AuraPrimitiveNode)),
        color: materialColor(entry.material),
        side: materialSide(entry.material)
      }];
    });
  };
  // Upload the geometry of the first scene during the mount, not with its first frame.
  refreshDraws();

  // Preallocated scratch matrices (0 per-frame heap allocations while nothing changes).
  const projMatrix = new Float32Array(16);
  const viewMatrix = new Float32Array(16);
  const vpMatrix = new Float32Array(16);
  const mvpMatrix = new Float32Array(16);

  let disposed = false;
  let paused = options.autoStart === false;
  let frameCount = 0;
  let elapsedTime = 0;
  let lastDrawCalls = 0;
  let lastTriangles = 0;
  let contextLost = false;
  let rafHandle: number | null = null;
  let lastRafTime = 0;
  let termination: AuraRenderTermination | undefined;

  const frameListeners = new Set<AuraFrameCallback>();
  const lostListeners = new Set<() => void>();
  const restoredListeners = new Set<() => void>();
  const terminationListeners = new Set<(event: AuraRenderTermination) => void>();

  const onContextLost = (event: Event): void => {
    event.preventDefault?.();
    contextLost = true;
    for (const listener of lostListeners) listener();
  };
  const onContextRestored = (): void => {
    contextLost = false;
    for (const listener of restoredListeners) listener();
  };
  const contextEvents = { webglcontextlost: onContextLost, webglcontextrestored: onContextRestored };
  for (const [name, listener] of Object.entries(contextEvents)) canvas?.addEventListener?.(name, listener);

  const drawFrame = (): void => {
    if (disposed || !gl || !program || contextLost || errors.length > 0) return;
    const width = Math.max(1, canvas?.width || 400);
    const height = Math.max(1, canvas?.height || 300);
    gl.viewport(0, 0, width, height);

    const bg = parseColorSrgb(currentSnapshot.background, [0, 0, 0]);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const cam = currentSnapshot.camera;
    const fov = typeof cam?.fov === "number" && cam.fov > 0 ? cam.fov : 45;
    const near = typeof cam?.near === "number" && cam.near > 0 ? cam.near : 0.05;
    const far = typeof cam?.far === "number" && cam.far > near ? cam.far : 100;
    const eye = cam?.position ?? ([0, 1.4, 4] as const);
    const tgt = cam?.target ?? ([0, 0.8, 0] as const);

    setPerspective(projMatrix, fov, width / height, near, far);
    setView(viewMatrix, eye, tgt, cam?.up ?? [0, 1, 0], cam?.roll);
    multiplyMat4(vpMatrix, projMatrix, viewMatrix);

    gl.useProgram(program);

    refreshDraws();
    let tris = 0;
    let activeSide = "";

    for (const node of draws) {
      const { mesh } = node;
      if (node.side !== activeSide) {
        if (node.side === "double") {
          gl.disable(gl.CULL_FACE);
        } else {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(node.side === "back" ? gl.FRONT : gl.BACK);
        }
        activeSide = node.side;
      }
      multiplyMat4(mvpMatrix, vpMatrix, node.matrix);
      gl.uniformMatrix4fv(uMvpLoc, false, mvpMatrix);
      gl.uniform4f(uColorLoc, node.color[0], node.color[1], node.color[2], 1);
      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
      tris += mesh.triangles;
    }

    lastDrawCalls = draws.length;
    lastTriangles = tris;
  };

  const advanceSimulation = (dt: number, source: "raf" | "manual"): void => {
    const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60;
    frameCount += 1;
    elapsedTime += safeDt;
    if (frameListeners.size > 0) {
      const info = {
        dt: safeDt,
        fixedDt: 1 / 60,
        time: elapsedTime,
        frame: frameCount,
        alpha: 1,
        paused,
        source,
        substep: 0,
        substeps: 1
      };
      for (const listener of [...frameListeners]) listener(info);
    }
  };

  const scheduleRaf = (): void => {
    if (disposed || paused || rafHandle !== null || typeof requestAnimationFrame !== "function") return;
    rafHandle = requestAnimationFrame((now) => {
      rafHandle = null;
      if (disposed || paused) return;
      const dt = lastRafTime > 0 ? Math.min(0.1, Math.max(0, (now - lastRafTime) / 1000)) : 1 / 60;
      lastRafTime = now;
      advanceSimulation(dt, "raf");
      drawFrame();
      scheduleRaf();
    });
  };

  const stopRaf = (): void => {
    if (rafHandle !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafHandle);
    }
    rafHandle = null;
  };

  if (!paused && errors.length === 0) {
    scheduleRaf();
  }

  const nodesRegistry = localNodeRegistry(host);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    paused = true;
    stopRaf();
    for (const [name, listener] of Object.entries(contextEvents)) canvas?.removeEventListener?.(name, listener);
    if (gl) {
      gl.bindVertexArray(null);
      gl.useProgram(null);
      for (const mesh of gpuMeshes.values()) {
        if (mesh.vao) gl.deleteVertexArray(mesh.vao);
        if (mesh.vbo) gl.deleteBuffer(mesh.vbo);
        if (mesh.ibo) gl.deleteBuffer(mesh.ibo);
      }
      gpuMeshes.clear();
      for (const shader of shaders.splice(0)) {
        if (program) gl.detachShader(program, shader);
        gl.deleteShader(shader);
      }
      if (program) gl.deleteProgram(program);
      program = null;
    }
    termination = { state: "disposed", revision: 1 } as unknown as AuraRenderTermination;
    for (const listener of terminationListeners) listener(termination);
    frameListeners.clear();
    lostListeners.clear();
    restoredListeners.clear();
  };

  /** Why the app cannot draw, for the promises that report it. */
  const failure = (): Error | undefined => disposed ? new Error("Aura3D app was disposed.") : errors.length > 0 ? new Error(errors.join("; ")) : undefined;
  const outcome = (): AuraReadyOutcome => ({
    ...(disposed ? { state: "disposed" } : errors.length > 0 ? { state: "failed", error: failure() } : { state: "ready", backend: "webgl2" }), revision: 1
  }) as unknown as AuraReadyOutcome;
  const listen = <T,>(listeners: Set<T>) => (listener: T): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const advance = (dt = 1 / 60): void => { if (!disposed) advanceSimulation(dt, "manual"); };
  const step = (dt?: number): void => { advance(dt); drawFrame(); };

  const app = {
    get canvas() { return canvas; },
    get scene() { return currentSnapshot; },
    get backend() { return "webgl2" as const; },
    get nodes() { return nodesRegistry; },
    get runtime() {
      return {
        paused,
        frame: frameCount,
        time: elapsedTime,
        fps: 60,
        dt: 1 / 60
      };
    },
    compute: Object.assign({ available: false, backend: "webgl2" as const, idle: async () => noCompute() },
      Object.fromEntries(["pipeline", "buffer", "dispatch", "dispatchIndirect"].map((method) => [method, noCompute]))),
    get info() {
      return {
        render: { calls: lastDrawCalls, triangles: lastTriangles, frame: frameCount },
        memory: {
          geometries: gpuMeshes.size,
          textures: 0,
          programs: resourceCounts.programs,
          shaders: resourceCounts.shaders,
          framebuffers: resourceCounts.framebuffers,
          renderbuffers: resourceCounts.renderbuffers
        }
      };
    },
    setScene(next: AuraSceneBuilder | AuraSceneSnapshot) {
      if (disposed) return;
      currentSnapshot = normalizeMinimalSnapshot(next);
      for (const entry of entries) entry.retired = true;
      host.index.clear();
      entries = collectLocalNodes(currentSnapshot.nodes, host.index);
      stale = true;
      refreshDraws();
    },
    setPerformanceQuality() { /* no-op on bare minimal kernel */ },
    onFrame: listen(frameListeners),
    offFrame(callback: AuraFrameCallback) {
      frameListeners.delete(callback);
    },
    pause() {
      paused = true;
      stopRaf();
    },
    resume() {
      if (disposed) return;
      paused = false;
      scheduleRaf();
    },
    ready: async () => {},
    readiness: async () => outcome(),
    async readyStrict() {
      const error = failure();
      if (error) throw error;
      return outcome();
    },
    onRenderTermination: listen(terminationListeners),
    renderTermination: () => termination,
    onDeviceLost: listen(lostListeners),
    onDeviceRestored: listen(restoredListeners),
    deviceLost: () => contextLost,
    advance,
    step,
    async stepAsync(dt?: number) {
      const error = failure();
      if (error) throw error;
      step(dt);
    },
    diagnostics(): AuraDiagnostics {
      return {
        backend: "webgl2",
        errors: [...errors],
        warnings: [],
        renderPath: {
          path: "direct",
          quality: options.quality ?? "auto",
          reason: "minimal-direct-webgl2-kernel",
          bloomFusion: "off"
        },
        visualDefaults: {
          ambientOcclusion: false,
          screenSpaceReflections: false,
          ssrMaterialGuides: false,
          contactHardeningShadows: false,
          bloom: false,
          grade: false,
          antiAlias: false,
          runtimeQualityPolicy: "off"
        },
        renderer: {
          backend: "webgl2",
          drawCalls: lastDrawCalls,
          triangles: lastTriangles,
          resources: { ...resourceCounts },
          environment: { mode: "none", hdriStatus: "none", iblPixelBacked: false },
          bloom: { rendered: false },
          shadows: { mapSampled: false }
        },
        stats: {
          frame: frameCount,
          drawCalls: lastDrawCalls,
          triangles: lastTriangles
        }
      } as unknown as AuraDiagnostics;
    },
    dispose,
    disposeAsync: async () => dispose()
  };

  return app as unknown as AuraApp;
}
