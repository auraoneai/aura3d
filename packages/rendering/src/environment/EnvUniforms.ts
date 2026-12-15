import { environmentLookupMatrix, type EnvironmentRotation } from "@aura3d/scene";
/**
 * A3DEnvironment uniform packer (PRD-02 §6.10/§8.1): produces the loose
 * uniform set the `a3d_prd02_lighting_ibl` chunk samples — specular cube,
 * mip count, rotation, intensities, folded `u_envSH[7]`, ambient irradiance
 * (×1/π exit radiance) and the hemisphere pair.
 *
 * `u_envSH` carries the probe's radiance sh9 with the Ramamoorthi–Hanrahan
 * cosine-lobe constants folded at upload (`convolveSH9Irradiance`), packed
 * into 7 vec4s (28 slots; last lane unused).
 */

import type { UniformValue } from "../RenderDevice.js";
import { Sampler } from "../Sampler.js";
import type { Texture } from "../Texture.js";
import { TextureBinding } from "../TextureBinding.js";
import type { EnvironmentProbe } from "../contracts/environment.js";
import { convolveSH9Irradiance } from "./SphericalHarmonics.js";
import { ambientToExitRadiance } from "../LightUniforms.js";

/** Specular cube sampler: mip-mapped linear (PRD §8.1 u_envSpecular). */
const ENV_SPECULAR_SAMPLER = new Sampler({
  minFilter: "linear-mipmap-linear",
  magFilter: "linear",
  addressU: "clamp-to-edge",
  addressV: "clamp-to-edge"
});

const ZERO_SH28 = new Float32Array(28);
const ZERO_VEC3: readonly [number, number, number] = [0, 0, 0];
const UP_VEC3: readonly [number, number, number] = [0, 1, 0];
const EMPTY_SPECULAR_BINDING = new TextureBinding({
  name: "u_envSpecular",
  texture: undefined,
  required: false,
  sampler: ENV_SPECULAR_SAMPLER
});
const EMPTY_NEXT_BINDING = new TextureBinding({
  name: "u_envNext",
  texture: undefined,
  required: false,
  sampler: ENV_SPECULAR_SAMPLER
});

const specularBindingCache = new WeakMap<Texture, TextureBinding>();
const nextBindingCache = new WeakMap<Texture, TextureBinding>();
const sh9PackCache = new WeakMap<Float32Array, { readonly snap: Float32Array; readonly packed: Float32Array }>();

function cachedSpecularBinding(texture: Texture | undefined): TextureBinding {
  if (!texture) return EMPTY_SPECULAR_BINDING;
  let binding = specularBindingCache.get(texture);
  if (!binding) {
    binding = new TextureBinding({ name: "u_envSpecular", texture, required: false, sampler: ENV_SPECULAR_SAMPLER });
    specularBindingCache.set(texture, binding);
  }
  return binding;
}

function cachedNextBinding(texture: Texture | undefined): TextureBinding {
  if (!texture) return EMPTY_NEXT_BINDING;
  let binding = nextBindingCache.get(texture);
  if (!binding) {
    binding = new TextureBinding({ name: "u_envNext", texture, required: false, sampler: ENV_SPECULAR_SAMPLER });
    nextBindingCache.set(texture, binding);
  }
  return binding;
}

function packEnvSHCached(sh9: Float32Array): Float32Array {
  const existing = sh9PackCache.get(sh9);
  if (existing) {
    const snap = existing.snap;
    let same = true;
    for (let i = 0; i < 27; i += 1) {
      if (snap[i] !== sh9[i]) { same = false; break; }
    }
    if (same) return existing.packed;
  }
  const snap = new Float32Array(27);
  for (let i = 0; i < 27; i += 1) snap[i] = sh9[i]!;
  const folded = convolveSH9Irradiance(sh9);
  const packed = new Float32Array(28);
  packed.set(folded.subarray(0, 27));
  sh9PackCache.set(sh9, { snap, packed });
  return packed;
}

function sameOrientation(a: EnvironmentRotation | undefined, b: EnvironmentRotation | undefined): boolean {
  if (a === b) return true;
  if (typeof a === "number" || typeof b === "number" || !a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

interface EnvUniformCacheEntry {
  readonly specularTexture: Texture | undefined;
  readonly mipCount: number;
  readonly shPacked: Float32Array;
  readonly shBound: 0 | 1;
  readonly rotation: number;
  readonly orientation: EnvironmentRotation | undefined;
  readonly nextTexture: Texture | undefined;
  readonly nextMips: number;
  readonly nextShPacked: Float32Array | null;
  readonly blendWeight: number;
  readonly diffuseIntensity: number;
  readonly specularIntensity: number;
  readonly hasAmbient: boolean;
  readonly ambientR: number;
  readonly ambientG: number;
  readonly ambientB: number;
  readonly ambientIntensity: number;
  readonly hasHemi: boolean;
  readonly lightShPacked: Float32Array;
  readonly hemiSkyR: number;
  readonly hemiSkyG: number;
  readonly hemiSkyB: number;
  readonly hemiGroundR: number;
  readonly hemiGroundG: number;
  readonly hemiGroundB: number;
  readonly hemiIntensity: number;
  readonly hemiDirX: number;
  readonly hemiDirY: number;
  readonly hemiDirZ: number;
  readonly result: A3DEnvironmentUniforms;
}

const ENV_UNIFORM_CACHE_SIZE = 4;
const envUniformCache: EnvUniformCacheEntry[] = [];

export interface A3DEnvironmentUniformInput {
  /**
   * Bound probe; null → env terms zeroed, ambient/hemisphere still bound.
   * Only the cube/mip/SH fields are read, so a bare cube binding can be
   * packed without fabricating a full `EnvironmentProbe` (E3 stage-2b).
   */
  readonly probe: Pick<EnvironmentProbe, "specularCube" | "mipCount" | "sh9"> | null;
  readonly ambient?: { readonly color: readonly [number, number, number]; readonly intensity: number };
  readonly hemisphere?: {
    readonly probeSH?: Float32Array;
    readonly sky: readonly [number, number, number];
    readonly ground: readonly [number, number, number];
    readonly intensity: number;
    readonly direction?: readonly [number, number, number];
  };
  readonly rotation?: number;
  readonly orientation?: EnvironmentRotation;
  readonly blend?: { readonly next: EnvironmentProbe; readonly weight: number };
  readonly localCube?: boolean;
  readonly diffuseIntensity?: number;
  readonly specularIntensity?: number;
}

export interface A3DEnvironmentUniforms {
  readonly uniforms: ReadonlyMap<string, UniformValue>;
  /** 1 when a real SH array was uploaded (C-28 `shBound` fact). */
  readonly shBound: 0 | 1;
}

/** Pack folded irradiance SH9 (27 floats) into u_envSH[7] (28 slots). */
export function packEnvSH(sh9: Float32Array): Float32Array {
  const folded = convolveSH9Irradiance(sh9);
  const out = new Float32Array(28);
  out.set(folded.subarray(0, 27));
  return out;
}

export function packA3DEnvironmentUniforms(input: A3DEnvironmentUniformInput): A3DEnvironmentUniforms {
  const probe = input.probe;
  const specularTexture = probe?.specularCube ?? undefined;
  const mipCount = probe?.mipCount ?? 1;
  const rotation = input.rotation ?? 0;
  const orientation = input.orientation;
  const blend = input.blend;
  const weight = Math.max(0, Math.min(1, blend?.weight ?? 0));
  const next = input.localCube ? undefined : blend?.next;
  const nextTexture = next?.specularCube ?? probe?.specularCube ?? undefined;
  const nextMips = next?.mipCount ?? 1;
  const blendWeight = next ? weight : 0;
  const diffuseIntensity = input.diffuseIntensity ?? 1;
  const specularIntensity = input.specularIntensity ?? 1;
  const shBound: 0 | 1 = probe !== null && probe.sh9.length === 27 ? 1 : 0;
  const shPacked = shBound === 1 ? packEnvSHCached(probe!.sh9) : ZERO_SH28;
  const nextShPacked = blend && weight > 0 ? packEnvSHCached(blend.next.sh9) : null;
  const ambient = input.ambient;
  const hasAmbient = ambient !== undefined;
  const ambientR = ambient ? ambient.color[0] : 0;
  const ambientG = ambient ? ambient.color[1] : 0;
  const ambientB = ambient ? ambient.color[2] : 0;
  const ambientIntensity = ambient ? ambient.intensity : 0;
  const hemi = input.hemisphere;
  const hasHemi = hemi !== undefined;
  const lightShPacked = hemi?.probeSH ? packEnvSHCached(hemi.probeSH) : ZERO_SH28;
  const hemiIntensity = Math.max(0, hemi?.intensity ?? 0);
  const hemiSkyR = hemi ? hemi.sky[0] : 0;
  const hemiSkyG = hemi ? hemi.sky[1] : 0;
  const hemiSkyB = hemi ? hemi.sky[2] : 0;
  const hemiGroundR = hemi ? hemi.ground[0] : 0;
  const hemiGroundG = hemi ? hemi.ground[1] : 0;
  const hemiGroundB = hemi ? hemi.ground[2] : 0;
  const hemiDir = hemi?.direction ?? UP_VEC3;
  const hemiDirX = hemiDir[0];
  const hemiDirY = hemiDir[1];
  const hemiDirZ = hemiDir[2];

  for (let i = 0; i < envUniformCache.length; i += 1) {
    const entry = envUniformCache[i]!;
    if (
      entry.specularTexture === specularTexture &&
      entry.mipCount === mipCount &&
      entry.shPacked === shPacked &&
      entry.shBound === shBound &&
      entry.rotation === rotation &&
      sameOrientation(entry.orientation, orientation) &&
      entry.nextTexture === nextTexture &&
      entry.nextMips === nextMips &&
      entry.nextShPacked === nextShPacked &&
      entry.blendWeight === blendWeight &&
      entry.diffuseIntensity === diffuseIntensity &&
      entry.specularIntensity === specularIntensity &&
      entry.hasAmbient === hasAmbient &&
      entry.ambientR === ambientR &&
      entry.ambientG === ambientG &&
      entry.ambientB === ambientB &&
      entry.ambientIntensity === ambientIntensity &&
      entry.hasHemi === hasHemi &&
      entry.lightShPacked === lightShPacked &&
      entry.hemiSkyR === hemiSkyR &&
      entry.hemiSkyG === hemiSkyG &&
      entry.hemiSkyB === hemiSkyB &&
      entry.hemiGroundR === hemiGroundR &&
      entry.hemiGroundG === hemiGroundG &&
      entry.hemiGroundB === hemiGroundB &&
      entry.hemiIntensity === hemiIntensity &&
      entry.hemiDirX === hemiDirX &&
      entry.hemiDirY === hemiDirY &&
      entry.hemiDirZ === hemiDirZ
    ) {
      return entry.result;
    }
  }

  const uniforms = new Map<string, UniformValue>();
  uniforms.set("u_envSpecular", cachedSpecularBinding(specularTexture));
  uniforms.set("u_envMipCount", mipCount);
  uniforms.set("u_envRotation", rotation);
  uniforms.set("u_envOrientation", environmentLookupMatrix(orientation ?? rotation));
  uniforms.set("u_envNext", cachedNextBinding(nextTexture));
  uniforms.set("u_envBlend", blendWeight);
  uniforms.set("u_envNextMips", nextMips);
  uniforms.set("u_envDiffuseIntensity", diffuseIntensity);
  uniforms.set("u_envSpecularIntensity", specularIntensity);
  let sh = shPacked;
  if (nextShPacked && weight > 0) {
    const blended = new Float32Array(28);
    const inv = 1 - weight;
    for (let i = 0; i < 27; i += 1) blended[i] = shPacked[i]! * inv + nextShPacked[i]! * weight;
    sh = blended;
  }
  uniforms.set("u_envSH", sh);
  uniforms.set("u_ambientIrradiance", ambient ? ambientToExitRadiance(ambient.color, ambient.intensity) : ZERO_VEC3);
  uniforms.set("u_lightSH", lightShPacked);
  // §8.1: u_hemiSky/u_hemiGround are "pre-multiplied by intensity" (no /π).
  uniforms.set("u_hemiSky", hemi ? [hemiSkyR * hemiIntensity, hemiSkyG * hemiIntensity, hemiSkyB * hemiIntensity] : ZERO_VEC3);
  uniforms.set("u_hemiGround", hemi ? [hemiGroundR * hemiIntensity, hemiGroundG * hemiIntensity, hemiGroundB * hemiIntensity] : ZERO_VEC3);
  uniforms.set("u_hemiDirection", hemi?.direction ? [hemiDirX, hemiDirY, hemiDirZ] : UP_VEC3);
  const result: A3DEnvironmentUniforms = { uniforms, shBound };
  const snapshotOrientation: EnvironmentRotation | undefined =
    Array.isArray(orientation) ? [orientation[0], orientation[1], orientation[2]] : orientation;
  if (envUniformCache.length >= ENV_UNIFORM_CACHE_SIZE) envUniformCache.shift();
  envUniformCache.push({
    specularTexture,
    mipCount,
    shPacked,
    shBound,
    rotation,
    orientation: snapshotOrientation,
    nextTexture,
    nextMips,
    nextShPacked,
    blendWeight,
    diffuseIntensity,
    specularIntensity,
    hasAmbient,
    ambientR,
    ambientG,
    ambientB,
    ambientIntensity,
    hasHemi,
    lightShPacked,
    hemiSkyR,
    hemiSkyG,
    hemiSkyB,
    hemiGroundR,
    hemiGroundG,
    hemiGroundB,
    hemiIntensity,
    hemiDirX,
    hemiDirY,
    hemiDirZ,
    result
  });
  return result;
}
