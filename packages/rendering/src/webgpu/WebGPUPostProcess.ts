import type { LdrPostprocessPassDescriptor } from "../RenderDevice";

export { runWebGPURenderToTextureProof } from "../WebGPURenderToTextureProof";
export type { WebGPURenderToTextureProof, WebGPURenderToTextureProofOptions } from "../WebGPURenderToTextureProof";
export {
  defaultWebGPUBloomWeights,
  normalizeWebGPUColorGradeOptions,
  normalizeWebGPUBloomOptions,
  normalizeWebGPUBloomQuality,
  webgpuBloomCompositeFragment,
  webgpuBlurFragment,
  webgpuBrightExtractFragment,
  webgpuColorGradeFragment,
  webgpuFxaaFragment,
  webgpuSoftKneeWeight,
  WEBGPU_BLOOM_MAX_MIPS,
  WEBGPU_BLOOM_QUALITY_TABLE,
  WEBGPU_POST_VERTEX_WGSL
} from "./WebGPUPostShaders";
export type {
  NormalizedWebGPUColorGrade,
  NormalizedWebGPUBloom,
  WebGPUBloomDiagnostics,
  WebGPUBloomOptions,
  WebGPUBloomQuality,
  WebGPUColorGradeOptions,
  WebGPUCompositeParams,
  WebGPUFxaaOptions
} from "./WebGPUPostShaders";

/**
 * 6.1.3 WebGPU post-stage coalescing & cached uniform/bind-group reuse.
 *
 * Cuts Dawn command-encoder churn and per-frame allocations across post chains:
 *  - `WebGPUPostUniformCache`: reuses preallocated `Float32Array` staging views, GPU uniform buffers,
 *    and bind groups keyed by resource identity with deterministic cleanup on resize/disposal.
 *  - `WebGPUPostDescriptorPool`: reuses steady-frame pass-descriptor arrays and `depthRange` records
 *    with copy-on-change semantics so unchanged frames allocate zero wrappers.
 *  - `planWebGPUPostCoalescing` + `webgpuFusedCompositeFragment`: plans and emits a single fused
 *    bloom-combine + tone-mapping + color-grade + vignette WGSL pass whenever stages are contiguous.
 */

export interface WebGPUPostUniformCacheStats {
  readonly stagingBuffers: number;
  readonly uniformBuffers: number;
  readonly bindGroups: number;
  readonly bindGroupHits: number;
  readonly bindGroupMisses: number;
}

interface CachedBindGroupEntry<TGroup> {
  readonly deps: readonly unknown[];
  readonly group: TGroup;
}

function sameDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

/** Per-device reusable staging, uniform-buffer, and bind-group cache for WebGPU post passes. */
export class WebGPUPostUniformCache<TBuffer = unknown, TGroup = unknown> {
  private readonly staging = new Map<string, Float32Array>();
  private readonly uniformBuffers = new Map<string, TBuffer>();
  private readonly bindGroups = new Map<string, CachedBindGroupEntry<TGroup>>();
  private bindGroupHits = 0;
  private bindGroupMisses = 0;

  /** Acquire a preallocated `Float32Array` staging view for a post stage (zero per-frame alloc). */
  acquireStaging(key: string, floatCount: number): Float32Array {
    const safeCount = Math.max(4, Math.ceil(floatCount / 4) * 4);
    const cacheKey = `${key}:${safeCount}`;
    let view = this.staging.get(cacheKey);
    if (!view) {
      view = new Float32Array(safeCount);
      this.staging.set(cacheKey, view);
    }
    return view;
  }

  /** Acquire or lazily create a cached GPU uniform buffer aligned to 16-byte WebGPU uniform granularity. */
  acquireUniformBuffer(key: string, byteLength: number, create: (alignedBytes: number) => TBuffer): TBuffer {
    const aligned = Math.max(16, Math.ceil(byteLength / 16) * 16);
    const cacheKey = `${key}:${aligned}`;
    let buffer = this.uniformBuffers.get(cacheKey);
    if (buffer === undefined) {
      buffer = create(aligned);
      this.uniformBuffers.set(cacheKey, buffer);
    }
    return buffer;
  }

  /** Reuse a bind group while every bound buffer/texture-view identity stays unchanged. */
  acquireBindGroup(key: string, deps: readonly unknown[], create: () => TGroup): TGroup {
    const cached = this.bindGroups.get(key);
    if (cached && sameDeps(cached.deps, deps)) {
      this.bindGroupHits += 1;
      return cached.group;
    }
    this.bindGroupMisses += 1;
    const group = create();
    this.bindGroups.set(key, { deps: deps.slice(), group });
    return group;
  }

  /** Drop cached bind groups after a target resize or scale step-down without leaking GPU buffers. */
  invalidateBindGroups(): void {
    this.bindGroups.clear();
  }

  stats(): WebGPUPostUniformCacheStats {
    return {
      stagingBuffers: this.staging.size,
      uniformBuffers: this.uniformBuffers.size,
      bindGroups: this.bindGroups.size,
      bindGroupHits: this.bindGroupHits,
      bindGroupMisses: this.bindGroupMisses
    };
  }

  /** Destroy every cached GPU uniform buffer and clear all references. */
  dispose(destroyBuffer?: (buffer: TBuffer) => void): void {
    if (destroyBuffer) {
      for (const buffer of this.uniformBuffers.values()) {
        destroyBuffer(buffer);
      }
    }
    this.uniformBuffers.clear();
    this.bindGroups.clear();
    this.staging.clear();
  }
}

/**
 * Copy-on-change descriptor & depth-range cache owned by `RendererPostprocessPipeline`:
 * steady frames with unchanged pass plans reuse the previous descriptor array and depthRange
 * object with zero per-frame allocations, while mutations allocate a fresh snapshot safely.
 */
export class WebGPUPostDescriptorPool {
  private lastDescriptors: readonly LdrPostprocessPassDescriptor[] | null = null;
  private lastDepthRange: { readonly near: number; readonly far: number } | undefined;

  packDescriptors(passes: readonly { readonly name: string; readonly options: unknown }[]): readonly LdrPostprocessPassDescriptor[] {
    const prev = this.lastDescriptors;
    if (prev && prev.length === passes.length) {
      let same = true;
      for (let i = 0; i < passes.length; i += 1) {
        const current = passes[i]!;
        const cached = prev[i]!;
        if (cached.name !== current.name || cached.options !== current.options) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    const next = new Array<LdrPostprocessPassDescriptor>(passes.length);
    for (let i = 0; i < passes.length; i += 1) {
      const pass = passes[i]!;
      next[i] = {
        name: pass.name as LdrPostprocessPassDescriptor["name"],
        options: pass.options as Readonly<Record<string, unknown>>
      };
    }
    this.lastDescriptors = next;
    return next;
  }

  packDepthRange(range: { readonly near: number; readonly far: number } | undefined): { readonly near: number; readonly far: number } | undefined {
    if (!range) return undefined;
    const prev = this.lastDepthRange;
    if (prev && prev.near === range.near && prev.far === range.far) return prev;
    const next = { near: range.near, far: range.far };
    this.lastDepthRange = next;
    return next;
  }
}

export interface WebGPUPostCoalescingInput {
  readonly passes: readonly { readonly name: string; readonly options?: Readonly<Record<string, unknown>> }[];
  readonly hasVignette?: boolean;
  readonly hasTaa?: boolean;
  readonly hasLut?: boolean;
  readonly hasCustomPasses?: boolean;
  readonly displayP3?: boolean;
}

export interface WebGPUPostCoalescingPlan {
  /** True when bloom combine + tone mapping + color grade (+ optional vignette) can run in a single composite pass. */
  readonly canFuseComposite: boolean;
  /** Stages folded into the single fused composite pass. */
  readonly coalescedStages: readonly string[];
  /** Number of separate Dawn render-pass splits eliminated by coalescing. */
  readonly passSplitsSaved: number;
  /** Estimated command-encoder pass count after coalescing. */
  readonly estimatedPassCount: number;
}

/**
 * Analyze a WebGPU post chain and plan compatible resolve/composite coalescing so bloom combine,
 * tone mapping, color grade, and vignette execute in one pass whenever no LUT, custom pass, or
 * Display-P3 protected boundary intervenes.
 */
export function planWebGPUPostCoalescing(input: WebGPUPostCoalescingInput): WebGPUPostCoalescingPlan {
  const names = input.passes.map((pass) => pass.name);
  const totalUnfused = names.length + (input.hasVignette ? 1 : 0) + (input.hasTaa ? 1 : 0);
  if (input.hasLut || input.hasCustomPasses || input.displayP3) {
    return {
      canFuseComposite: false,
      coalescedStages: [],
      passSplitsSaved: 0,
      estimatedPassCount: totalUnfused
    };
  }
  const toneIndex = names.indexOf("tone-mapping");
  if (toneIndex < 0) {
    return {
      canFuseComposite: false,
      coalescedStages: [],
      passSplitsSaved: 0,
      estimatedPassCount: totalUnfused
    };
  }
  const coalesced: string[] = [];
  if (toneIndex > 0 && names[toneIndex - 1] === "bloom") coalesced.push("bloom-composite");
  coalesced.push("tone-mapping");
  if (names[toneIndex + 1] === "color-grade") coalesced.push("color-grade");
  if (input.hasVignette) coalesced.push("vignette");
  const canFuseComposite = coalesced.length >= 2;
  const passSplitsSaved = canFuseComposite ? coalesced.length - 1 : 0;
  return {
    canFuseComposite,
    coalescedStages: canFuseComposite ? coalesced : [],
    passSplitsSaved,
    estimatedPassCount: Math.max(1, totalUnfused - passSplitsSaved)
  };
}

export interface WebGPUFusedCompositeParams {
  /** Include additive bloom texture (`@binding(3)`). */
  readonly includeBloom?: boolean;
  /** Include display vignette attenuation. */
  readonly includeVignette?: boolean;
}

/**
 * 6.1.3 coalesced WebGPU composite fragment shader: folds bloom add + tone-mapping + color-grade + vignette
 * into one fullscreen render pass to minimize Dawn command-encoder submissions and intermediate targets.
 */
export function webgpuFusedCompositeFragment(params: WebGPUFusedCompositeParams = {}): string {
  const includeBloom = params.includeBloom === true;
  const includeVignette = params.includeVignette === true;
  return /* wgsl */ `struct FusedCompositeUniforms {
  bloom_strength: f32,
  exposure: f32,
  operator_id: f32,
  srgb_encode: f32,
  contrast: f32,
  saturation: f32,
  vignette_intensity: f32,
  vignette_smoothness: f32,
  aspect: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var<uniform> u_fused: FusedCompositeUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_scene: texture_2d<f32>;
${includeBloom ? "@group(0) @binding(3) var u_bloom: texture_2d<f32>;" : ""}

fn a3d_tonemap(c: vec3<f32>, op: i32) -> vec3<f32> {
  if (op == 1) { return c / (vec3<f32>(1.0) + c); }
  if (op == 2) {
    let a = 2.51;
    let b = 0.03;
    let d = 2.43;
    let e = 0.59;
    let f = 0.14;
    return clamp((c * (a * c + b)) / (c * (d * c + e) + f), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn a3d_srgb(c: vec3<f32>) -> vec3<f32> {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3<f32>(0.0031308));
}

@fragment
fn fs_fused_composite(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSample(u_scene, u_sampler, uv);
  var hdr = src.rgb;
  ${includeBloom ? "hdr = hdr + textureSample(u_bloom, u_sampler, uv).rgb * u_fused.bloom_strength;" : "_ = u_fused.bloom_strength;"}
  hdr = max(hdr * u_fused.exposure, vec3<f32>(0.0));
  var color = a3d_tonemap(hdr, i32(u_fused.operator_id + 0.5));
  if (u_fused.srgb_encode > 0.5) {
    color = a3d_srgb(color);
  }
  let luma = dot(color, vec3<f32>(0.2126, 0.7152, 0.0722));
  color = mix(vec3<f32>(luma), color, u_fused.saturation);
  color = (color - vec3<f32>(0.5)) * u_fused.contrast + vec3<f32>(0.5);
  ${includeVignette ? `let p = (uv - vec2<f32>(0.5)) * vec2<f32>(2.0 * u_fused.aspect, 2.0);
  let vig = clamp(1.0 - pow(length(p) * u_fused.vignette_intensity, 1.5 + u_fused.vignette_smoothness * 0.25), 0.0, 1.0);
  color = color * vig;` : "_ = u_fused.vignette_intensity; _ = u_fused.vignette_smoothness; _ = u_fused.aspect;"}
  return vec4<f32>(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
}
`;
}
