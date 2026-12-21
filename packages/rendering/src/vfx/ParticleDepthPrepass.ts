/**
 * `effects.gpuParticles` depth collision on a frame that publishes no `aura.scene.depth.copy`: the frame renders into
 * a target without a sampleable depth attachment (an explicit `renderTarget` with no depth, the default framebuffer
 * on the core-output-off route, the direct-transmission capture target). The particle simulation still needs this
 * frame's opaque depth, so this module draws it: a depth-only prepass of the frame's opaque and alpha-masked items
 * into an internal single-sample depth texture, through the same PRD-02 caster programs the shadow, outline and DoF
 * lens-depth passes use (`DepthPass` + `resolvePrd02ShadowCasterVariant`), so skinned, instanced, morphed,
 * alpha-tested and custom-vertex items keep their real silhouette. It uses the frame camera's view-projection and depth
 * convention (standard, reversed or logarithmic) and clears with the convention's clear value, so the particle kernels
 * read it exactly like the scene depth copy.
 *
 * The texture is cached per device and reallocated when the frame size, the depth precision or the device generation
 * changes; it is released on device loss and when no depth-colliding particle batch is alive. Frames with a scene
 * depth copy, and frames without a depth-colliding batch, never draw it.
 */
import type { RenderDevice, RenderTarget } from "../RenderDevice";
import type { RenderItem } from "../ForwardPass";
import { forwardItemBucket } from "../ForwardPass";
import type { FrameContributorContext } from "../contracts/frameGraph";
import { DepthPass } from "../DepthPass";
import { MaterialInstance } from "../MaterialInstance";
import { createLeanCoreShaderLibrary, type ShaderLibrary } from "../ShaderLibraryCore";
import { prd02DepthFeatures, registerPrd02DepthShader, resolvePrd02ShadowCasterVariant } from "../shadows/Prd02DepthShaderLibrary";
import { QUALITY_TIERS } from "../contracts/quality";
import { rendererQrFlags } from "../renderer/FrameGraph";
import { ensureSceneDepthCopyTarget } from "../renderer/SceneDepthCopyPass";
import { preferredFrameDepthStorage } from "../renderer/FrameDepthConvention";

/** Blackboard key of this frame's particle depth prepass target (set only when the prepass ran). */
export const PARTICLE_DEPTH_PREPASS_KEY = "prd07.particles.depth";
/** Blackboard key holding the error message when this frame's prepass failed (the frame does not retry it). */
export const PARTICLE_DEPTH_PREPASS_FAILED_KEY = "prd07.particles.depth.failed";

/** The frame items whose depth the opaque pass writes: opaque and alpha-masked buckets with depth writes on. */
export function particleDepthPrepassItems(items: readonly RenderItem[]): RenderItem[] {
  const out: RenderItem[] = [];
  for (const item of items) {
    const bucket = forwardItemBucket(item);
    if (bucket !== "opaque" && bucket !== "mask") continue;
    const material = item.material;
    const base = material instanceof MaterialInstance ? material.baseMaterial : material;
    if (base?.renderState?.depthWrite === false) continue;
    // A coarse shadow proxy must never replace the drawn surface.
    out.push(item.shadowGeometry ? { ...item, shadowGeometry: undefined } : item);
  }
  return out;
}

const libraries = new WeakMap<object, ShaderLibrary>();
function libraryFor(device: object): ShaderLibrary {
  let library = libraries.get(device);
  if (!library) {
    library = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(library);
    libraries.set(device, library);
  }
  return library;
}

/** One cached internal depth target per device. */
export class ParticleDepthPrepass {
  private target: RenderTarget | null = null;
  private unsubscribeLoss: (() => void) | null = null;
  private builds = 0;

  constructor(private readonly device: RenderDevice) {}

  /** The cached target (null before the first build and after `dispose()`); tests and diagnostics. */
  get current(): RenderTarget | null {
    return this.target && !this.target.disposed ? this.target : null;
  }

  /** Prepasses drawn on this device (tests and diagnostics). */
  get buildCount(): number {
    return this.builds;
  }

  /**
   * Draw this frame's opaque depth into the internal target (`ctx.width` x `ctx.height`) and publish it on the frame
   * blackboard under {@link PARTICLE_DEPTH_PREPASS_KEY}. Runs at most once per frame (a published key is reused). The
   * caller's render target binding is restored. Returns the target, or null without a camera.
   */
  build(ctx: FrameContributorContext): RenderTarget | null {
    const published = ctx.blackboard.get(PARTICLE_DEPTH_PREPASS_KEY) as RenderTarget | undefined;
    if (published && !published.disposed) return published;
    const camera = ctx.camera;
    if (!camera?.viewProjectionMatrix) return null;
    const device = this.device;
    const width = Math.max(1, Math.floor(ctx.width)), height = Math.max(1, Math.floor(ctx.height));
    const target = this.target = ensureSceneDepthCopyTarget(device, this.target, width, height, preferredFrameDepthStorage(device));
    this.watchLoss();
    const previous = device.getRenderTarget?.() ?? null;
    try {
      device.setRenderTarget(target);
      // `clear` uses the device's active depth convention clear value (1 standard, 0 reversed).
      device.clear([0, 0, 0, 0]);
      const casters = particleDepthPrepassItems(ctx.items);
      if (casters.length > 0) {
        const flags = rendererQrFlags(device);
        const features = prd02DepthFeatures();
        new DepthPass({
          casters,
          viewProjectionMatrix: camera.viewProjectionMatrix,
          cameraPosition: camera.position,
          timeSeconds: ctx.timeSeconds,
          depthConvention: camera.depth,
          depthViewMatrix: camera.viewMatrix,
          depthRange: { near: camera.near, far: camera.far },
          shaderLibrary: libraryFor(device),
          variantResolver: (item: RenderItem) => resolvePrd02ShadowCasterVariant(item, flags, QUALITY_TIERS.high, features),
          depthVariantFeatures: features
        }).execute({ device, width, height });
      }
    } finally {
      device.setRenderTarget(previous);
    }
    this.builds += 1;
    ctx.blackboard.set(PARTICLE_DEPTH_PREPASS_KEY, target);
    return target;
  }

  dispose(): void {
    this.unsubscribeLoss?.();
    this.unsubscribeLoss = null;
    const target = this.target;
    this.target = null;
    try { target?.dispose(); } catch { /* retired with a lost device */ }
  }

  private watchLoss(): void {
    if (this.unsubscribeLoss || !this.device.onDeviceLost) return;
    this.unsubscribeLoss = this.device.onDeviceLost(() => {
      this.unsubscribeLoss = null;
      const target = this.target;
      this.target = null;
      try { target?.dispose(); } catch { /* already retired */ }
    }) ?? null;
  }
}

const prepasses = new WeakMap<RenderDevice, ParticleDepthPrepass>();

/** The per-device particle depth prepass. */
export function particleDepthPrepassFor(device: RenderDevice): ParticleDepthPrepass {
  let prepass = prepasses.get(device);
  if (!prepass) { prepass = new ParticleDepthPrepass(device); prepasses.set(device, prepass); }
  return prepass;
}

/** Free the device's prepass target (no depth-colliding batch is alive). No-op when none was allocated. */
export function releaseParticleDepthPrepass(device: RenderDevice): void {
  const prepass = prepasses.get(device);
  if (prepass?.current) prepass.dispose();
}
