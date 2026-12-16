/**
 * PRD-10 §8.6/§9.1 / T4.2–T4.5 — `WaterRuntime`: the Path S frame path for
 * `water` nodes.
 *
 * - `background`: `reflectionViewPass` per planar-requested water (§9.1 step
 *   2, <2% coverage skip), re-drawing reflection-layer items through the
 *   oblique-clipped mirror camera including terrain and runtime-tagged items.
 * - `after-opaque`: `sceneCopyFallbackPass` publishes `prd10.scene.*.copy`.
 * - `transparent`: the water surface (blend on, depth write on per §9.1 step
 *   6) plus the §8.7 underwater shell when the camera is submerged.
 *
 * Grid geometry is generated per node: N×N quads covering the shape's world
 * extent; `a_shore` bakes the shore distance used by the §8.6 Low path.
 */
import type { RenderBuffer, RenderDevice, RenderPass, RenderPassContext, RenderShaderProgram, UniformValue } from "@aura3d/rendering";
import { ForwardPass, LightCollector, Sampler, Texture, TextureBinding, VertexFormat } from "@aura3d/rendering";
import { depthModeId, qrCoreOutputOn } from "@aura3d/rendering";
import type { FrameContributorContext, RenderItem } from "@aura3d/rendering/contracts";
import {
  reflectionKey, retireWaterReflections,
  SCENE_COPY_COLOR_KEY,
  SCENE_COPY_DEPTH_KEY,
  UNDERWATER_KEY,
  SIERRA_ABSORPTION,
  getCachedSierraSpectralSlopeAtlas,
  getCachedSierraSurfaceAtlas,
  reflectionViewPass,
  drawSubmergedScene,
  sceneCopyFallbackPass,
  sceneCopyTextures,
  waterShaderSources,
  underwaterShaderSources,
  type ReflectionRequest
} from "@aura3d/rendering/world";
import { colorToLinearRgba } from "../../agent-api/colorUtils.js";
import { resolveTierValue, terrainRecordIds } from "../../agent-api/world/terrain.js";
import { drawTerrainsForReflection } from "./TerrainRuntime.js";
import { tierForSettings } from "./WorldFramePasses.js";
import { gridBounds, waterGridSize, waterImmersion, waterShoreDistance, waterRecordFor, waterRecordIds, type WaterRecord } from "../../agent-api/world/water.js";
import type { AuraWorldQualityTier } from "../../agent-api/world/types.js";

const WATER_FORMAT = new VertexFormat([
  { semantic: "position", components: 3, offset: 0, shaderName: "a_position" },
  { semantic: "uv", components: 1, offset: 12, shaderName: "a_shore" }
]);

const LINEAR = new Sampler({ minFilter: "linear", magFilter: "linear" });
const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest" });
const REPEAT = new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "repeat", addressV: "repeat" });
const TRILINEAR_REPEAT = Sampler.trilinear({ wrap: "repeat", anisotropy: 4 });
const EMPTY_WAKE_VEC4 = new Float32Array(64);

interface WaterGpuState {
  readonly record: WaterRecord;
  vb: RenderBuffer | null;
  ib: RenderBuffer | null;
  vertexCount: number;
  indexCount: number;
  extent: number;
  centerX: number;
  centerZ: number;
  normalTex: Texture | null;
  normalTex1: Texture | null;
  foamTex: Texture | null;
  causticTex: Texture | null;
}

interface WaterDeviceState {
  programs: Map<string, RenderShaderProgram>;
  gridCache: Map<string, { record: WaterRecord; vb: RenderBuffer; ib: RenderBuffer; vertexCount: number; indexCount: number }>;
}

const deviceStates = new WeakMap<RenderDevice, WaterDeviceState>();
const gpuStates = new Map<string, WaterGpuState>();
/**
 * Blackboard flag set by the prd10 contributor when this frame ran the
 * `background` phase (lane 01 runs it only with an environment background).
 * Producers emitted only in `background` (planar reflections) exist iff set.
 */
/** u_waveSpeed is vec4[8] (x used): 32 floats upload as a vec4 array; the device rejects 8-float arrays. */
function waveSpeedVec4(speed: ArrayLike<number>): Float32Array {
  const out = new Float32Array(32);
  for (let i = 0; i < Math.min(8, speed.length); i += 1) out[i * 4] = speed[i]!;
  return out;
}
export const WORLD_BACKGROUND_PHASE_KEY = "prd10.backgroundPhase";
let frameCtx: FrameContributorContext | null = null;

function deviceState(device: RenderDevice): WaterDeviceState {
  let s = deviceStates.get(device);
  if (!s) {
    s = { programs: new Map(), gridCache: new Map() };
    deviceStates.set(device, s);
  }
  return s;
}

/** GPU-state record per registered water node (lazily grid-built on draw). */
function waterState(id: string): WaterGpuState | null {
  const record = waterRecordFor(id);
  if (!record) return null;
  let st = gpuStates.get(id);
  if (!st || st.record !== record) {
    st = {
      record,
      vb: null, ib: null, vertexCount: 0, indexCount: 0,
      extent: gridBounds(record).extent, centerX: 0, centerZ: 0,
      normalTex: null, normalTex1: null, foamTex: null, causticTex: null
    };
    gpuStates.set(id, st);
  }
  return st;
}

export function allWaterStates(): WaterGpuState[] {
  const out: WaterGpuState[] = [];
  for (const id of waterRecordIds()) {
    const st = waterState(id);
    if (st) out.push(st);
  }
  return out;
}

export { waterShoreDistance } from "../../agent-api/world/water.js";

/** Grid over the shape extent; `a_shore` = shoreDistance per vertex. */
function buildGrid(record: WaterRecord, res = waterGridSize): { vertices: Float32Array; indices: Uint32Array; extent: number; center: readonly [number, number] } {
  const { extent, center: [cx, cz] } = gridBounds(record);
  const half = extent / 2;
  const verts = new Float32Array(res * res * 4);
  for (let r = 0; r < res; r += 1) {
    for (let c = 0; c < res; c += 1) {
      const x = -half + (c / (res - 1)) * extent;
      const z = -half + (r / (res - 1)) * extent;
      const o = (r * res + c) * 4;
      verts[o] = x;
      verts[o + 1] = 0;
      verts[o + 2] = z;
      verts[o + 3] = waterShoreDistance(record, x + cx, z + cz);
    }
  }
  const idx = new Uint32Array((res - 1) * (res - 1) * 6);
  let o = 0;
  for (let r = 0; r < res - 1; r += 1) {
    for (let c = 0; c < res - 1; c += 1) {
      const a = r * res + c, b = a + 1, d = a + res, e = d + 1;
      idx[o++] = a; idx[o++] = d; idx[o++] = b;
      idx[o++] = b; idx[o++] = d; idx[o++] = e;
    }
  }
  return { vertices: verts, indices: idx, extent, center: [cx, cz] };
}

/** Device that created each state's `vb`/`ib`: a state outliving a setScene can meet a new device before the old buffers are disposed. */
const gridDevices = new WeakMap<WaterGpuState, RenderDevice>();

function gridFor(device: RenderDevice, ds: WaterDeviceState, st: WaterGpuState): boolean {
  // The GPU state outlives a setScene when the water record does (module-level, keyed by node id): its buffers belong to the
  // disposed device then, so a state whose buffers are gone is rebuilt below instead of drawn.
  if (st.vb && st.ib && gridDevices.get(st) === device && !st.vb.disposed && !st.ib.disposed) return true;
  const grid = buildGrid(st.record);
  // A cached grid is reused only while its device buffers are still live and match this grid's size: setScene disposes the
  // previous scene's water buffers, and handing a disposed buffer to the next scene's water draw throws "Buffer is not a
  // live WebGL2 resource owned by this device" (Aura Links course switching, 2026-11-04).
  const cached = ds.gridCache.get(st.record.node.id);
  const reusable = cached !== undefined && cached.record === st.record && !cached.vb.disposed && !cached.ib.disposed
    && cached.vertexCount === grid.vertices.length / 4 && cached.indexCount === grid.indices.length;
  if (cached && !reusable) {
    cached.vb.dispose();
    cached.ib.dispose();
  }
  gridDevices.set(st, device);
  st.vb = reusable ? cached.vb : device.createBuffer("vertex", grid.vertices.byteLength, grid.vertices);
  st.ib = reusable ? cached.ib : device.createBuffer("index", grid.indices.byteLength, grid.indices);
  ds.gridCache.set(st.record.node.id, { record: st.record, vb: st.vb, ib: st.ib, vertexCount: grid.vertices.length / 4, indexCount: grid.indices.length });
  st.vertexCount = grid.vertices.length / 4;
  st.indexCount = grid.indices.length;
  st.extent = grid.extent;
  [st.centerX, st.centerZ] = grid.center;
  return true;
}

// Internal regression-test hook (not a declared export): build or reuse the water grid on `device`, reachable under a
// registered symbol on `allWaterStates` so the published declarations of this module are unchanged in a patch release.
Object.defineProperty(allWaterStates, Symbol.for("@aura3d/engine:ensureWaterGrid"), {
  value: (device: RenderDevice, st: WaterGpuState): boolean => gridFor(device, deviceState(device), st)
});

// ---- cached Sierra procedural detail textures (zero per-scene rebuild cost)
// Lazy-initialized once per process on first water draw:
// - spectralSlopes (128x128 RGBA8, mipmapped): RG = 26.4 m swell slopes, BA = 5.82 m chop slopes
// - surfaceAtlas (256x256 RGBA8, mipmapped): RG = multi-octave slopes, B = intensity, A = Voronoi bubble edge

let sharedSpectralSlopeTex: Texture | null = null;
let sharedSurfaceAtlasTex: Texture | null = null;

function sierraSpectralSlopeTexture(): Texture {
  if (!sharedSpectralSlopeTex || sharedSpectralSlopeTex.disposed) {
    sharedSpectralSlopeTex = new Texture({
      width: 128,
      height: 128,
      format: "rgba8",
      colorSpace: "linear",
      generateMipmaps: true,
      copyCpuData: false,
      label: "prd10.water.sierra.spectralSlopes",
      data: getCachedSierraSpectralSlopeAtlas(128)
    });
  }
  return sharedSpectralSlopeTex;
}

function sierraSurfaceAtlasTexture(): Texture {
  if (!sharedSurfaceAtlasTex || sharedSurfaceAtlasTex.disposed) {
    sharedSurfaceAtlasTex = new Texture({
      width: 256,
      height: 256,
      format: "rgba8",
      colorSpace: "linear",
      generateMipmaps: true,
      copyCpuData: false,
      label: "prd10.water.sierra.surfaceAtlas",
      data: getCachedSierraSurfaceAtlas(256)
    });
  }
  return sharedSurfaceAtlasTex;
}

function detailTex(st: WaterGpuState, kind: "normal" | "normal1" | "foam" | "caustics"): Texture {
  const t = kind === "normal" || kind === "normal1" ? sierraSpectralSlopeTexture() : sierraSurfaceAtlasTexture();
  if (kind === "normal") st.normalTex = t;
  else if (kind === "normal1") st.normalTex1 = t;
  else if (kind === "foam") st.foamTex = t;
  else st.causticTex = t;
  return t;
}

function resolveWaterAbsorption(opts: WaterRecord["options"]): readonly [number, number, number] {
  if (opts.optics === "classic") return opts.absorption ?? [0.45, 0.09, 0.06];
  if (!opts.absorption) return SIERRA_ABSORPTION;
  return [
    0.35 * SIERRA_ABSORPTION[0] + 0.65 * opts.absorption[0],
    0.35 * SIERRA_ABSORPTION[1] + 0.65 * opts.absorption[1],
    0.35 * SIERRA_ABSORPTION[2] + 0.65 * opts.absorption[2]
  ];
}

function programFor(device: RenderDevice, ds: WaterDeviceState, key: string, make: () => ReturnType<RenderDevice["createShaderProgram"]>): RenderShaderProgram | null {
  let p = ds.programs.get(key);
  if (p && !p.disposed) return p;
  try {
    p = make();
    ds.programs.set(key, p);
    return p;
  } catch (error) {
    // GU47 E-G phase 2: a failed water program used to skip the draw silently.
    if (!warnedProgramKeys.has(key) && typeof console !== "undefined") {
      warnedProgramKeys.add(key);
      console.warn(`prd10.water: water program "${key}" failed to build; the water surface is not drawn. ${error instanceof Error ? error.message : String(error)}`);
    }
    return null;
  }
}

const warnedProgramKeys = new Set<string>();

function reflectionRequest(st: WaterGpuState, tier: AuraWorldQualityTier): ReflectionRequest | null {
  const mode = resolveTierValue<"ibl" | "ssr" | "planar">(st.record.options.reflection ?? { low: "ibl", medium: "ibl", high: "planar", ultra: "planar" }, tier);
  if (mode !== "planar") return null;
  return { waterId: st.record.node.id, planeY: st.record.height, extent: st.extent, layers: st.record.options.reflectionLayers ?? ["terrain", "kit", "hero"] };
}

function wantsRefraction(st: WaterGpuState, tier: AuraWorldQualityTier): boolean {
  return resolveTierValue<boolean>(st.record.options.refraction ?? { low: false, medium: true, high: true, ultra: true }, tier) ?? false;
}

function wantsCopy(st: WaterGpuState, tier: AuraWorldQualityTier): boolean {
  const reflection = st.record.options.reflection;
  return wantsRefraction(st, tier) || (reflection !== undefined && resolveTierValue(reflection, tier) === "ssr");
}

function sceneLights(ctx: FrameContributorContext) {
  const source = ctx.source;
  return source?.collectedLights ? [...source.collectedLights] : source?.scene ? new LightCollector().collect(source.scene) : [];
}

/** A layer matches a stable runtime ID or the exact prefix in a layer:label pair. */
export function reflectionItems(items: readonly RenderItem[], layers: readonly string[]): RenderItem[] {
  const mask = new Set(layers);
  return items.filter(item => (item.diagnosticNodeId !== undefined && mask.has(item.diagnosticNodeId)) ||
    (item.label !== undefined && (mask.has(item.label) || mask.has(item.label.split(":", 1)[0]!))));
}

/** §9.1 step 2 — planar reflections, before world opaque on Path S. */
export function waterBackgroundPasses(ctx: FrameContributorContext): readonly RenderPass[] {
  frameCtx = ctx;
  const tier = tierForSettings(ctx.tier);
  const out: RenderPass[] = [];
  const active: string[] = [];
  for (const st of allWaterStates()) {
    const req = reflectionRequest(st, tier);
    if (!req) continue;
    active.push(reflectionKey(ctx, req));
    out.push(reflectionViewPass(ctx, req, (device, mirrorVP, mirrorEye) => {
      if (req.layers.includes("terrain")) drawTerrainsForReflection(ctx, device, mirrorVP, mirrorEye);
      const items = reflectionItems(ctx.items, req.layers);
      if (items.length) {
        const lighting = ctx.source?.environmentLighting;
        new ForwardPass({
          items, lights: sceneLights(ctx), cameraPosition: mirrorEye, cameraViewProjectionMatrix: mirrorVP,
          outputColorSpace: "linear", ...(lighting ? { environmentLighting: lighting } : {})
        }).execute({ device, width: Math.max(1, ctx.width >> 1), height: Math.max(1, ctx.height >> 1) });
      }
    }));
  }
  if (ctx.device) retireWaterReflections(ctx, active);
  return out;
}

/** §9.1 step 5 — scene color/depth copies for refraction + shore foam. */
export function waterAfterOpaquePasses(ctx: FrameContributorContext): readonly RenderPass[] {
  const tier = tierForSettings(ctx.tier);
  const needs = allWaterStates().some((st) => wantsCopy(st, tier));
  return needs ? [sceneCopyFallbackPass(ctx)] : [];
}

/** §9.1 step 6 + §8.7 — water surfaces and the underwater shell. */
export function waterTransparentPass(ctx: FrameContributorContext): RenderPass {
  const tier = tierForSettings(ctx.tier);
  const states = allWaterStates();
  // T0-33: declare a read only when its producer exists this frame — the
  // planar reflection pass and the scene copies are emitted only when a
  // state actually requests them, so reading them unconditionally threw
  // "reads X, but no pass writes it" and killed the frame loop. The opaque
  // read orders water after prd01.opaque on Path S (always emitted).
  // The opaque forward pass writes `aura.scene.color.opaque` only on the
  // C-23 HDR output path (A3D_QR_CORE_OUTPUT); the legacy path's ForwardPass
  // writes `color`. Reading the wrong one threw "no pass writes it" under
  // `world` without `core` and killed the frame loop.
  const reads: string[] = [qrCoreOutputOn(ctx.flags) ? "aura.scene.color.opaque" : "color"];
  if (terrainRecordIds().length > 0) reads.push("prd10.terrain.color");
  // Planar reflection producers are emitted in `background` only; on a
  // colour-background frame they do not exist and water falls back to IBL.
  const backgroundRan = ctx.blackboard.get(WORLD_BACKGROUND_PHASE_KEY) === true;
  if (backgroundRan) for (const st of states) {
    const request = reflectionRequest(st, tier);
    if (request) reads.push(reflectionKey(ctx, request));
  }
  if (states.some((st) => wantsCopy(st, tier))) reads.push(SCENE_COPY_COLOR_KEY, SCENE_COPY_DEPTH_KEY);
  return {
    name: "prd10.water",
    reads,
    writes: ["prd10.water.color"],
    execute(rp: RenderPassContext) {
      const device = rp.device;
      const camera = ctx.camera;
      const all = allWaterStates();
      if (!camera || all.length === 0) return;
      const ds = deviceState(device);
      const tier = tierForSettings(ctx.tier);
      const t = ctx.timeSeconds;
      const { color: colorCopy, depth: depthCopy } = sceneCopyTextures(ctx);
      const { near, far, orthographic, depth } = ctx.sceneDepth.linearize;
      const sun = sceneLights(ctx).find(light => light.kind === "directional");
      const env = ctx.source?.environmentLighting || undefined;
      const fog = ctx.source?.environmentFog || undefined;
      // Resolve overlapping bodies once. A raised pool takes precedence over
      // the ocean beneath it, and the opaque copy is attenuated only once.
      const immersed = all.filter(st => waterImmersion(st.record, camera.position, t))
        .sort((a, b) => b.record.height - a.record.height)[0];
      ctx.blackboard.set(UNDERWATER_KEY, Boolean(immersed));
      if (immersed && wantsCopy(immersed, tier)) {
        const opts = immersed.record.options;
        const scatter = opts.scatterColor ? colorToLinearRgba(opts.scatterColor) : [0.01, 0.1, 0.13];
        const profile = opts.environment;
        const sunlight = profile ? profile.sunColor.map(v => v * profile.sunIlluminanceLux / 10000)
          : sun ? sun.color.map(v => v * sun.intensity) : [2.2, 1.85, 1.35];
        drawSubmergedScene(ctx, device, resolveWaterAbsorption(opts),
          sunlight.map((value, channel) => value * scatter[channel]!));
      }
      for (const st of all) {
        if (!gridFor(device, ds, st)) continue;
        const record = st.record;
        const underwater = st === immersed;
        const request = reflectionRequest(st, tier);
        const planarTex = backgroundRan && request ? ctx.blackboard.get(reflectionKey(ctx, request)) as Texture | undefined : undefined;
        const copyReady = Boolean(colorCopy && depthCopy);
        const hasScene = wantsRefraction(st, tier) && copyReady;
        const bindScene = wantsCopy(st, tier) && copyReady;
        const reflectionMode = resolveTierValue<"ibl" | "ssr" | "planar">(record.options.reflection ?? { low: "ibl", medium: "ibl", high: "planar", ultra: "planar" }, tier) ?? "ibl";
        const mode = planarTex && reflectionMode === "planar" ? 2 : reflectionMode === "ssr" && copyReady ? 1 : 0;
        const key = underwater ? "underwater" : `${hasScene ? 1 : 0}`;
        const program = programFor(device, ds, key, () =>
          device.createShaderProgram(
            underwater ? underwaterShaderSources() : waterShaderSources({ hasScene, planar: mode === 2 })
          ));
        if (!program) continue;
        const authoredNormals = record.options.normalMaps;
        const normal0 = authoredNormals?.[0] ?? st.normalTex ?? detailTex(st, "normal");
        const normal1 = authoredNormals?.[1] ?? st.normalTex1 ?? detailTex(st, "normal1");
        st.foamTex ??= detailTex(st, "foam");
        st.causticTex ??= detailTex(st, "caustics");
        const w = record.waves;
        const opts = record.options;
        const shallow = opts.shallowColor ? colorToLinearRgba(opts.shallowColor) : [0.07, 0.26, 0.34, 1] as const;
        const deep = opts.deepColor ? colorToLinearRgba(opts.deepColor) : [0.002, 0.013, 0.033, 1] as const;
        const scatter = opts.scatterColor ? colorToLinearRgba(opts.scatterColor) : [0.01, 0.1, 0.13, 1] as const;
        const absorption = resolveWaterAbsorption(opts);
        const sierraMode = opts.optics === "classic" ? 0 : 1;
        const clarity = Math.min(Math.max(Number.isFinite(opts.clarity) ? (opts.clarity as number) : 1.0, 0.15), 4.0);
        const turbidity = Math.min(Math.max(Number.isFinite(opts.turbidity) ? (opts.turbidity as number) : 0.08, 0.0), 1.0);
        const windStrength = Math.min(Math.max(Number.isFinite(opts.windStrength) ? (opts.windStrength as number) : 1.0, 0.0), 3.0);
        const sunGlint = Math.min(Math.max(Number.isFinite(opts.sunGlint) ? (opts.sunGlint as number) : 1.0, 0.0), 4.0);
        const wakeUniforms = opts.wake !== false && record.wakeField ? record.wakeField.packUniforms(t) : null;
        const normal0Sampler = normal0.generateMipmaps ? TRILINEAR_REPEAT : REPEAT;
        const normal1Sampler = normal1.generateMipmaps ? TRILINEAR_REPEAT : REPEAT;
        const profile = opts.environment;
        const wind = profile?.wind;
        const direction = opts.flowDirectionDeg !== undefined ? opts.flowDirectionDeg * Math.PI / 180
          : wind ? Math.atan2(wind[2], wind[0]) : Math.atan2(0.02, 0.04);
        const speed = opts.normalSpeed ?? (wind ? Math.hypot(wind[0], wind[2]) : Math.hypot(0.04, 0.02));
        const sunDirection = profile?.sunDirection ?? (sun ? sun.direction.map(v => -v) : [-0.68, 0.62, -0.39]);
        const sunColor = profile ? profile.sunColor.map(v => v * profile.sunIlluminanceLux / 10000)
          : sun ? sun.color.map(v => v * sun.intensity) : [2.2, 1.85, 1.35];
        const sky = profile?.sky ?? env?.proceduralMap?.horizonColor ?? env?.hemisphere?.sky ?? env?.color ?? [0.42, 0.66, 0.82];
        const view = camera.viewMatrix;
        const uniforms = new Map<string, UniformValue>([
          ["u_viewProjection", camera.viewProjectionMatrix],
          ["u_worldOffset", new Float32Array([st.centerX, 0, st.centerZ])],
          ["u_waterHeight", record.height],
          ["u_waves", w.waves],
          ["u_waveSpeed", waveSpeedVec4(w.waveSpeed)],
          ["u_waveCount", w.waveCount],
          ["u_time", t],
          ["u_cameraPosition", new Float32Array([camera.position[0], camera.position[1], camera.position[2]])],
          ["u_viewport", new Float32Array([rp.width, rp.height])],
          ["u_near", near],
          ["u_far", far],
          ["u_depthMode", new Float32Array([orthographic ? 1 : 0, depthModeId(depth)])],
          ["u_normal0", new TextureBinding({ name: "u_normal0", texture: normal0, sampler: normal0Sampler })],
          ["u_normal1", new TextureBinding({ name: "u_normal1", texture: normal1, sampler: normal1Sampler })],
          ["u_sceneDepth", new TextureBinding({ name: "u_sceneDepth", texture: bindScene && depthCopy ? depthCopy : st.foamTex, sampler: NEAREST })],
          ["u_sceneColor", new TextureBinding({ name: "u_sceneColor", texture: bindScene && colorCopy ? colorCopy : st.foamTex, sampler: LINEAR })],
          ["u_planarReflection", new TextureBinding({ name: "u_planarReflection", texture: planarTex ?? st.foamTex, sampler: LINEAR })],
          ["u_foam", new TextureBinding({ name: "u_foam", texture: st.foamTex, sampler: TRILINEAR_REPEAT })],
          ["u_causticAtlas", new TextureBinding({ name: "u_causticAtlas", texture: st.causticTex, sampler: TRILINEAR_REPEAT })],
          ["u_flowMap", new TextureBinding({ name: "u_flowMap", texture: opts.flowMap ?? normal0, sampler: REPEAT })],
          ["u_flow0", new Float32Array([Math.cos(direction) * speed, Math.sin(direction) * speed])],
          ["u_flow1", new Float32Array([opts.flowMap ? 1 : 0, speed])],
          ["u_flowMapSize", opts.flowMapSize ?? opts.detailSize ?? 4],
          ["u_detailSize", opts.detailSize ?? 4],
          ["u_reflectionScale", opts.reflectionScale ?? 1],
          ["u_opacity", opts.opacity ?? 1],
          ["u_viewDepth", new Float32Array([-view[2]!, -view[6]!, -view[10]!, -view[14]!])],
          ["u_normalScale", Math.min(Math.max(Number.isFinite(opts.normalScale) ? (opts.normalScale as number) : 1, 0), 2.5)],
          ["u_absorption", new Float32Array(absorption)],
          ["u_scatterColor", new Float32Array([scatter[0]!, scatter[1]!, scatter[2]!])],
          ["u_deepColor", new Float32Array([deep[0]!, deep[1]!, deep[2]!])],
          ["u_shallowColor", new Float32Array([shallow[0]!, shallow[1]!, shallow[2]!])],
          ["u_refractionStrength", opts.refractionStrength ?? 0.05],
          ["u_reflectionMode", mode],
          ["u_reflectionDistort", opts.distortion ?? 0.02],
          ["u_foamShoreDepth", opts.foam?.shoreDepth ?? 1.5],
          ["u_foamCrest", opts.foam?.crest ?? 0.6],
          ["u_sunGlint", sunGlint],
          ["u_sierraParams", new Float32Array([clarity, turbidity, windStrength, sierraMode])],
          ["u_wakeRipples", wakeUniforms ? wakeUniforms.wakeRipples : EMPTY_WAKE_VEC4],
          ["u_wakeTrails", wakeUniforms ? wakeUniforms.wakeTrails : EMPTY_WAKE_VEC4],
          ["u_wakeMeta", wakeUniforms ? wakeUniforms.wakeMeta : EMPTY_WAKE_VEC4],
          ["u_causticScale", opts.causticScale ?? 2],
          ["u_causticStrength", opts.caustics === false ? 0 : opts.causticStrength ?? 0.6],
          ["u_sunDirection", new Float32Array(sunDirection)],
          ["u_sunColor", new Float32Array(sunColor)],
          ["u_skyHorizonColor", new Float32Array(sky)],
          ["u_shIrradiance", new Float32Array(36)], // vec4[9]
          ["u_fogColor", new Float32Array(fog?.color ?? sky)],
          ["u_fogNearFar", new Float32Array(profile ? [0, profile.visibilityMeters] : fog ? [fog.near, fog.far] : [200, 1200])],
          ["u_ambientSH", new Float32Array([0.25, 0.28, 0.32])],
          ["u_surfaceColor", new Float32Array([0.165, 0.561, 0.69])],  // #2a8fb0
          ["u_deepGradient", new Float32Array([0.008, 0.063, 0.094])]  // #021018
        ]);
        device.draw({
          label: `prd10.water.${record.node.id}`,
          topology: "triangles",
          renderState: { depthTest: true, depthWrite: true, depthCompare: "less-equal", cullMode: underwater ? "front" : "back", blend: !underwater },
          vertexBuffer: st.vb!,
          vertexFormat: WATER_FORMAT,
          vertexCount: st.vertexCount,
          indexBuffer: st.ib!,
          indexType: "uint32",
          indexCount: st.indexCount,
          shader: program,
          uniforms
        });
        const active = mode === 2 ? "planar" : mode === 1 ? "ssr" : "ibl";
        record.reflections?.set(ctx.viewId ?? null, {
          requested: reflectionMode, active,
          ...(active === reflectionMode ? {} : { fallback: reflectionMode === "ssr" ? "scene-copy-unavailable" : "capture-unavailable" })
        });
      }
    }
  };
}

/** Caustics/light queries for diagnostics. */
export function prd10WaterCount(): number {
  return waterRecordIds().length;
}

/** Lane-internal: keep for parity with frameCtx usage in future phases. */
export function waterFrameContext(): FrameContributorContext | null {
  return frameCtx;
}
