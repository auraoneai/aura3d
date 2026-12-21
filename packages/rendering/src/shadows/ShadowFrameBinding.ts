/**
 * PRD-02 Phase 4 — binds a frame's `Prd02ShadowFrameUniforms` onto forward
 * materials as `u_prd02*` parameters, matching the C-11 chunk
 * (`a3d_prd02_shadow_lookup`). Runs inside the `prd02.shadows` contributor
 * pass so opaque draws that follow see this frame's shadow state — the same
 * per-frame material-mutation convention `ForwardPass.applyLightUniforms`
 * uses for `u_lightCount`/`u_lightData`.
 *
 * Flag: A3D_QR_LIGHTING (the contributor only exists under it).
 */

import type { Material } from "../Material";
import { MaterialInstance } from "../MaterialInstance";
import type { RenderMaterial } from "../ForwardPass";
import { Sampler } from "../Sampler";
import { TextureBinding } from "../TextureBinding";
import type { Prd02ShadowFrameUniforms, ShadowSystemConfigInput } from "./ShadowSystem";

const COMPARE_SAMPLER = new Sampler({
  minFilter: "linear",
  magFilter: "linear",
  addressU: "clamp-to-edge",
  addressV: "clamp-to-edge",
  compare: "less-equal"
});

const RAW_SAMPLER = new Sampler({
  minFilter: "nearest",
  magFilter: "nearest",
  addressU: "clamp-to-edge",
  addressV: "clamp-to-edge"
});

function freezeShadowBinding(binding: TextureBinding): TextureBinding {
  Object.freeze(binding.offset);
  Object.freeze(binding.scale);
  return Object.freeze(binding);
}

const compareNullBindings = new Map<string, TextureBinding>();
const compareTextureBindings = new WeakMap<object, Map<string, TextureBinding>>();
const rawTextureBindings = new WeakMap<object, TextureBinding>();
let rawNullBinding: TextureBinding | undefined;

function compareBinding(name: string, texture: Prd02ShadowFrameUniforms["cascadeTexture"]): TextureBinding {
  if (!texture) {
    let binding = compareNullBindings.get(name);
    if (!binding) {
      binding = freezeShadowBinding(new TextureBinding({ name, texture: null, sampler: COMPARE_SAMPLER, required: false }));
      compareNullBindings.set(name, binding);
    }
    return binding;
  }
  let byName = compareTextureBindings.get(texture);
  if (!byName) {
    byName = new Map();
    compareTextureBindings.set(texture, byName);
  }
  let binding = byName.get(name);
  if (!binding) {
    binding = freezeShadowBinding(new TextureBinding({ name, texture, sampler: COMPARE_SAMPLER, required: false }));
    byName.set(name, binding);
  }
  return binding;
}

function rawShadowBinding(texture: Prd02ShadowFrameUniforms["atlasTexture"]): TextureBinding {
  if (!texture) {
    rawNullBinding ??= freezeShadowBinding(
      new TextureBinding({ name: "u_prd02ShadowRaw", texture: null, sampler: RAW_SAMPLER, required: false })
    );
    return rawNullBinding;
  }
  let binding = rawTextureBindings.get(texture);
  if (!binding) {
    binding = freezeShadowBinding(new TextureBinding({ name: "u_prd02ShadowRaw", texture, sampler: RAW_SAMPLER, required: false }));
    rawTextureBindings.set(texture, binding);
  }
  return binding;
}

interface LookupReceiver {
  readonly intensity?: number;
  readonly bias?: number;
  readonly normalBias?: number;
  readonly normalBiasUnits?: "world" | "texel";
  readonly outerAngleRadians?: number;
  readonly point?: boolean;
}

interface CachedMaterialShadowBinding {
  readonly depthBias: number;
  readonly worldNormal: boolean;
  readonly normalBias: number;
  readonly strength: number;
  readonly softness: number | undefined;
  readonly mapSize: number;
  readonly cascade0: Prd02ShadowFrameUniforms["cascadeTexture"];
  readonly cascade1: Prd02ShadowFrameUniforms["cascadeTexture"];
  readonly cascade2: Prd02ShadowFrameUniforms["cascadeTexture"];
  readonly cascade3: Prd02ShadowFrameUniforms["cascadeTexture"];
  readonly atlasTexture: Prd02ShadowFrameUniforms["atlasTexture"];
  readonly localReceiversKey: string;
}

function localReceiversCacheKey(
  uniforms: Prd02ShadowFrameUniforms,
  receivers: readonly LookupReceiver[] | undefined
): string {
  const index = uniforms.perLightShadowIndex;
  if (!index?.length) return "";
  const parts: (number | string | boolean | undefined)[] = [];
  for (let i = 0; i < index.length; i += 2) {
    const lightIdx = index[i]!;
    const slot = index[i + 1]!;
    const r = receivers?.[lightIdx];
    parts.push(slot, r?.intensity, r?.bias, r?.normalBias, r?.normalBiasUnits, r?.outerAngleRadians, r?.point);
  }
  return parts.join(",");
}

const boundMaterialsByFrame = new WeakMap<Prd02ShadowFrameUniforms, WeakMap<Material, CachedMaterialShadowBinding>>();

/**
 * `shadow.softness` as the lookup chunk's kernel scale: unset keeps 1 (the original kernels), 0 binds a footprint too
 * small to straddle a texel (a hard edge; the chunk reads 0 itself as "unbound" = 1).
 */
function lookupKernelScale(softness: number | undefined): number {
  if (softness === undefined || !Number.isFinite(softness)) return 1;
  return softness > 0 ? Math.min(softness, 8) : 1e-3;
}

/** The base `Material` an item's RenderMaterial resolves to. */
export function shadowBindingMaterial(material: RenderMaterial): Material {
  return material instanceof MaterialInstance ? material.baseMaterial : material;
}

/**
 * Binds every `u_prd02*` shadow uniform the chunk declares onto `material`.
 * Deduplicates per unique `Material` within a frame (via optional caller `seen`
 * `Set<Material>` and per-`uniforms` `WeakMap`) so shared materials only write
 * the 16 parameters once per frame instead of `N * M` times.
 */
export function bindShadowFrameUniforms(
  material: Material,
  uniforms: Prd02ShadowFrameUniforms,
  config: Pick<ShadowSystemConfigInput, "normalBias" | "strength" | "softness"> & Partial<Pick<ShadowSystemConfigInput, "bias" | "normalBiasUnits" | "autoBias">>,
  seen?: Set<Material>,
  receivers?: readonly LookupReceiver[]
): void {
  const depthBias = config.autoBias ? 0.001 : config.bias ?? 0;
  const worldNormal = config.normalBiasUnits === "world";
  if (seen) {
    if (seen.has(material)) return;
    seen.add(material);
  } else {
    let perFrame = boundMaterialsByFrame.get(uniforms);
    if (!perFrame) {
      perFrame = new WeakMap();
      boundMaterialsByFrame.set(uniforms, perFrame);
    }
    const c0 = uniforms.cascadeTextures[0] ?? null;
    const c1 = uniforms.cascadeTextures[1] ?? null;
    const c2 = uniforms.cascadeTextures[2] ?? null;
    const c3 = uniforms.cascadeTextures[3] ?? null;
    const localReceiversKey = localReceiversCacheKey(uniforms, receivers);
    const prev = perFrame.get(material);
    if (
      prev && prev.depthBias === depthBias && prev.worldNormal === worldNormal &&
      prev.normalBias === config.normalBias &&
      prev.strength === config.strength &&
      prev.softness === config.softness &&
      prev.mapSize === uniforms.mapSize &&
      prev.cascade0 === c0 &&
      prev.cascade1 === c1 &&
      prev.cascade2 === c2 &&
      prev.cascade3 === c3 &&
      prev.atlasTexture === uniforms.atlasTexture &&
      prev.localReceiversKey === localReceiversKey
    ) {
      return;
    }
    perFrame.set(material, {
      depthBias, worldNormal, normalBias: config.normalBias,
      strength: config.strength,
      softness: config.softness,
      mapSize: uniforms.mapSize,
      cascade0: c0,
      cascade1: c1,
      cascade2: c2,
      cascade3: c3,
      atlasTexture: uniforms.atlasTexture,
      localReceiversKey
    });
  }
  for (let i = 0; i < 4; i += 1) {
    const name = `u_prd02CascadeCompare${i}`;
    material.setParameter(name, compareBinding(name, uniforms.cascadeTextures[i] ?? null));
  }
  material.setParameter("u_prd02LocalCompare", compareBinding("u_prd02LocalCompare", uniforms.atlasTexture));
  material.setParameter("u_prd02ShadowRaw", rawShadowBinding(uniforms.atlasTexture));
  material.setParameter("u_prd02CascadeMatrix", uniforms.cascadeMatrices);
  material.setParameter("u_prd02CascadeSplits", uniforms.cascadeSplits);
  material.setParameter("u_prd02CascadeTexelWorld", uniforms.cascadeTexelWorld);
  // Packed `shadows.vsm` clipmap (5..8 levels; programs built with A3D_CASCADE_COUNT 5..8 read these).
  if (uniforms.packedCascades) {
    material.setParameter("u_prd02CascadeMatrix2", uniforms.packedCascades.matrices);
    material.setParameter("u_prd02CascadeSplits2", uniforms.packedCascades.splits);
    material.setParameter("u_prd02CascadeTexelWorld2", uniforms.packedCascades.texelWorld);
  }
  material.setParameter("u_prd02ShadowMapSize", uniforms.mapSize);
  material.setParameter("u_prd02NormalBias", config.normalBias);
  material.setParameter("u_prd02ShadowDepthBias", depthBias);
  material.setParameter("u_prd02WorldNormal", worldNormal ? 1 : 0);
  const local = new Float32Array(24);
  for (let i = 0; i < (uniforms.perLightShadowIndex?.length ?? 0); i += 2) {
    const slot = uniforms.perLightShadowIndex[i + 1]!;
    const receiver = receivers?.[uniforms.perLightShadowIndex[i]!];
    const height = (uniforms.localShadowData[slot * 4 + 3] ?? 0) * (uniforms.atlasTexture?.height ?? 1);
    const texelScale = 2 * (receiver?.point ? 1 : Math.tan(receiver?.outerAngleRadians ?? Math.PI / 4)) / Math.max(1, height);
    local.set([receiver?.intensity ?? 1, receiver?.bias ?? 0.001, receiver?.normalBias ?? 1,
      receiver?.normalBiasUnits === "world" ? 0 : texelScale], slot * 4);
  }
  material.setParameter("u_prd02LocalReceiver", local);
  material.setParameter("u_prd02ShadowStrength", config.strength);
  material.setParameter("u_prd02ShadowSoftness", lookupKernelScale(config.softness));
  material.setParameter("u_prd02ShadowAtlasRect", uniforms.localShadowData);
  material.setParameter("u_prd02LocalShadowMatrix", uniforms.localShadowMatrices);
  material.setParameter("u_prd02LocalShadowIndex", uniforms.localShadowIndexData);
}
