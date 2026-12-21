/**
 * Live reflection surfaces: the renderer path behind `createReflectionSurface({ renderer })` for the
 * `planar-reflector`, `refractor-glass` and `water-refraction` kinds, and behind the engine's
 * `surfaces.reflection(...)` scene node. One `LiveReflectionSurface` owns its captures and its draw:
 *
 * - planar-reflector: `PlanarReflectionCapture` renders the scene from the eye mirrored through the plane,
 *   through a frustum fitted to the pane with the oblique near-plane clip at the mirror plane.
 * - refractor-glass: `GlassRefractionCapture` renders the scene behind the pane from the eye through a
 *   frustum whose near plane is the pane, and the surface program distorts, blurs and absorbs it.
 * - water-refraction: both captures. The refraction capture's sampled depth gives the water column under
 *   every surface texel, so absorption follows the real bed depth (Beer-Lambert per channel).
 *
 * Captures go through `Renderer.renderProbeFace`: linear radiance into an HDR target (rgba16f where the
 * device renders float targets, else rgba8) with the scene lights, environment and fog, and the frame's own
 * depth into a sampleable depth texture. The same code runs on WebGL2 and WebGPU; WebGPU stores target
 * rows top-down, which the program flips (`u_rsFlags.z`). Everything stays on the GPU, with no readback.
 */
import { frustumMat4, lookAtMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import { Geometry } from "./Geometry";
import { GlassRefractionCapture, PlanarReflectionCapture, type Vector3 } from "./PlanarReflection";
import { PortableShaderMaterial, type PortableShaderUniform } from "./PortableShaderMaterial";
import type { RenderItem } from "./ForwardPass";
import type { RenderTarget } from "./RenderDevice";
import type { Renderer } from "./Renderer";
import type { RenderSource } from "./contracts/renderSource";
import { Sampler } from "./Sampler";
import { registerGlobalShaderSource, ShaderLibrary, unregisterGlobalShaderSource } from "./ShaderLibraryCore";
import { TextureBinding } from "./TextureBinding";
import { VertexBuffer } from "./VertexBuffer";
import { VertexFormat } from "./VertexFormat";
import { probeHdrTargetFormat } from "./contracts/output";
import { liveReflectionSurfaceShader, type LiveReflectionSurfaceShaderVariant } from "./LiveReflectionSurfaceShader";
import { reflectionCaptureQualityFor, type ReflectionCaptureQuality } from "./quality/reflectionCaptureQuality";

export type LiveReflectionSurfaceKind = "planar-reflector" | "refractor-glass" | "water-refraction";

/**
 * Optics and placement of one live reflection surface. Every field has a default for its kind.
 * Lengths are world units (metres); colours are linear RGB in [0, 1].
 */
export interface LiveReflectionSurfaceOptions {
  readonly kind: LiveReflectionSurfaceKind;
  /** Label used in item labels and diagnostics. */
  readonly id: string;
  /** Pane extent `[width, height]` along its U and V axes (default `[12, 12]`, glass `[3, 2]`). */
  readonly size?: readonly [number, number];
  /** Pane centre (default `[0, 0, 0]`, glass `[0, 1, 0]`). */
  readonly position?: Vector3;
  /** Plane normal; the reflected / transmitted side faces the viewer (default `+Y`, glass `+Z`). */
  readonly normal?: Vector3;
  /** Up hint projected onto the plane as the pane's V axis (default `-Z` for horizontal planes, else `+Y`). */
  readonly up?: Vector3;
  /** Capture resolution in pixels, square (default 512 mirror / water, 256 glass). */
  readonly resolution?: number;
  /** 0..1 surface roughness: widens the blur of the captures (default 0 mirror, 0.05 glass, 0.08 water). */
  readonly roughness?: number;
  /** Wave / ripple distortion strength, 0 = flat (default 0 mirror, 0.35 glass, 1 water). */
  readonly distortion?: number;
  /** Ripple wavelength in metres (default 0.5 glass, 2.5 water, 1 mirror). */
  readonly waveLength?: number;
  /** Ripple speed multiplier; 0 freezes the pattern (default 1 water, 0 glass and mirror). */
  readonly waveSpeed?: number;
  /** Tint multiplied over the result (default white). */
  readonly tint?: readonly [number, number, number];
  /** Index of refraction for the Fresnel term (default 1.5 glass, 1.333 water). */
  readonly ior?: number;
  /** Glass thickness (default 0.05). */
  readonly thickness?: number;
  /** Glass absorption per unit thickness (default 0.35). */
  readonly absorption?: number;
  /** Water absorption per metre, per channel (default `[0.45, 0.09, 0.06]`, clear sea water). */
  readonly waterAbsorption?: readonly [number, number, number];
  /** Colour water scatters toward as the column deepens (default `[0.01, 0.06, 0.09]`). */
  readonly deepColor?: readonly [number, number, number];
  /** Water column assumed where the refraction capture saw no bed (default 40). */
  readonly maxDepth?: number;
  /** Column over which distortion fades in from the shoreline (default 0.5). */
  readonly shoreFade?: number;
  /** Capture far plane (default 1000). */
  readonly far?: number;
  /** Extra near-plane push for the mirror clip, against acne at the waterline (default 0). */
  readonly clipBias?: number;
  /**
   * Receives a message whenever the quality tier or governor lowers this surface's capture resolution or cadence
   * (and when it is restored). Default: `console.warn`.
   */
  readonly onDiagnostic?: (message: string) => void;
}

export interface ResolvedLiveReflectionSurfaceOptions {
  readonly kind: LiveReflectionSurfaceKind;
  readonly id: string;
  readonly size: readonly [number, number];
  readonly position: Vector3;
  readonly normal: Vector3;
  readonly up: Vector3;
  readonly resolution: number;
  readonly roughness: number;
  readonly distortion: number;
  readonly waveLength: number;
  readonly waveSpeed: number;
  readonly tint: readonly [number, number, number];
  readonly ior: number;
  readonly thickness: number;
  readonly absorption: number;
  readonly waterAbsorption: readonly [number, number, number];
  readonly deepColor: readonly [number, number, number];
  readonly maxDepth: number;
  readonly shoreFade: number;
  readonly far: number;
  readonly clipBias: number;
}

/** The scene a live surface captures: the frame's items (without the surface itself) and its lighting. */
export type LiveReflectionCaptureSource = Pick<RenderSource, "collectedLights" | "environmentLighting" | "environmentFog" | "frustumCulling" | "shadow"> & {
  readonly renderItems: readonly RenderItem[];
};

/** The placement a live surface draws at this frame: centre and the unit U / V axes of the pane. */
export interface LiveReflectionSurfaceFrame {
  readonly centre: Vector3;
  readonly axisU: Vector3;
  readonly axisV: Vector3;
  readonly size: readonly [number, number];
}

export interface LiveReflectionSurfaceUpdate {
  readonly item: RenderItem;
  readonly revision: number;
  /** Whether this frame took new captures (false on frames a lowered cadence skips). */
  readonly captured: boolean;
  /** The resolution and cadence the tier and governor allow this frame. */
  readonly quality: ReflectionCaptureQuality;
  /** Which side of the plane the eye is on (+1 = along the normal). */
  readonly facing: 1 | -1;
}

type V = readonly [number, number, number];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (v: V, k: number): V => [v[0] * k, v[1] * k, v[2] * k];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
function unit(v: V, label: string): V {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (!(length > 1e-8) || !Number.isFinite(length)) throw new RangeError(`Reflection surface ${label} must be a finite non-zero vector.`);
  return scale(v, 1 / length);
}
const finiteVec = (v: readonly number[] | undefined, n: number, label: string) => {
  if (v !== undefined && (v.length !== n || !v.every(Number.isFinite))) throw new RangeError(`Reflection surface ${label} must hold ${n} finite numbers.`);
};
function inRange(value: number, min: number, max: number, label: string): number {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`Reflection surface ${label} must be in [${min}, ${max}].`);
  return value;
}
function colour(value: readonly [number, number, number], label: string): readonly [number, number, number] {
  finiteVec(value, 3, label);
  if (value.some((c) => c < 0)) throw new RangeError(`Reflection surface ${label} must be non-negative.`);
  return [value[0], value[1], value[2]];
}

/** Validate and default the options of a live surface (pure; no GPU work). */
export function resolveLiveReflectionSurfaceOptions(options: LiveReflectionSurfaceOptions): ResolvedLiveReflectionSurfaceOptions {
  const kind = options.kind;
  if (kind !== "planar-reflector" && kind !== "refractor-glass" && kind !== "water-refraction") {
    throw new RangeError(`Live reflection surface kind must be planar-reflector, refractor-glass or water-refraction, not ${String(kind)}.`);
  }
  const glass = kind === "refractor-glass";
  const water = kind === "water-refraction";
  const size = options.size ?? (glass ? [3, 2] : [12, 12]);
  if (size.length !== 2 || !size.every((s) => Number.isFinite(s) && s > 0)) throw new RangeError("Reflection surface size must be two finite positive numbers.");
  finiteVec(options.position, 3, "position");
  finiteVec(options.normal, 3, "normal");
  finiteVec(options.up, 3, "up");
  const normal = unit(options.normal ?? (glass ? [0, 0, 1] : [0, 1, 0]), "normal");
  const up = options.up ?? (Math.abs(normal[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0]);
  const resolution = options.resolution ?? (glass ? 256 : 512);
  if (!Number.isInteger(resolution) || resolution < 4 || resolution > 4096) throw new RangeError("Reflection surface resolution must be an integer in [4, 4096].");
  const positive = (value: number, label: string) => {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`Reflection surface ${label} must be finite and positive.`);
    return value;
  };
  const nonNegative = (value: number, label: string) => {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(`Reflection surface ${label} must be finite and non-negative.`);
    return value;
  };
  return {
    kind,
    id: options.id,
    size: [size[0], size[1]],
    position: options.position ? [options.position[0], options.position[1], options.position[2]] : glass ? [0, 1, 0] : [0, 0, 0],
    normal,
    up: [up[0], up[1], up[2]],
    resolution,
    roughness: inRange(options.roughness ?? (glass ? 0.05 : water ? 0.08 : 0), 0, 1, "roughness"),
    distortion: nonNegative(options.distortion ?? (glass ? 0.35 : water ? 1 : 0), "distortion"),
    waveLength: positive(options.waveLength ?? (glass ? 0.5 : water ? 2.5 : 1), "waveLength"),
    waveSpeed: nonNegative(options.waveSpeed ?? (water ? 1 : 0), "waveSpeed"),
    tint: colour(options.tint ?? [1, 1, 1], "tint"),
    ior: inRange(options.ior ?? (water ? 1.333 : 1.5), 1, 4, "ior"),
    thickness: nonNegative(options.thickness ?? 0.05, "thickness"),
    absorption: nonNegative(options.absorption ?? 0.35, "absorption"),
    waterAbsorption: colour(options.waterAbsorption ?? [0.45, 0.09, 0.06], "waterAbsorption"),
    deepColor: colour(options.deepColor ?? [0.01, 0.06, 0.09], "deepColor"),
    maxDepth: positive(options.maxDepth ?? 40, "maxDepth"),
    shoreFade: positive(options.shoreFade ?? 0.5, "shoreFade"),
    far: positive(options.far ?? 1000, "far"),
    clipBias: nonNegative(options.clipBias ?? 0, "clipBias")
  };
}

/** The unit pane axes for a plane normal and an up hint (U x V = N). */
export function liveReflectionPaneAxes(normal: Vector3, up: Vector3): { readonly axisU: Vector3; readonly axisV: Vector3; readonly normal: Vector3 } {
  const n = unit(normal, "normal");
  const axisU = unit(cross(up, n), "up (parallel to the normal)");
  return { axisU, axisV: cross(n, axisU), normal: n };
}

/**
 * Off-axis frustum from `eye` fitted to the pane, near plane in the pane plane. Returns undefined when the eye
 * lies in the plane. Capture uv of pane-local point (x, y) is `(0.5 + facing * x, 0.5 + y)`.
 */
export function fitLiveReflectionPaneFrustum(eye: Vector3, frame: LiveReflectionSurfaceFrame, far: number) {
  const normal = cross(frame.axisU, frame.axisV);
  const offset = dot(normal, sub(eye, frame.centre));
  if (!Number.isFinite(offset) || Math.abs(offset) < 1e-4) return undefined;
  const facing: 1 | -1 = offset > 0 ? 1 : -1;
  const toward = scale(normal, facing);
  const right = scale(frame.axisU, facing);
  const vertical = frame.axisV;
  const delta = sub(frame.centre, eye);
  const dx = dot(delta, right), dy = dot(delta, vertical);
  const near = Math.abs(offset);
  const [w, h] = frame.size;
  const projectionMatrix = new Float32Array(frustumMat4(dx - w / 2, dx + w / 2, dy - h / 2, dy + h / 2, near, Math.max(far, near + 1)));
  const viewMatrix = new Float32Array(lookAtMat4([...eye], [...sub(eye, toward)], [...vertical]));
  return { facing, near, far: Math.max(far, near + 1), toward, vertical, viewMatrix, projectionMatrix,
    viewProjection: new Float32Array(multiplyMat4(projectionMatrix as unknown as Mat4, viewMatrix as unknown as Mat4)) };
}

/** Unit pane (`[-0.5, 0.5]²` in XY, uv `[0, 1]²`) the surface model matrix scales onto the plane. */
export function createLiveReflectionPaneGeometry(): Geometry {
  const vertices = new VertexBuffer(VertexFormat.P3N3T2, 6);
  ([[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const).forEach(([u, v], index) => {
    vertices.setAttribute(index, "position", [u - 0.5, v - 0.5, 0]);
    vertices.setAttribute(index, "normal", [0, 0, 1]);
    vertices.setAttribute(index, "uv", [u, v]);
  });
  return new Geometry(vertices);
}

let nextShaderId = 0;
const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });
const LINEAR = new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

/**
 * The surface program of a live reflection surface. Uniform values are owned by `LiveReflectionSurface`;
 * the forward pass binds the camera, time and environment built-ins it declares.
 */
export class LiveReflectionSurfaceMaterial extends PortableShaderMaterial {
  readonly variant: LiveReflectionSurfaceShaderVariant;

  constructor(variant: LiveReflectionSurfaceShaderVariant, name: string, uniforms: readonly PortableShaderUniform[]) {
    const sources = liveReflectionSurfaceShader(variant);
    super({
      name: `live-reflection-${variant}-${++nextShaderId}`,
      shaderLibrary: new ShaderLibrary(),
      sources,
      uniforms,
      requiredAttributes: ["a_position", "a_uv"],
      renderState: { cullMode: "none", blend: false, depthTest: true, depthWrite: true }
    });
    this.variant = variant;
    this.displayName = name;
    registerGlobalShaderSource(this.sourcePair(this.sources));
  }

  /** Human-readable surface name (the program key is unique per instance). */
  readonly displayName: string;

  override dispose(): void {
    if (this.disposed) return;
    super.dispose();
    unregisterGlobalShaderSource(this.shaderKey);
  }
}

function textureUniform(name: string, texture: RenderTarget["colorTexture"] | undefined, depth: boolean): PortableShaderUniform {
  if (!texture) throw new Error(`Live reflection capture ${name} has no ${depth ? "depth" : "colour"} texture.`);
  return {
    name,
    kind: depth ? "depth2d" : "texture2d",
    value: new TextureBinding({ name, texture, sampler: depth ? NEAREST : LINEAR, required: true, ready: true })
  };
}

/**
 * One live reflection surface: owns its captures, its pane geometry and its program, and returns a fresh
 * render item for each `update`. Create it with the renderer that draws the frame; call `update` before the
 * frame is submitted (outside an open device frame), then submit the returned item with the frame.
 */
export class LiveReflectionSurface {
  readonly options: ResolvedLiveReflectionSurfaceOptions;
  private readonly renderer: Renderer;
  private mirror: PlanarReflectionCapture | null = null;
  private refraction: GlassRefractionCapture | null = null;
  private captureResolution = 0;
  private framesSinceCapture = 0;
  private lastNote: string | undefined;
  private readonly onDiagnostic: (message: string) => void;
  private readonly geometry: Geometry;
  private material: LiveReflectionSurfaceMaterial | null = null;
  private mirrorTarget: RenderTarget | null = null;
  private refractionTarget: RenderTarget | null = null;
  private revisionValue = 0;
  private disposed = false;
  readonly captureFormat: "rgba16f" | "rgba8";

  constructor(renderer: Renderer, options: LiveReflectionSurfaceOptions) {
    this.options = resolveLiveReflectionSurfaceOptions(options);
    this.renderer = renderer;
    this.captureFormat = probeHdrTargetFormat(renderer.device) === "rgba16f" ? "rgba16f" : "rgba8";
    this.onDiagnostic = options.onDiagnostic ?? ((message) => console.warn(message));
    this.geometry = createLiveReflectionPaneGeometry();
  }

  /** (Re)creates the captures at `resolution`; the program is rebuilt to bind the new targets. */
  private ensureCaptures(resolution: number): void {
    if (this.captureResolution === resolution && (this.mirror || this.refraction)) return;
    this.mirror?.dispose();
    this.refraction?.dispose();
    this.material?.dispose();
    this.material = null;
    this.mirrorTarget = null;
    this.refractionTarget = null;
    const { kind, id, clipBias } = this.options;
    const common = { resolution, format: this.captureFormat, sampledDepth: true } as const;
    this.mirror = kind === "refractor-glass" ? null
      : new PlanarReflectionCapture(this.renderer.device, this.options.position[1], { ...common, clipBias, label: `${id}-live-mirror` });
    this.refraction = kind === "planar-reflector" ? null
      : new GlassRefractionCapture(this.renderer.device, { ...common, absorption: this.options.absorption, label: `${id}-live-refraction` });
    this.captureResolution = resolution;
    this.framesSinceCapture = Number.POSITIVE_INFINITY;
  }

  /** Captures taken so far. */
  get revision(): number { return this.revisionValue; }

  /** The pane placement from the options (callers with a live transform pass their own frame to `update`). */
  defaultFrame(): LiveReflectionSurfaceFrame {
    const { axisU, axisV } = liveReflectionPaneAxes(this.options.normal, this.options.up);
    return { centre: this.options.position, axisU, axisV, size: this.options.size };
  }

  /**
   * Capture the scene for this eye and return the surface item to draw this frame; `undefined` (nothing to draw)
   * only when the eye lies exactly in the surface plane.
   */
  update(scene: LiveReflectionCaptureSource, eye: Vector3, frame: LiveReflectionSurfaceFrame = this.defaultFrame()): LiveReflectionSurfaceUpdate | undefined {
    if (this.disposed) throw new Error(`Live reflection surface ${this.options.id} is disposed.`);
    finiteVec(eye, 3, "eye");
    const direct = fitLiveReflectionPaneFrustum(eye, frame, this.options.far);
    if (!direct) return undefined;
    const normal = cross(frame.axisU, frame.axisV);
    const quality = reflectionCaptureQualityFor(this.renderer.device, this.options.resolution);
    if (quality.note !== this.lastNote) {
      this.onDiagnostic(quality.note
        ? `REFLECTION_QUALITY_REDUCED: ${this.options.kind} "${this.options.id}": ${quality.note}.`
        : `REFLECTION_QUALITY_RESTORED: ${this.options.kind} "${this.options.id}" captures at ${quality.resolution} px every frame.`);
      this.lastNote = quality.note;
    }
    this.ensureCaptures(quality.resolution);
    this.framesSinceCapture += 1;
    const captured = this.framesSinceCapture >= quality.interval || !this.material;
    if (captured) this.framesSinceCapture = 0;
    const source = (): RenderSource => ({
      renderItems: scene.renderItems, cameraPolicy: "require", collectedLights: scene.collectedLights,
      environmentLighting: scene.environmentLighting, environmentFog: scene.environmentFog, frustumCulling: scene.frustumCulling,
      ...(scene.shadow !== undefined ? { shadow: scene.shadow } : {})
    });
    if (captured && this.mirror) {
      const mirrorEye = sub(eye, scale(normal, 2 * dot(sub(eye, frame.centre), normal)));
      const mirrored = fitLiveReflectionPaneFrustum(mirrorEye, frame, this.options.far)!;
      this.mirror.captureTexture((capture) => {
        this.mirrorTarget = capture.renderTarget;
        this.capture(source(), capture.renderTarget, capture.viewProjectionMatrix, capture.mirror.eye, capture.viewMatrix, capture.oblique.projectionMatrix,
          mirrored.viewProjection);
      }, eye, sub(eye, scale(normal, direct.facing)), frame.axisV, mirrored.projectionMatrix, { point: frame.centre, normal });
    }
    if (captured && this.refraction) {
      this.refraction.captureTexture((target) => {
        this.refractionTarget = target;
        this.capture(source(), target, direct.viewProjection, eye, direct.viewMatrix, direct.projectionMatrix, direct.viewProjection);
      }, { thickness: this.options.thickness, roughness: this.options.roughness });
    }
    if (captured) this.revisionValue += 1;
    const material = this.ensureMaterial();
    this.writeUniforms(material, frame, direct.facing, direct.near, direct.far, normal);
    const [w, h] = frame.size;
    const modelMatrix = new Float32Array([
      ...scale(frame.axisU, w), 0, ...scale(frame.axisV, h), 0, ...scale(normal, 1), 0, ...frame.centre, 1
    ]);
    return {
      facing: direct.facing,
      revision: this.revisionValue,
      captured,
      quality,
      item: {
        geometry: this.geometry,
        material,
        modelMatrix,
        includeInAutoFrame: false,
        castShadow: false,
        receiveShadow: false,
        label: `${this.options.id} live ${this.options.kind} r${this.revisionValue}`
      }
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mirror?.dispose();
    this.refraction?.dispose();
    this.material?.dispose();
    this.geometry.dispose();
  }

  private capture(source: RenderSource, target: RenderTarget, viewProjection: ArrayLike<number>, eye: Vector3,
    viewMatrix: ArrayLike<number>, projectionMatrix: ArrayLike<number>, shadowViewProjection: ArrayLike<number>): void {
    const cameraPosition: [number, number, number] = [eye[0], eye[1], eye[2]];
    const diagnostics = this.renderer.renderProbeFace(source, 0, target, Array.from(viewProjection), {
      cameraPosition,
      cameraMatrices: { viewMatrix: Array.from(viewMatrix), projectionMatrix: Array.from(projectionMatrix) },
      // Shadows exactly like the main view: the frame's sun cascades and local shadows, fitted to this capture.
      ...(source.shadow !== undefined && source.shadow !== false
        ? { shadow: { viewProjectionMatrix: Array.from(shadowViewProjection), viewMatrix: Array.from(viewMatrix), cameraPosition } } : {})
    });
    if (diagnostics.lastError) throw new Error(`Live reflection capture for ${this.options.id} failed: ${diagnostics.lastError}`);
  }

  private ensureMaterial(): LiveReflectionSurfaceMaterial {
    if (this.material) return this.material;
    const water = this.options.kind === "water-refraction";
    const textures: PortableShaderUniform[] = water
      ? [
        textureUniform("u_rsReflection", this.mirrorTarget?.colorTexture, false),
        textureUniform("u_rsReflectionDepth", this.mirrorTarget?.depthTexture, true),
        textureUniform("u_rsRefraction", this.refractionTarget?.colorTexture, false),
        textureUniform("u_rsRefractionDepth", this.refractionTarget?.depthTexture, true)
      ]
      : [
        textureUniform("u_rsCapture", (this.mirrorTarget ?? this.refractionTarget)?.colorTexture, false),
        textureUniform("u_rsCaptureDepth", (this.mirrorTarget ?? this.refractionTarget)?.depthTexture, true)
      ];
    const vec4 = (name: string): PortableShaderUniform => ({ name, kind: "vec4", value: [0, 0, 0, 0] });
    const vec3 = (name: string): PortableShaderUniform => ({ name, kind: "vec3", value: [0, 0, 0] });
    const uniforms: PortableShaderUniform[] = [
      ...textures,
      vec4("u_rsTint"), vec4("u_rsOptics"), vec4("u_rsWaves"), vec4("u_rsFlags"), vec4("u_rsPane"), vec4("u_rsTexel"),
      vec3("u_rsNormal"), vec3("u_rsAxisU"), vec3("u_rsAxisV"),
      ...(water ? [vec4("u_rsDepthRange"), vec3("u_rsAbsorption"), vec3("u_rsDeepColor")] : [])
    ];
    this.material = new LiveReflectionSurfaceMaterial(water ? "water" : "pane", `${this.options.id} ${this.options.kind}`, uniforms);
    return this.material;
  }

  private writeUniforms(material: LiveReflectionSurfaceMaterial, frame: LiveReflectionSurfaceFrame, facing: 1 | -1,
    near: number, far: number, normal: Vector3): void {
    for (const [name, value] of Object.entries(liveReflectionSurfaceUniforms(this.options, {
      frame, facing, near, far, normal, flipV: this.renderer.device.kind === "webgpu", resolution: this.captureResolution
    }))) material.setParameter(name, value);
  }
}

/**
 * The numeric uniforms of a live surface program for one frame (pure; used by `LiveReflectionSurface` and tests).
 * `u_rsFlags` = [mode 0 mirror / 1 glass / 2 water, capture side, flip v, max blur texels].
 */
export function liveReflectionSurfaceUniforms(options: ResolvedLiveReflectionSurfaceOptions, state: {
  readonly frame: LiveReflectionSurfaceFrame;
  readonly facing: 1 | -1;
  readonly near: number;
  readonly far: number;
  readonly normal: Vector3;
  readonly flipV: boolean;
  /** Effective capture resolution after quality scaling (default: the authored resolution). */
  readonly resolution?: number;
}): Readonly<Record<string, readonly number[]>> {
  const mode = options.kind === "planar-reflector" ? 0 : options.kind === "refractor-glass" ? 1 : 2;
  const side = mode === 0 ? -state.facing : state.facing;
  const f0 = ((options.ior - 1) / (options.ior + 1)) ** 2;
  const res = state.resolution ?? options.resolution;
  const values: Record<string, readonly number[]> = {
    u_rsTint: [...options.tint, 1],
    u_rsOptics: [options.distortion, options.roughness, options.absorption, options.thickness],
    u_rsWaves: [(2 * Math.PI) / options.waveLength, options.waveSpeed, 0, f0],
    u_rsFlags: [mode, side, state.flipV ? 1 : 0, 8],
    u_rsPane: [state.frame.size[0], state.frame.size[1], 0.04, 0.04],
    u_rsTexel: [1 / res, 1 / res, res, res],
    u_rsNormal: [...state.normal],
    u_rsAxisU: [...state.frame.axisU],
    u_rsAxisV: [...state.frame.axisV]
  };
  if (mode === 2) {
    values.u_rsDepthRange = [state.near, state.far, options.maxDepth, 1 / options.shoreFade];
    values.u_rsAbsorption = [...options.waterAbsorption];
    values.u_rsDeepColor = [...options.deepColor];
  }
  return values;
}

