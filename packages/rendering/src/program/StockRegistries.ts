/**
 * Internal registration seams for stock lane verifiers and optional runtime
 * hooks so core modules (`ProgramGeneratorCore`, `ForwardPass`, `Deform`,
 * `SelectiveBloom`, `Renderer`, `Prd02DepthShaderLibrary`, `ShadowSystem`) do
 * not statically retain optional VFX, atmosphere, world, physical-lobe,
 * deform, or WebGPU subsystems on minimal WebGL2 startup paths.
 *
 * Not exported from `@aura3d/rendering`: only audited internal modules
 * register their stock verifiers here when those modules are loaded. When an
 * optional module has not been loaded, none of its stock objects can exist in
 * memory, so returning `false` / `undefined` is observationally identical.
 */

import type { QrFlagName } from "../contracts/core";
import type { FrameContributor, FrameContributorContext } from "../contracts/frameGraph";
import type { MaterialLobe } from "../contracts/materialLobes";
import type { ShaderChunk, ShaderFeature } from "../contracts/program";
import type { RenderItem } from "../contracts/renderItem";
import type { DepthVariantFeature } from "../contracts/shadows";
import type { AuraSkySpecLike } from "../contracts/atmosphere";
import type { RenderDevice, RenderShaderProgram, UniformValue } from "../RenderDevice";
import type { SkinningPaletteTextureCache } from "../SkinningPaletteTextureCache";
import type { NativePointQuadArena, NativePointQuadDevice } from "../webgpu/NativePointQuads";

type ChunkVerifier = (chunk: ShaderChunk) => boolean;
type FeatureVerifier = (feature: ShaderFeature) => boolean;
type LobeVerifier = (lobe: MaterialLobe) => boolean;
type ContributorVerifier = (contributor: FrameContributor) => boolean;
type DeviceContributorVerifier = (contributor: FrameContributor, device: RenderDevice) => boolean;
type ObjectVerifier = (feature: object) => boolean;

export interface WetnessUniformStateLike {
  readonly wetness: number;
  readonly puddleThreshold: number;
  readonly rainRipples: number;
  readonly snowCover: number;
  readonly puddleNoise: unknown;
}

export interface ProbeSkyPassLike {
  setFog(fog: null): void;
  setSpec(spec: AuraSkySpecLike, time: number): void;
  drawSky(viewProjection: Float32Array): void;
  dispose(): void;
}

const ZERO_WETNESS: WetnessUniformStateLike = Object.freeze({
  wetness: 0,
  puddleThreshold: 0.5,
  rainRipples: 0,
  snowCover: 0,
  puddleNoise: null
});

const signalChunkVerifiers = new Set<ChunkVerifier>();
const selectiveBloomFeatureVerifiers = new Set<FeatureVerifier>();
const coreReplaySafeFeatureVerifiers = new Set<FeatureVerifier>();
const staticForwardFeatureVerifiers = new Set<FeatureVerifier>();
const prd04FeatureVerifiers = new Set<FeatureVerifier>();
const prd04ReplaySafeFeatureVerifiers = new Set<FeatureVerifier>();
const prd04LobeVerifiers = new Set<LobeVerifier>();
const prd04ReplaySafeLobeVerifiers = new Set<LobeVerifier>();
const prd07BloomFeatureVerifiers = new Set<FeatureVerifier>();
const prd10WindDeformVerifiers = new Set<(feature: ShaderFeature | DepthVariantFeature) => boolean>();
const offscreenContributorVerifiers = new Set<ContributorVerifier>();
const emptyOutputContributorVerifiers = new Set<DeviceContributorVerifier>();
const prd02DepthFeatureVerifiers = new Set<ObjectVerifier>();

type WindOffsetWgslFn = (fn: string, dirStrength: string, gustParams: string, texture: string, sampler: string) => string;
let prd07IsOriginalFeature: ((feature: ShaderFeature) => boolean) | undefined;
let prd07OriginalFeatureFlag: ((feature: ShaderFeature) => string | undefined) | undefined;
let prd10WindOffsetWgslProvider: WindOffsetWgslFn | undefined;
let prd07DisposeGpuSimsForOwner: ((device: RenderDevice, owner: object) => void) | undefined;
let prd07ForwardFogActiveReader: ((frame?: FrameContributorContext) => boolean) | undefined;
let prd07ReadWetnessState: ((frame?: FrameContributorContext) => WetnessUniformStateLike) | undefined;
let prd07ApplyNativeWetnessCpu: ((
  albedo: readonly [number, number, number],
  roughness: number,
  state: WetnessUniformStateLike
) => { readonly albedo: readonly [number, number, number]; readonly roughness: number }) | undefined;
let probeSkyPassFactory: ((device: RenderDevice) => ProbeSkyPassLike) | undefined;
let prd06PaletteCache: SkinningPaletteTextureCache | undefined;
let prd06FlagsOnHook: ((name: QrFlagName) => boolean) | undefined;
let prd06BindMorphTextureUniforms: ((
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
) => boolean) | undefined;
let nativePointQuadArenaFactory: ((
  device: NativePointQuadDevice,
  limits: { readonly maxCpuBytes: number; readonly maxGpuBytes: number; readonly maxStreamBytes: number }
) => NativePointQuadArena) | undefined;
let stockVelocityFeature: ShaderFeature | undefined;

const signalChunkMatchCache = new WeakMap<ShaderChunk, ChunkVerifier>();
const selectiveBloomMatchCache = new WeakMap<ShaderFeature, FeatureVerifier>();
const coreReplaySafeMatchCache = new WeakMap<ShaderFeature, FeatureVerifier>();
const staticForwardMatchCache = new WeakMap<ShaderFeature, FeatureVerifier>();
const prd04FeatureMatchCache = new WeakMap<ShaderFeature, FeatureVerifier>();
const prd04ReplaySafeMatchCache = new WeakMap<ShaderFeature, FeatureVerifier>();

function matchCachedVerifier<T extends object>(
  verifiers: ReadonlySet<(item: T) => boolean>,
  cache: WeakMap<T, (item: T) => boolean>,
  item: T
): boolean {
  const hit = cache.get(item);
  if (hit !== undefined && hit(item)) return true;
  for (const verify of verifiers) {
    if (verify !== hit && verify(item)) {
      cache.set(item, verify);
      return true;
    }
  }
  return false;
}

export function registerStockSignalChunkVerifier(verifier: ChunkVerifier): void {
  signalChunkVerifiers.add(verifier);
}
export function isRegisteredStockSignalChunk(chunk: ShaderChunk): boolean {
  return matchCachedVerifier(signalChunkVerifiers, signalChunkMatchCache, chunk);
}

export function registerStockSelectiveBloomFeatureVerifier(verifier: FeatureVerifier): void {
  selectiveBloomFeatureVerifiers.add(verifier);
}
export function isRegisteredStockSelectiveBloomFeature(feature: ShaderFeature): boolean {
  return matchCachedVerifier(selectiveBloomFeatureVerifiers, selectiveBloomMatchCache, feature);
}

export function registerStockCoreReplaySafeFeatureVerifier(verifier: FeatureVerifier): void {
  coreReplaySafeFeatureVerifiers.add(verifier);
}
export function isRegisteredCoreReplaySafeFeature(feature: ShaderFeature): boolean {
  return matchCachedVerifier(coreReplaySafeFeatureVerifiers, coreReplaySafeMatchCache, feature);
}

export function registerStockStaticForwardFeatureVerifier(verifier: FeatureVerifier): void {
  staticForwardFeatureVerifiers.add(verifier);
}
export function isRegisteredStockStaticForwardFeature(feature: ShaderFeature): boolean {
  return matchCachedVerifier(staticForwardFeatureVerifiers, staticForwardMatchCache, feature);
}

export function registerStockPrd04FeatureVerifier(verifier: FeatureVerifier): void {
  prd04FeatureVerifiers.add(verifier);
}
export function isRegisteredStockPrd04Feature(feature: ShaderFeature): boolean {
  return matchCachedVerifier(prd04FeatureVerifiers, prd04FeatureMatchCache, feature);
}

export function registerStockPrd04ReplaySafeFeatureVerifier(verifier: FeatureVerifier): void {
  prd04ReplaySafeFeatureVerifiers.add(verifier);
}
export function isRegisteredStockPrd04ReplaySafeFeature(feature: ShaderFeature): boolean {
  return matchCachedVerifier(prd04ReplaySafeFeatureVerifiers, prd04ReplaySafeMatchCache, feature);
}

export function registerStockPrd04LobeVerifier(verifier: LobeVerifier): void {
  prd04LobeVerifiers.add(verifier);
}
export function isRegisteredStockPrd04Lobe(lobe: MaterialLobe): boolean {
  for (const verify of prd04LobeVerifiers) if (verify(lobe)) return true;
  return false;
}

export function registerStockPrd04ReplaySafeLobeVerifier(verifier: LobeVerifier): void {
  prd04ReplaySafeLobeVerifiers.add(verifier);
}
export function isRegisteredStockPrd04ReplaySafeLobe(lobe: MaterialLobe): boolean {
  for (const verify of prd04ReplaySafeLobeVerifiers) if (verify(lobe)) return true;
  return false;
}

export function registerStockPrd07BloomFeatureVerifier(verifier: FeatureVerifier): void {
  prd07BloomFeatureVerifiers.add(verifier);
}
export function isRegisteredStockPrd07BloomFeature(feature: ShaderFeature): boolean {
  for (const verify of prd07BloomFeatureVerifiers) if (verify(feature)) return true;
  return false;
}

export function registerStockPrd07ReplayIdentityHooks(
  isOriginal: (feature: ShaderFeature) => boolean,
  originalFlag: (feature: ShaderFeature) => string | undefined
): void {
  prd07IsOriginalFeature = isOriginal;
  prd07OriginalFeatureFlag = originalFlag;
}
export function isRegisteredOriginalPrd07FeatureIdentity(feature: ShaderFeature): boolean {
  return prd07IsOriginalFeature ? prd07IsOriginalFeature(feature) : false;
}
export function registeredOriginalPrd07FeatureFlag(feature: ShaderFeature): string | undefined {
  return prd07OriginalFeatureFlag ? prd07OriginalFeatureFlag(feature) : undefined;
}

export function registerStockPrd10WindDeformHooks(
  isStock: (feature: ShaderFeature | DepthVariantFeature) => boolean,
  wgslOffset: WindOffsetWgslFn
): void {
  prd10WindDeformVerifiers.add(isStock);
  prd10WindOffsetWgslProvider = wgslOffset;
}
export function isRegisteredStockPrd10WindDeform(feature: ShaderFeature | DepthVariantFeature): boolean {
  for (const verify of prd10WindDeformVerifiers) if (verify(feature)) return true;
  return false;
}
export function registeredPrd10WindOffsetWgsl(
  fn: string,
  dirStrength: string,
  gustParams: string,
  texture: string,
  sampler: string
): string {
  return prd10WindOffsetWgslProvider ? prd10WindOffsetWgslProvider(fn, dirStrength, gustParams, texture, sampler) : "";
}

export function registerStockOffscreenContributorVerifier(verifier: ContributorVerifier): void {
  offscreenContributorVerifiers.add(verifier);
}
export function isRegisteredStockOffscreenContributor(contributor: FrameContributor): boolean {
  for (const verify of offscreenContributorVerifiers) if (verify(contributor)) return true;
  return false;
}

export function registerStockEmptyOutputContributorVerifier(verifier: DeviceContributorVerifier): void {
  emptyOutputContributorVerifiers.add(verifier);
}
export function isRegisteredStockEmptyOutputContributor(contributor: FrameContributor, device: RenderDevice): boolean {
  for (const verify of emptyOutputContributorVerifiers) if (verify(contributor, device)) return true;
  return false;
}

export function registerStockPrd02DepthFeatureVerifier(verifier: ObjectVerifier): void {
  prd02DepthFeatureVerifiers.add(verifier);
}
export function isRegisteredStockPrd02DepthFeature(feature: object): boolean {
  for (const verify of prd02DepthFeatureVerifiers) if (verify(feature)) return true;
  return false;
}

export function registerPrd07DisposeGpuSimsHook(fn: (device: RenderDevice, owner: object) => void): void {
  prd07DisposeGpuSimsForOwner = fn;
}
export function disposeRegisteredPrd07GpuSimsForOwner(device: RenderDevice, owner: object): void {
  prd07DisposeGpuSimsForOwner?.(device, owner);
}

export function registerPrd07ForwardFogActiveReader(fn: (frame?: FrameContributorContext) => boolean): void {
  prd07ForwardFogActiveReader = fn;
}
export function isRegisteredPrd07ForwardFogActive(frame?: FrameContributorContext): boolean {
  return prd07ForwardFogActiveReader ? prd07ForwardFogActiveReader(frame) : false;
}

export function registerPrd07WetnessReader(fn: (frame?: FrameContributorContext) => WetnessUniformStateLike): void {
  prd07ReadWetnessState = fn;
}
export function readRegisteredPrd07WetnessState(frame?: FrameContributorContext): WetnessUniformStateLike {
  return prd07ReadWetnessState ? prd07ReadWetnessState(frame) : ZERO_WETNESS;
}

export function registerPrd07NativeWetnessCpuApplier(
  fn: (
    albedo: readonly [number, number, number],
    roughness: number,
    state: WetnessUniformStateLike
  ) => { readonly albedo: readonly [number, number, number]; readonly roughness: number }
): void {
  prd07ApplyNativeWetnessCpu = fn;
}
export function applyRegisteredNativeWetnessMaterialCpu(
  albedo: readonly [number, number, number],
  roughness: number,
  state: WetnessUniformStateLike
): { readonly albedo: readonly [number, number, number]; readonly roughness: number } {
  return prd07ApplyNativeWetnessCpu ? prd07ApplyNativeWetnessCpu(albedo, roughness, state) : { albedo, roughness };
}

export function registerProbeSkyPassFactory(factory: (device: RenderDevice) => ProbeSkyPassLike): void {
  probeSkyPassFactory = factory;
}
export function createRegisteredProbeSkyPass(device: RenderDevice): ProbeSkyPassLike | null {
  return probeSkyPassFactory ? probeSkyPassFactory(device) : null;
}

export function registerPrd06DeformPaletteHooks(
  paletteCache: SkinningPaletteTextureCache,
  flagsOn: (name: QrFlagName) => boolean
): void {
  prd06PaletteCache = paletteCache;
  prd06FlagsOnHook = flagsOn;
}
export function registeredPrd06SkinningPaletteCache(): SkinningPaletteTextureCache | undefined {
  return prd06PaletteCache;
}
export function registeredPrd06FlagsOn(name: QrFlagName): boolean {
  return prd06FlagsOnHook ? prd06FlagsOnHook(name) : false;
}

export function registerPrd06MorphUniformBinder(
  binder: (item: RenderItem, shader: RenderShaderProgram, uniforms: Map<string, UniformValue>) => boolean
): void {
  prd06BindMorphTextureUniforms = binder;
}
export function bindRegisteredPrd06MorphTextureUniforms(
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): boolean {
  return prd06BindMorphTextureUniforms ? prd06BindMorphTextureUniforms(item, shader, uniforms) : false;
}

export function registerNativePointQuadArenaFactory(
  factory: (
    device: NativePointQuadDevice,
    limits: { readonly maxCpuBytes: number; readonly maxGpuBytes: number; readonly maxStreamBytes: number }
  ) => NativePointQuadArena
): void {
  nativePointQuadArenaFactory = factory;
}
export function createRegisteredNativePointQuadArena(
  device: NativePointQuadDevice,
  limits: { readonly maxCpuBytes: number; readonly maxGpuBytes: number; readonly maxStreamBytes: number }
): NativePointQuadArena {
  if (!nativePointQuadArenaFactory) {
    throw new Error("NATIVE_POINT_QUAD_ARENA_UNAVAILABLE: WebGPU native point quad arena was not registered");
  }
  return nativePointQuadArenaFactory(device, limits);
}

export function registerStockVelocityFeature(feature: ShaderFeature): void {
  stockVelocityFeature = feature;
}
export function isRegisteredVelocityFeature(feature: ShaderFeature): boolean {
  return stockVelocityFeature !== undefined && feature === stockVelocityFeature;
}
