/**
 * Row 22: depth of field after transparent draws. Blended surfaces normally write no depth, so a lens that reads the
 * forward target's depth would focus through a glass pane or a particle quad onto the opaque surface behind it and
 * blur the transparent surface by the wrong distance. For a DoF frame that drew transparent items, this pass builds
 * the lens depth: a copy of the opaque depth (the 4x attachment resolved to its nearest sample on WebGPU), then the
 * transparent items whose coverage dominates their pixel (base alpha at or above
 * {@link DOF_TRANSPARENT_COVERAGE}) drawn on top with a depth test, through the same caster programs the shadow and
 * outline passes use (skinned, instanced, morphed and custom-vertex items keep their real silhouette). A surface that
 * covers less than half its pixel leaves the lens focused on what shows through it, as the eye reads it.
 *
 * Scenes without transparent items, or without depth of field, never reach this module.
 */
import type { RenderDevice, RenderTarget } from "../RenderDevice";
import type { RenderItem } from "../ForwardPass";
import { forwardItemBucket } from "../ForwardPass";
import { DepthPass } from "../DepthPass";
import { createLeanCoreShaderLibrary, type ShaderLibrary } from "../ShaderLibraryCore";
import { prd02DepthFeatures, registerPrd02DepthShader, resolvePrd02ShadowCasterVariant } from "../shadows/Prd02DepthShaderLibrary";
import { QUALITY_TIERS } from "../contracts/quality";
import { rendererQrFlags } from "./FrameGraph";
import { SceneDepthCopyPass, ensureSceneDepthCopyTarget } from "./SceneDepthCopyPass";
import type { DepthConvention } from "../DepthConvention";

/** Minimum base-colour alpha for a transparent surface to own the lens depth of its pixels. */
export const DOF_TRANSPARENT_COVERAGE = 0.5;

/** The transparent items that own their pixels' lens depth. */
export function dofTransparentDepthItems(items: readonly RenderItem[]): RenderItem[] {
  const out: RenderItem[] = [];
  for (const item of items) {
    if (forwardItemBucket(item) !== "transparent") continue;
    const color = item.material?.getParameter?.("u_baseColor");
    const alpha = Array.isArray(color) || ArrayBuffer.isView(color) ? Number((color as ArrayLike<number>)[3] ?? 1) : 1;
    const opacity = item.material?.getParameter?.("u_opacity");
    const total = alpha * (typeof opacity === "number" ? opacity : 1);
    if (Number.isFinite(total) && total >= DOF_TRANSPARENT_COVERAGE) out.push(item);
  }
  return out;
}

export interface DofTransparentDepthInput {
  readonly forward: RenderTarget;
  readonly items: readonly RenderItem[];
  readonly viewProjectionMatrix: Float32Array | readonly number[];
  readonly cameraPosition?: readonly [number, number, number];
  readonly timeSeconds?: number;
  readonly depthConvention?: DepthConvention;
  readonly depthViewMatrix?: Float32Array | readonly number[];
  readonly depthRange?: { readonly near: number; readonly far: number };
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

/** One cached single-sample lens-depth target per device. */
export class DofTransparentDepth {
  private target: RenderTarget | null = null;

  constructor(private readonly device: RenderDevice) {}

  /**
   * The lens depth target for this frame, or `null` when no transparent item owns lens depth (the forward depth is
   * then already the lens depth). The caller's render target binding is restored.
   */
  build(input: DofTransparentDepthInput): RenderTarget | null {
    const casters = dofTransparentDepthItems(input.items);
    if (casters.length === 0) return null;
    const device = this.device;
    const width = input.forward.width, height = input.forward.height;
    this.target = ensureSceneDepthCopyTarget(device, this.target, width, height, input.forward.depthStorage === "float" ? "float" : "fixed");
    const previous = device.getRenderTarget?.() ?? null;
    const context = { device, width, height };
    try {
      new SceneDepthCopyPass(input.forward, this.target).execute(context);
      device.setRenderTarget(this.target);
      const flags = rendererQrFlags(device);
      const features = prd02DepthFeatures();
      new DepthPass({
        casters: casters.map(item => item.shadowGeometry ? { ...item, shadowGeometry: undefined } : item),
        viewProjectionMatrix: input.viewProjectionMatrix,
        cameraPosition: input.cameraPosition,
        timeSeconds: input.timeSeconds,
        depthConvention: input.depthConvention,
        depthViewMatrix: input.depthViewMatrix,
        depthRange: input.depthRange,
        shaderLibrary: libraryFor(device),
        variantResolver: (item: RenderItem) => resolvePrd02ShadowCasterVariant(item, flags, QUALITY_TIERS.high, features),
        depthVariantFeatures: features
      }).execute(context);
      return this.target;
    } finally {
      device.setRenderTarget(previous);
    }
  }

  dispose(): void {
    this.target?.dispose();
    this.target = null;
  }
}

const passes = new WeakMap<RenderDevice, DofTransparentDepth>();

/** The per-device lens-depth builder. */
export function dofTransparentDepthFor(device: RenderDevice): DofTransparentDepth {
  let pass = passes.get(device);
  if (!pass) { pass = new DofTransparentDepth(device); passes.set(device, pass); }
  return pass;
}
