/**
 * C-15 — material overrides and material diagnostics (engine side, CONTRACTS.md).
 * Provider: PRD 04. Flag: A3D_QR_MATERIALS.
 */

import type { AuraColor, AuraAssetRef, AuraMaterialSpec, AuraTextureRef } from "../agent-api/nodes/types.js";
import type { AuraRuntimeNodeHandle } from "../agent-api/nodes/types/runtime.js";
import type { AuraMaterialRimSpec } from "../agent-api/nodes/types";

// AuraMaterialSpec additions (PR 0a; owner tags in JSDoc):
//   blend?: AuraBlendMode (C-04, PRD 01); depthWrite?: boolean (PRD 01); ior?: number (PRD 01, reaches F0)
//   specularIntensity?: number; specularColor?: AuraColor; specularIntensityMap?, specularColorMap?: AuraAssetRef<"texture">
//   dispersion?: number; transmissionMap?, thicknessMap?: AuraAssetRef<"texture">
//   alphaMode?: "opaque" | "mask" | "blend"; alphaCutoff?: number; alphaToCoverage?: boolean; doubleSided?: boolean; unlit?: boolean
//   sampling?: AuraTextureSampling (C-12); slotSampling?: Partial<Record<AuraMaterialTextureSlot, AuraTextureSampling>>
//   practical?: boolean (PRD 10: emissive practical light scale)
export type AuraMaterialTextureSlot =
  | "baseColor" | "normal" | "metallicRoughness" | "diffuseRoughness" | "bump" | "occlusion" | "emissive"
  | "clearcoat" | "clearcoatRoughness" | "clearcoatNormal"
  | "sheenColor" | "sheenRoughness" | "specularIntensity" | "specularColor"
  | "transmission" | "thickness" | "iridescence" | "iridescenceThickness" | "anisotropy";

export interface AuraModelMaterialOverride {
  readonly envMap?: Exclude<NonNullable<AuraMaterialSpec["envMap"]>, { readonly cubeCamera: string }>;
  readonly envMapRotation?: number;
  /** Replace individual glTF slots with loaded handles. The caller retains ownership. */
  readonly texture?: AuraTextureRef;
  readonly occlusionMap?: AuraTextureRef;
  readonly occlusionStrength?: number;
  readonly texCoords?: Pick<NonNullable<AuraMaterialSpec["texCoords"]>, "baseColor" | "occlusion">;
  readonly texTransforms?: Pick<NonNullable<AuraMaterialSpec["texTransforms"]>, "baseColor" | "occlusion">;
  readonly fog?: boolean;
  readonly target?: string | RegExp | readonly (string | RegExp)[];
  /**
   * Replace the named imported material slots with a custom shader. A target is
   * required; matches follow the currently selected glTF material variant.
   * Runtime handle updates cannot install shaders (which may load textures).
   *
   * Authored maps of a textured slot (and of each of its variant materials)
   * bind to a `texture2d` uniform of the same name the imported PBR material
   * uses, declared without a value: `baseColorTexture`, `metallicRoughnessTexture`,
   * `normalTexture`, `occlusionTexture`, `emissiveTexture`, ... (`u_` prefix
   * optional). Every authored map must be declared unless `replaceTextures` is
   * set; otherwise loading fails with `MODEL_CUSTOM_MATERIAL_UNSUPPORTED`.
   */
  readonly material?: AuraMaterialSpec;
  /**
   * With `material`, explicitly replace any authored map the shader does not
   * declare rather than requiring it to be sampled (declared maps still bind).
   * Alpha-masked or blended slots cannot currently be replaced.
   */
  readonly replaceTextures?: boolean;
  readonly color?: AuraColor; readonly colorMode?: "multiply" | "replace";
  readonly roughness?: number; readonly metallic?: number; readonly emissive?: AuraColor; readonly emissiveIntensity?: number;
  readonly clearcoat?: number; readonly clearcoatRoughness?: number; readonly envMapIntensity?: number; readonly opacity?: number;
  // GU47 E-D (PRD §3.1). Each applies only to materials that carry the matching parameter, except `rim`, which any
  // generated-program PBR material accepts (and which `setMaterialOverrides([])` removes again).
  /** Fresnel rim term, same shape as `AuraMaterialSpec.rim`. */
  readonly rim?: AuraMaterialRimSpec;
  /** KHR_materials_transmission factor 0..1 (rendered when `A3D_QR_MATERIALS_TRANSMISSION` is on). */
  readonly transmission?: number;
  /** KHR_materials_iridescence factor 0..1. */
  readonly iridescence?: number;
  /**
   * GU47 pass 4: KHR_materials_sheen (fabric, fur, felt). `sheen` 0..1 scales `sheenColor` (default white), so
   * `{ sheen: 0.45 }` alone gives a white sheen at 0.45; `sheenRoughness` 0..1. Written to materials that carry the sheen
   * parameters (the PBR programs do).
   */
  readonly sheen?: number;
  readonly sheenColor?: AuraColor;
  readonly sheenRoughness?: number;
  // three.js r187 parity (s04b): per-material render state on an imported material. The types and defaults are the
  // ones of `AuraMaterialSpec` (`agent-api/nodes/materialRenderOptions.ts`). They take effect when the model loads:
  // `handle.materials.setMaterialOverrides` changes scalars, not render state,
  // except that `opacity` switches a material to alpha blending below 1 and back at 1.
  /** Draw both sides of a blended triangle in one pass (true) or back then front (false). Defaults to one pass. */
  readonly forceSinglePass?: boolean;
  /** Use stable world-space stochastic coverage for translucent surfaces. */
  readonly alphaHash?: boolean;
  /** Source RGB is already multiplied by its alpha. */
  readonly premultipliedAlpha?: boolean;
  /** Override opacity-based transparent queue selection. Explicit blend mode wins. */
  readonly transparent?: boolean;
  /** Override the output stage's dither for this surface. Omit to inherit the frame setting. */
  readonly dithering?: boolean;
  /** Set false for display-referred linear colors that bypass exposure and the tone curve. */
  readonly toneMapped?: boolean;
  /**
   * `false` draws the material without testing against the depth buffer (three.js `depthTest`).
   *
   * @example
   * import { model, scene, type AuraAssetRef } from "@aura3d/engine";
   *
   * declare const robot: AuraAssetRef<"model">;
   * // The robot's visor is drawn over everything in front of it.
   * scene().add(model(robot, { materialOverrides: [{ target: "Visor", depthTest: false }] }));
   */
  readonly depthTest?: boolean;
  /** Depth comparison (three.js `depthFunc`). Default `"less-equal"`. */
  readonly depthFunc?: import("../agent-api/nodes/materialRenderOptions.js").AuraMaterialRenderOptions["depthFunc"];
  /** `false` leaves the depth buffer untouched (three.js `depthWrite`). */
  readonly depthWrite?: boolean;
  /**
   * Depth offset for coplanar surfaces (three.js `polygonOffset`, `polygonOffsetFactor`, `polygonOffsetUnits`).
   *
   * @example
   * import { model, scene, type AuraAssetRef } from "@aura3d/engine";
   *
   * declare const wall: AuraAssetRef<"model">;
   * // The poster material lies in the plane of the wall: pull it toward the camera so it does not flicker.
   * scene().add(model(wall, { materialOverrides: [{ target: "Poster", polygonOffset: { factor: -2, units: -2 } }] }));
   */
  readonly polygonOffset?: import("../agent-api/nodes/materialRenderOptions.js").AuraMaterialRenderOptions["polygonOffset"];
  /** Colour channels the material writes: `false` for none, or `[red, green, blue, alpha]` (three.js `colorWrite`). */
  readonly colorWrite?: import("../agent-api/nodes/materialRenderOptions.js").AuraMaterialRenderOptions["colorWrite"];
  /** Stencil test and write state (three.js `stencilWrite`, `stencilFunc`, `stencilRef`, masks and operations). */
  readonly stencil?: import("../agent-api/nodes/materialRenderOptions.js").AuraMaterialRenderOptions["stencil"];
  /** Custom blend equation and factors (three.js `CustomBlending`). Makes the material blended. */
  readonly blendEquation?: import("../agent-api/nodes/materialRenderOptions.js").AuraMaterialRenderOptions["blendEquation"];
  /** Faces to draw (three.js `side`): `"front"`, `"back"` or `"double"`. Default: what the file says. */
  readonly side?: "front" | "back" | "double";
  readonly doubleSided?: boolean;
  readonly shadowSide?: "front" | "back" | "double";
  /**
   * `true` lights each triangle with its own face normal (three.js `flatShading`). Unlike the options above it can
   * also be changed after load with `handle.materials.setMaterialOverrides`.
   *
   * @example
   * import { model, scene, type AuraAssetRef } from "@aura3d/engine";
   *
   * declare const rock: AuraAssetRef<"model">;
   * scene().add(model(rock, { materialOverrides: [{ flatShading: true }] }));
   */
  readonly flatShading?: boolean;
  /**
   * `true` draws the edges of the material's triangles as one-pixel lines (three.js `wireframe`). Like `flatShading`
   * it can also be changed after load with `handle.materials.setMaterialOverrides`.
   *
   * @example
   * import { model, scene, type AuraAssetRef } from "@aura3d/engine";
   *
   * declare const robot: AuraAssetRef<"model">;
   * scene().add(model(robot, { materialOverrides: [{ target: "Shell", wireframe: true }] }));
   */
  readonly wireframe?: boolean;
}
// AuraModelOptions additions: materialOverrides?: readonly AuraModelMaterialOverride[]; variant?: string
export interface AuraResolvedMaterialInfo { readonly name: string; readonly featureKey: string; readonly baseColorFactor: readonly [number, number, number, number]; readonly enabledMaps: readonly string[]; readonly extensions: readonly string[]; readonly lightsEvaluated: "uniform-16" | "clustered"; readonly warnings: readonly string[]; }
export interface AuraModelMaterialHandle {
  materialNames(): readonly string[];
  materialVariants(): readonly string[];
  setMaterialVariant(name: string | null): void;
  /**
   * Apply a glTF material variant after preparing its resources. Pass `null` to restore the authored material.
   * An unknown variant leaves the current selection in place. A newer valid selection supersedes a pending one.
   * Returns `unavailable` before the model loads and `disposed` when its runtime handle retires.
   * Rejects a resource or binding failure.
   */
  selectMaterialVariant?(name: string | null): Promise<"applied" | "variant-unknown" | "superseded" | "disposed" | "unavailable">;
  setMaterialOverrides(o: readonly AuraModelMaterialOverride[]): void;   // idempotent, re-applied from the authored snapshot
  inspectMaterials(): readonly AuraResolvedMaterialInfo[];
  /**
   * GU47 E-D: set the emissive colour and intensity of the materials named `target` (`"*"`: every material of the
   * model), on the parameters each material carries. A live write with no snapshot re-apply, cheap enough to call every
   * frame (brake lights, blinking signs, a charging glow). A later `setMaterialOverrides` / `setMaterialVariant`
   * re-applies from the authored snapshot and replaces it. Flag-off (`A3D_QR_MATERIALS` off) it is recorded only.
   */
  setEmissive(target: string, color: string, intensity: number): void;
}
// AuraRuntimeNodeHandle.materials?: AuraModelMaterialHandle   (via C-37 extension, model nodes only)
export interface AuraRendererMaterialOptions { readonly materialStrictness?: "warn" | "strict"; readonly materialModel?: "legacy" | "physical-r185"; readonly transmission?: "auto" | "env" | "off"; readonly alphaToCoverage?: boolean; readonly debugView?: "baseColor" | "normal" | "roughness" | "metallic" | "clearcoat" | "clearcoatRoughness" | "clearcoatRoughnessEffective" | "sheen" | "F0" | "tangent" | "anisotropyDirection"; }
export interface AuraMaterialDiagnostics { readonly programs: number; readonly programCompileMs: number; readonly transmissionTargetActive: boolean; readonly lightsDroppedByMaterial: number; readonly paths: { readonly materialModel: string; readonly transmission: string; readonly ktx2: string; readonly tangents: string }; readonly textureBytes: number; readonly textureBudgetBytes: number; readonly downscaledTextures: number; readonly issues: readonly { readonly code: string; readonly material: string; readonly message: string }[]; }

/**
 * PR 0a stub: `materialOverrides` lowers to the existing `setTint`
 * (TypedGLBActor.ts:179) for `color` only — the override seam carries the colour
 * request; `inspectMaterials` returns names and `featureKey: "legacy"`.
 */
export class StubModelMaterialHandle implements AuraModelMaterialHandle {
  private overrides: readonly AuraModelMaterialOverride[] = [];
  private variant: string | null = null;

  constructor(private readonly handle: AuraRuntimeNodeHandle | undefined, private readonly names: readonly string[] = []) {}

  materialNames(): readonly string[] { return this.names; }
  materialVariants(): readonly string[] { return []; }
  setMaterialVariant(name: string | null): void { this.variant = name; }
  setMaterialOverrides(o: readonly AuraModelMaterialOverride[]): void { this.overrides = o; }
  /** GU47 E-D: recorded only on the stub (reported as `STUB_MATERIAL_HANDLE` by `inspectMaterials`). */
  setEmissive(target: string, color: string, intensity: number): void { this.emissive = { target, color, intensity }; }
  private emissive: { readonly target: string; readonly color: string; readonly intensity: number } | null = null;
  inspectMaterials(): readonly AuraResolvedMaterialInfo[] {
    return this.names.map((name) => ({
      name,
      featureKey: "legacy",
      baseColorFactor: [1, 1, 1, 1] as const,
      enabledMaps: [],
      extensions: [],
      lightsEvaluated: "uniform-16" as const,
      warnings: this.overrides.length > 0 || this.variant !== null || this.emissive !== null ? ["STUB_MATERIAL_HANDLE"] : []
    }));
  }
}
