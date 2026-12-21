// PRD-07 P3-T1/T2 — C-21 SkyBackgroundPassLike + the background-phase draw.
// The fragment program mirrors the CPU evaluators; horizonRadiance uses the
// CPU path so cube captures and fog inscatter share the same values.

import { RenderDeviceError, type RenderDevice, type RenderShaderProgram, type RenderTarget } from "../RenderDevice";
import type { AuraSkySpecLike } from "../contracts/atmosphere";
import type { FrameContributorContext } from "../contracts/frameGraph";
import { BaseRenderPass, type RenderPassContext } from "../RenderPass";
import { Geometry } from "../Geometry";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import { invertMat4 } from "@aura3d/scene";
import { standardViewProjection } from "../DepthConvention";
import { evaluateSky, skyFrame, skyProgramDefines, skyProgramKey, type SkyFrame } from "./SkyEval";
import { SKY_SHADER_MARKER, skyClipZ, skyClipZLiteral, skyFragmentSource, skyVertexSource } from "./sky.glsl";
import { gradientSkyPortableBindings, gradientSkyWgsl } from "./sky.wgsl";
import { fullSkyPortableBindings, fullSkyWgsl } from "./skyFull.wgsl";
import {
  HILLAIRE_SHADER_MARKER,
  hillaireSkyFragmentGlsl,
  hillaireSkyPortableBindings,
  hillaireSkyVertexGlsl,
  hillaireSkyWgsl,
  packHillaireUniforms
} from "./HillaireAtmosphere";
import type { PackedFogUniforms } from "./HeightFog";
import { A3D_MAX_FOG_VOLUMES } from "./FogVolumes";
import { starVisibilityAtSunElevation } from "./StarField";
import { SKY_BAND_CAPACITY, SKY_GRADIENT_GLOW_CAPACITY, SKY_GRADIENT_MID_CAPACITY, type StylizedGradientFrame } from "./GradientSky";
import { registerProbeSkyPassFactory } from "../program/StockRegistries";
import { resolveSkyClouds, skyCloudsRendererFor, type SkyCloudsState, type WorldCloudsSourceRecord } from "./SkyClouds";

/** P4-T7 — packed §8.4 fog state the sky fragment consumes when SKY_FOG=1. */
export interface SkyFogState {
  readonly uniforms: PackedFogUniforms;
  readonly volumes: Float32Array;
  readonly sunColor: readonly [number, number, number];
  readonly cameraPosition: readonly [number, number, number];
  readonly backgroundDistance: number;
}

/**
 * GU47 phase 2: the sky vertex stage reads `in vec2 a_pos`. `VertexFormat.P3`
 * names its attribute `a_position` / `position`, which the device could not
 * match to `a_pos`, so the input stayed unbound, every vertex read (0, 0, 0, 1)
 * and the triangle was degenerate: no sky (stars, clouds, gradient) ever drew.
 */
const SKY_FORMAT = new VertexFormat([{ semantic: "position", components: 2, offset: 0, shaderName: "a_pos" }]);

function fullscreenTriangle(): Geometry {
  const vertices = new VertexBuffer(SKY_FORMAT, 3);
  vertices.setAttribute(0, "position", [-1, -1]);
  vertices.setAttribute(1, "position", [3, -1]);
  vertices.setAttribute(2, "position", [-1, 3]);
  return new Geometry(vertices, null, "triangles", { min: [-1, -1, 0], max: [3, 3, 0] });
}

/** C-21 real: holds the sky spec, draws to the color target / cube faces. */
export class SkyBackgroundPass {
  private frame: SkyFrame = skyFrame(null);
  private spec: AuraSkySpecLike | null = null;
  private time = 0;
  private fog: SkyFogState | null = null;
  private readonly programs = new Map<string, RenderShaderProgram>();
  private programGeneration: number | undefined;
  private fullscreen: Geometry | null = null;
  private worldClouds: WorldCloudsSourceRecord | null = null;
  private cameraPosition: readonly [number, number, number] = [0, 2, 0];

  constructor(private readonly device: RenderDevice) {}

  setSpec(spec: AuraSkySpecLike, time: number): void {
    this.spec = spec;
    this.time = time;
    this.frame = skyFrame(spec);
  }

  /**
   * The frame's `world.clouds` node (null: none) and main-view camera. Environment capture draws the same cloud
   * layer as the main view: this node's deck, else the sky's coupled `sky.hillaire({ volumetricClouds })`.
   */
  setCloudContext(node: WorldCloudsSourceRecord | null, cameraPosition?: readonly [number, number, number]): void {
    this.worldClouds = node;
    if (cameraPosition) this.cameraPosition = [cameraPosition[0], cameraPosition[1], cameraPosition[2]];
  }

  /** The cloud layer this sky draws (main view and environment capture), or null. */
  get clouds(): SkyCloudsState | null {
    return resolveSkyClouds(this.spec as Readonly<Record<string, unknown>> | null, this.frame, this.worldClouds);
  }

  /** P4-T7 — affectsBackground fog, null clears (plain sky program variant). */
  setFog(fog: SkyFogState | null): void {
    this.fog = fog;
  }

  get skyFrame(): SkyFrame {
    return this.frame;
  }

  /** 8-azimuth horizon radiance (linear HDR), elevation 0. */
  horizonRadiance(_azimuthSamples: 8): Float32Array {
    const out = new Float32Array(8 * 3);
    for (let i = 0; i < 8; i++) {
      const phi = (i / 8) * Math.PI * 2;
      const rgb = evaluateSky(this.frame, [Math.sin(phi), 0, Math.cos(phi)]);
      out[i * 3] = rgb[0];
      out[i * 3 + 1] = rgb[1];
      out[i * 3 + 2] = rgb[2];
    }
    return out;
  }

  /** Draw the sky into `target` using `viewProjection` (forward VP). */
  renderToCubeFace(_face: 0 | 1 | 2 | 3 | 4 | 5, target: RenderTarget, viewProjection: Float32Array): void {
    // Switching WebGPU targets can flush a pending clear. Reject unsupported
    // skies before switching, then check again in drawSky for reentrant changes.
    this.assertNativeSky(this.frame, this.fog);
    // T0-34: restore the caller's target, never clobber to null.
    const prev = this.device.getRenderTarget?.() ?? null;
    this.device.setRenderTarget(target);
    try {
      this.drawSky(viewProjection);
      const clouds = this.clouds;
      if (clouds) {
        skyCloudsRendererFor(this.device).drawCloudsDirect(clouds.frame, invert(viewProjection), this.cameraPosition, this.time,
          skyClip(this.device));
      }
    } finally {
      this.device.setRenderTarget(prev);
    }
  }

  /**
   * Fullscreen draw into the current target with the given VP matrix.
   * `depthTested` (after-opaque sky): the far-plane triangle (standard
   * z = 0.999999; reversed depth puts it at the reversed far plane, see
   * `skyClipZ`) depth-tests less-equal (greater-equal once the device remaps
   * it for reversed depth) against the bound forward depth, so it fills only
   * pixels no opaque geometry covered.
   */
  drawSky(viewProjection: Float32Array, depthTested = false): void {
    // Capture one frame before consulting the cache: a later spec update must
    // not turn an admitted draw into an unsupported native variant.
    const frame = this.frame;
    const fog = this.fog;
    const defines = skyProgramDefines(frame, { fog: fog !== null });
    this.assertNativeSky(frame, fog);
    const program = this.program(frame, defines, skyClipZ(this.device.getDepthConvention?.()));
    const geometry = this.fullscreen ?? (this.fullscreen = fullscreenTriangle());
    const invVp = invert(viewProjection);
    const uniforms = skyUniforms(frame, invVp, this.time);
    if (fog) {
      const f = fog.uniforms;
      uniforms.set("u_fogA", f.fogA);
      uniforms.set("u_fogB", f.fogB);
      uniforms.set("u_fogColor", f.fogColor);
      uniforms.set("u_fogAbsorption", f.fogAbsorption);
      uniforms.set("u_fogMode", f.fogMode);
      uniforms.set("u_fogNear", f.fogNear);
      uniforms.set("u_fogFar", f.fogFar);
      uniforms.set("u_fogVolumes", fog.volumes);
      uniforms.set("u_cameraPosition", fog.cameraPosition);
      uniforms.set("u_sunColor", fog.sunColor);
      uniforms.set("u_fogBackgroundDistance", fog.backgroundDistance);
    }
    this.device.draw({
      label: "prd07.sky",
      topology: "triangles",
      vertexBuffer: geometry.vertexBuffer.upload(this.device),
      vertexFormat: geometry.vertexBuffer.format,
      vertexCount: 3,
      shader: program,
      uniforms,
      renderState: depthTested
        ? { depthTest: true, depthWrite: false, cullMode: "none", blend: false, depthCompare: "less-equal" }
        : { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" }
    });
  }

  private program(frame: SkyFrame, defines: ReturnType<typeof skyProgramDefines>, clipZ: number): RenderShaderProgram {
    if (this.programGeneration !== this.device.generation) {
      this.disposePrograms();
      this.programGeneration = this.device.generation;
    }
    const clipZLiteral = skyClipZLiteral(clipZ);
    if (defines.model === "HILLAIRE") return this.hillaireProgram(defines, clipZ, clipZLiteral);
    // WebGPU: a gradient without bands, stars or moon keeps its dedicated
    // program (clouds included); every other admitted variant (Preetham,
    // colour, bands, stars, moon) uses the full WGSL twin of the GLSL sky.
    const full = this.device.kind === "webgpu" && !isNativeGradient(frame, defines);
    // Standard keeps the historical program key; other far planes get their own program.
    const base = clipZLiteral === "0.999999" ? skyProgramKey(defines) : `${skyProgramKey(defines)}|z=${clipZLiteral}`;
    const key = full ? `${base}|wgsl-full` : base;
    let p = this.programs.get(key);
    if (p?.disposed) {
      this.programs.delete(key);
      p = undefined;
    }
    if (!p) {
      p = this.device.createShaderProgram({
        label: key,
        vertex: skyVertexSource(clipZ),
        fragment: skyFragmentSource(defines),
        marker: SKY_SHADER_MARKER,
        ...(full ? {
          webgpu: fullSkyWgsl(defines, clipZLiteral),
          portableBindings: fullSkyPortableBindings(defines.fog, defines.model === "STYLIZED")
        } : this.device.kind === "webgpu" ? {
          webgpu: gradientSkyWgsl(defines.fog, clipZLiteral, defines.clouds),
          portableBindings: gradientSkyPortableBindings(defines.fog, defines.clouds)
        } : {})
      });
      this.programs.set(key, p);
    }
    return p;
  }

  /**
   * `sky.hillaire`: the Hillaire (EGSR 2020) multi-scattering atmosphere program — GLSL 300 es on WebGL2 and its
   * WGSL twin on WebGPU, one variant per (stars, fog, far plane).
   */
  private hillaireProgram(defines: ReturnType<typeof skyProgramDefines>, clipZ: number, clipZLiteral: string): RenderShaderProgram {
    const base = skyProgramKey(defines);
    const key = clipZLiteral === "0.999999" ? base : `${base}|z=${clipZLiteral}`;
    let p = this.programs.get(key);
    if (p?.disposed) {
      this.programs.delete(key);
      p = undefined;
    }
    if (!p) {
      const options = { clipZ, stars: defines.stars, fog: defines.fog };
      p = this.device.createShaderProgram({
        label: key,
        vertex: hillaireSkyVertexGlsl(clipZ),
        fragment: hillaireSkyFragmentGlsl(options),
        marker: HILLAIRE_SHADER_MARKER,
        ...(this.device.kind === "webgpu" ? {
          webgpu: hillaireSkyWgsl(options),
          portableBindings: hillaireSkyPortableBindings(defines.fog)
        } : {})
      });
      this.programs.set(key, p);
    }
    return p;
  }

  private assertNativeSky(frame: SkyFrame, fog: SkyFogState | null): void {
    if (this.device.kind !== "webgpu") return;
    if (this.device.disposed) throw new RenderDeviceError("Render device is disposed", "DISPOSED_RESOURCE");
    if (this.device.contextLost) throw new RenderDeviceError("Render context is lost", "CONTEXT_LOST");
    assertNativeGradientSky(frame, skyProgramDefines(frame, { fog: fog !== null }), fog);
  }

  dispose(): void {
    try {
      this.disposePrograms();
    } finally {
      const geometry = this.fullscreen;
      this.fullscreen = null;
      geometry?.dispose();
    }
  }

  private disposePrograms(): void {
    const programs = [...this.programs.values()];
    this.programs.clear();
    const errors: unknown[] = [];
    for (const program of programs) {
      if (program.disposed) continue;
      try { program.dispose?.(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Sky shader disposal failed");
  }
}

/** The dedicated native gradient program covers a gradient (clouds included) without bands, stars or moon. */
function isNativeGradient(frame: SkyFrame, defines: ReturnType<typeof skyProgramDefines>): boolean {
  return defines.model === "GRADIENT" && (frame.gradient?.bands.length ?? 0) === 0 && !defines.stars && !defines.moon;
}

/**
 * Native WebGPU sky: Preetham, gradient (bands included), Hillaire and colour
 * models, each with stars, clouds and moon where the model has them, and
 * admitted background fog. HDRI and
 * cubemap backgrounds belong to the environment pass, not this program.
 */
function assertNativeGradientSky(frame: SkyFrame, defines: ReturnType<typeof skyProgramDefines>, fog: SkyFogState | null): void {
  const unsupported: string[] = [];
  const model = frame.model;
  if (!(model === "preetham" && frame.preetham) && !(model === "gradient" && frame.gradient) &&
    !(model === "hillaire" && frame.hillaire) && model !== "color") unsupported.push(`model:${model}`);
  if (defines.fog) unsupported.push(...unsupportedNativeFog(fog));
  if (unsupported.length) {
    throw new RenderDeviceError(
      `WebGPU sky does not support ${unsupported.join(", ")}`,
      "WEBGPU_SKY_UNSUPPORTED",
      { unsupported }
    );
  }
}

function finiteGpuNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isFinite(Math.fround(value));
}

function finiteVector(value: unknown, size: number): value is readonly number[] | Float32Array {
  if (!(Array.isArray(value) || value instanceof Float32Array) || value.length !== size) return false;
  for (const component of value) if (!finiteGpuNumber(component)) return false;
  return true;
}

/** Admit only inputs implemented by the native fog shader, before target switches or allocation. */
function unsupportedNativeFog(fog: SkyFogState | null): string[] {
  const f = fog?.uniforms;
  if (!fog || !f ||
    !finiteVector(f.fogA, 4) || !finiteVector(f.fogB, 4) ||
    !finiteVector(f.fogColor, 3) || !finiteVector(f.fogAbsorption, 3) ||
    !finiteVector(fog.cameraPosition, 3) || !finiteVector(fog.sunColor, 3) ||
    !finiteVector(fog.volumes, A3D_MAX_FOG_VOLUMES * 8) ||
    !finiteGpuNumber(f.fogMode) || !finiteGpuNumber(f.fogNear) || !finiteGpuNumber(f.fogFar) ||
    !finiteGpuNumber(fog.backgroundDistance)) {
    return ["background fog (invalid state)"];
  }
  const mode = f.fogMode;
  if (!Number.isInteger(mode) || mode < 0 || mode > 6) return [`background fog mode:${mode}`];
  if ((mode === 1 && (f.fogA[0] < 0 || f.fogA[1] < 0)) ||
    ((mode === 2 || mode === 3) && f.fogA[0] < 0) ||
    (mode === 5 && f.fogAbsorption.some((value) => value < 0))) {
    return ["background fog (negative density or absorption)"];
  }
  if (mode === 4) {
    const near = Math.fround(f.fogNear);
    const far = Math.fround(f.fogFar);
    if (far <= near || !Number.isFinite(Math.fround(far - near))) {
      return ["background fog (invalid linear range)"];
    }
  }
  if (mode >= 1 && mode <= 4 && Math.fround(f.fogB[2]) !== 0 && Math.abs(Math.fround(f.fogB[3])) >= 1) {
    return ["background fog (invalid sun anisotropy)"];
  }
  let hasVolume = false;
  for (let i = 0; i < A3D_MAX_FOG_VOLUMES; i++) {
    const offset = i * 8;
    const density = fog.volumes[offset + 7]!;
    if (density === 0) continue;
    const shape = fog.volumes[offset + 3]!;
    if (density < 0 || (shape !== 0 && shape !== 1) ||
      fog.volumes[offset + 4]! <= 0 || fog.volumes[offset + 5]! <= 0 || fog.volumes[offset + 6]! <= 0) {
      return ["background fog (invalid volume)"];
    }
    hasVolume = true;
  }
  // The existing atmosphere model only adds volume optical depth in modes
  // 1–3. Do not silently discard authored volumes in the other modes.
  if (hasVolume && (mode === 0 || mode >= 4)) return [`background fog volumes with mode:${mode}`];
  return [];
}

/** Background-phase pass handed to the frame graph each frame. */
export class SkyDrawPass extends BaseRenderPass {
  private spec: AuraSkySpecLike | null = null;
  private time = 0;
  private viewProjection: Float32Array = IDENTITY;

  constructor(private readonly device: RenderDevice) {
    // T0-34 / #1111: the background phase runs only after
    // EnvironmentBackgroundPass, which writes "environment-background-color"
    // (ENVIRONMENT_BACKGROUND_COLOR_RESOURCE, literal to keep that module out
    // of the vfx chunk). Writing `aura.scene.color` collided with the final
    // transparent pass on the v2 output path ("written by both" throw).
    super("prd07.sky.background", ["environment-background-color"], ["prd07.sky.background.color"]);
  }

  setSpec(spec: AuraSkySpecLike, time: number): void {
    this.spec = spec;
    this.time = time;
    skyPassFor(this.device).setSpec(spec, time);
  }

  /** P4-T7 — fog applied at backgroundDistance when the spec affects the background. */
  setFog(fog: SkyFogState | null): void {
    skyPassFor(this.device).setFog(fog);
  }

  setViewProjection(vp: Float32Array): void {
    this.viewProjection = vp;
  }

  execute(_context: RenderPassContext): void {
    if (!this.spec) return;
    skyPassFor(this.device).drawSky(this.viewProjection);
  }

  /** After-opaque fallback draw (no environment background this frame). */
  executeDepthTested(): void {
    if (!this.spec) return;
    skyPassFor(this.device).drawSky(this.viewProjection, true);
  }
}

const passes = new WeakMap<RenderDevice, SkyBackgroundPass>();

export function skyPassFor(device: RenderDevice): SkyBackgroundPass {
  let pass = passes.get(device);
  if (!pass) {
    pass = new SkyBackgroundPass(device);
    passes.set(device, pass);
  }
  return pass;
}

const drawPasses = new WeakMap<RenderDevice, SkyDrawPass>();

export function skyDrawPassFor(device: RenderDevice): SkyDrawPass {
  let pass = drawPasses.get(device);
  if (!pass) {
    pass = new SkyDrawPass(device);
    drawPasses.set(device, pass);
  }
  return pass;
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function skyClip(device: RenderDevice): number {
  return skyClipZ(device.getDepthConvention?.());
}

function invert(m: Float32Array): Float32Array {
  if (!m || m.length < 16) return IDENTITY;
  return new Float32Array(invertMat4(m as unknown as import("@aura3d/scene").Mat4) as unknown as Float32Array);
}

/** Pack the SkyFrame into the sky program's uniforms. */
export function skyUniforms(
  frame: SkyFrame,
  invViewProj: Float32Array,
  time: number
): Map<string, import("../RenderDevice").UniformValue> {
  if (frame.hillaire) return hillaireSkyUniforms(frame.hillaire, invViewProj);
  const pre = frame.preetham;
  const grad = frame.gradient;
  const uniforms = new Map<string, import("../RenderDevice").UniformValue>();
  uniforms.set("u_invViewProj", invViewProj);
  uniforms.set("u_sunDirection", pre?.sunDirection ?? grad?.sunDirection ?? [0, 1, 0]);
  uniforms.set("u_sunE", pre?.sunE ?? 0);
  uniforms.set("u_sunfade", pre?.sunfade ?? (grad ? gradientSunfade(grad) : 1));
  uniforms.set("u_betaR", pre?.betaR ?? [0, 0, 0]);
  uniforms.set("u_betaM", pre?.betaM ?? [0, 0, 0]);
  uniforms.set("u_mieDirectionalG", pre?.mieDirectionalG ?? 0.8);
  uniforms.set("u_zenith", grad?.zenith ?? frame.color);
  uniforms.set("u_horizon", grad?.horizon ?? frame.color);
  uniforms.set("u_ground", grad?.ground ?? [0.12, 0.12, 0.13]);
  uniforms.set("u_exponent", grad?.exponent ?? 1.6);
  uniforms.set("u_horizonGlow", grad?.horizonGlow ?? 0.35);
  const bands = grad?.bands ?? [];
  uniforms.set("u_bandCount", bands.length);
  // GU47 phase 2: always upload the full declared arrays (vec4[4], vec3[4]).
  // A sky with no bands (sky-night-stars) used to send zero-length arrays,
  // which the device rejects; unused slots are zero and u_bandCount gates them.
  const bandParams = new Float32Array(SKY_BAND_CAPACITY * 4);
  const bandColors = new Float32Array(SKY_BAND_CAPACITY * 3);
  bands.slice(0, SKY_BAND_CAPACITY).forEach((b, i) => {
    bandParams.set([b.elevationDeg, b.widthDeg, b.intensity, 0], i * 4);
    bandColors.set([b.color[0], b.color[1], b.color[2]], i * 3);
  });
  uniforms.set("u_bandParams", bandParams);
  uniforms.set("u_bandColors", bandColors);
  uniforms.set("u_intensity", frame.intensity);
  uniforms.set("u_showSunDisc", pre?.showSunDisc ?? 1);
  uniforms.set("u_time", time);
  uniforms.set("u_starDensity", frame.stars.density);
  uniforms.set("u_starIntensity", frame.stars.intensity);
  uniforms.set("u_cloudCoverage", frame.clouds.coverage);
  uniforms.set("u_cloudDensity", frame.clouds.density);
  uniforms.set("u_cloudElevation", frame.clouds.elevation);
  uniforms.set("u_cloudScaleSpeed", [frame.clouds.scale, frame.clouds.speed]);
  uniforms.set("u_cloudTint", [frame.clouds.color[0], frame.clouds.color[1], frame.clouds.color[2]]);
  const moon = frame.moon;
  uniforms.set("u_moonDirection", moon?.direction ?? [0, -1, 0]);
  uniforms.set("u_moonColor", moon?.color ?? [0, 0, 0]);
  uniforms.set("u_moonPhase", moon?.phase ?? 0);
  uniforms.set("u_moonIntensity", moon?.intensity ?? 0);
  uniforms.set("u_moonAngularCos", moon ? Math.cos(moon.size) : 1);
  // 5.7.0 stylised gradient: only its own program declares these, so classic skies upload exactly what they did.
  if (grad?.stylized) for (const [name, value] of stylizedGradientUniforms(grad.stylized)) uniforms.set(name, value);
  return uniforms;
}

/** Uniforms of the Hillaire sky program: exactly its declared inputs (`HILLAIRE_SKY_PORTABLE_BINDINGS`). */
function hillaireSkyUniforms(
  hillaire: NonNullable<SkyFrame["hillaire"]>,
  invViewProj: Float32Array
): Map<string, import("../RenderDevice").UniformValue> {
  const uniforms = new Map<string, import("../RenderDevice").UniformValue>();
  uniforms.set("u_invViewProj", invViewProj);
  for (const [name, value] of Object.entries(packHillaireUniforms(hillaire))) uniforms.set(name, value);
  return uniforms;
}

/** The `u_sg*` uniforms of the 5.7.0 stylised gradient program (layout documented in sky.glsl.ts). */
export function stylizedGradientUniforms(sg: StylizedGradientFrame): Map<string, import("../RenderDevice").UniformValue> {
  const out = new Map<string, import("../RenderDevice").UniformValue>();
  out.set("u_sgShape", [sg.horizonHeight, sg.horizonSharpness, sg.groundBlend[0], sg.groundBlend[1]]);
  out.set("u_sgZenith", [sg.zenithBlend[0], sg.zenithBlend[1], sg.mid.length, sg.sunColor ? 1 : 0]);
  const midColor = new Float32Array(SKY_GRADIENT_MID_CAPACITY * 3);
  const midRange = new Float32Array(SKY_GRADIENT_MID_CAPACITY * 4);
  sg.mid.slice(0, SKY_GRADIENT_MID_CAPACITY).forEach((band, i) => {
    midColor.set(band.color, i * 3);
    midRange.set([band.blend[0], band.blend[1], 0, 0], i * 4);
  });
  out.set("u_sgMidColor", midColor);
  out.set("u_sgMidRange", midRange);
  out.set("u_sgSunColor", sg.sunColor ?? [0, 0, 0]);
  out.set("u_sgSunDisc", [sg.discCosOuter, sg.discCosInner, sg.discIntensity, sg.discBlend === "replace" ? 1 : 0]);
  // Unused lobes: exponent 1, intensity 0 (pow(0, 0) is undefined in GLSL).
  const glow = new Float32Array(SKY_GRADIENT_GLOW_CAPACITY * 4);
  for (let i = 0; i < SKY_GRADIENT_GLOW_CAPACITY; i++) {
    const lobe = sg.glow[i];
    glow.set([lobe?.exponent ?? 1, lobe?.intensity ?? 0, 0, 0], i * 4);
  }
  out.set("u_sgGlow", glow);
  out.set("u_sgHazeColor", sg.haze.color);
  out.set("u_sgHaze", [sg.haze.intensity, sg.haze.falloff, sg.dither ? 1 : 0, 0]);
  return out;
}

/**
 * GU47 E-G (WP-7): the night term for gradient skies. The program shows stars
 * and the moon by `(1 - u_sunfade)`, and a gradient frame has no Preetham
 * `sunfade`, so the old constant 1 hid both on every gradient sky. Day (sun
 * above 6°) stays 1; night (no sun, or sun below the horizon) is 0.5, which
 * makes the star term `starfield * intensity * 1` — the intensity already
 * carries the StarField twilight fade (SkyEval).
 */
export function gradientSunfade(grad: { readonly sunDirection: readonly [number, number, number] | null }): number {
  const elevationDeg = grad.sunDirection
    ? (Math.asin(Math.max(-1, Math.min(1, grad.sunDirection[1]))) * 180) / Math.PI
    : -90;
  return 1 - 0.5 * starVisibilityAtSunElevation(elevationDeg);
}

/** View-projection for the current context's camera (identity when absent). */
export function contextViewProjection(ctx: FrameContributorContext): Float32Array {
  const vp = ctx.camera?.viewProjectionMatrix;
  if (!vp) return IDENTITY;
  // The sky unprojects clip z = 1 as the far plane to get a view direction; a reversed camera maps z = 1 to its near
  // plane (whose world point is about the eye, not a direction), so it is re-expressed in standard depth first.
  const standard = standardViewProjection(vp, ctx.camera?.depth);
  return standard === vp ? vp : Float32Array.from(standard);
}

registerProbeSkyPassFactory((device) => new SkyBackgroundPass(device));
