// Engine "." facade decls, moved verbatim from ../index.ts (PRD-15 T1.4).
// These names belong to the published-union surface: each is @deprecated and its
// JSDoc names the §6.6 destination subpath or "deleted in 4.0.0". Decls live
// here (not in ../index.ts) so agent-api can expose them without an index cycle;
// markAuraLazySystem* is imported from the devtools leaf for the same reason.

import type { A3DApp, A3DAppRendererLike } from "@aura3d/apps";
import {
  createAssetCompatibilityReport,
  inspectGLTFAsset,
  loadRenderableAsset,
  type AssetCompatibilityReport,
  type GLTFAsset,
  type GLTFAssetInspectionReport,
  type GLTFCorpusManifest,
  type GLTFRenderResources,
  type LoadRenderableAssetOptions,
  type RenderableAsset
} from "@aura3d/assets/browser";
import type { ProductAsset, ProductAssetLoadOptions } from "@aura3d/product-studio";
import {
  type PostProcessComposer,
  type PostProcessComposerOptions
} from "@aura3d/rendering";
import { markAuraLazySystemLoaded, markAuraLazySystemRequested } from "./lazySystemEvidence.js";

export { workflows, createEnvironment, createAssetDiagnostics, createRenderDiagnostics, createDiagnosticsPanel } from "./coreSurface.js";
export type { A3DWorkflowApi, A3DEnvironmentOptions, A3DEnvironment, A3DAssetDiagnostics, A3DRenderDiagnostics, A3DDiagnosticsPanel } from "./coreSurface.js";

/** @deprecated Use `loadRenderableAsset` via `@aura3d/engine/assets`. Deleted from "." in 4.0.0. */
export async function loadAsset(urlOrAsset: string | RenderableAsset, options: LoadRenderableAssetOptions = {}): Promise<RenderableAsset> {
  return await loadRenderableAsset(urlOrAsset, options);
}

/** @deprecated Use `loadProductAsset` via `@aura3d/engine/assets`. Deleted from "." in 4.0.0. */
export async function loadProductAssetLazy(options: ProductAssetLoadOptions): Promise<ProductAsset> {
  markAuraLazySystemRequested("product-gltf-loader", "loadProductAssetLazy");
  const started = Date.now();
  const productStudio = await import("@aura3d/product-studio");
  markAuraLazySystemLoaded("product-gltf-loader", Date.now() - started);
  return productStudio.loadProductAsset(options);
}

/** @deprecated Use `PostProcessComposer` via `@aura3d/engine/renderer`. Deleted from "." in 4.0.0. */
export async function createPostProcessComposerLazy(options: PostProcessComposerOptions): Promise<PostProcessComposer> {
  markAuraLazySystemRequested("postprocess", "createPostProcessComposerLazy");
  const started = Date.now();
  const rendering = await import("./lazy/renderingLazy.js");
  markAuraLazySystemLoaded("postprocess", Date.now() - started);
  return new rendering.PostProcessComposer(options);
}

/** @deprecated Deleted from "." in 4.0.0. */
export interface A3DMaterialVariantController<TVariantId extends string = string> {
  readonly current: TVariantId;
  readonly variants: readonly TVariantId[];
  setVariant(variant: TVariantId): TVariantId;
  snapshot(): { readonly current: TVariantId; readonly variants: readonly TVariantId[] };
}

/** @deprecated Deleted from "." in 4.0.0. */
export function createMaterialVariantController<TVariantId extends string>(
  variants: readonly TVariantId[],
  initialVariant: TVariantId = variants[0] as TVariantId
): A3DMaterialVariantController<TVariantId> {
  if (variants.length === 0) throw new Error("createMaterialVariantController requires at least one variant.");
  if (!variants.includes(initialVariant)) throw new Error(`Unknown initial material variant: ${initialVariant}`);
  let current = initialVariant;
  return {
    get current() {
      return current;
    },
    variants,
    setVariant(variant: TVariantId): TVariantId {
      if (!variants.includes(variant)) throw new Error(`Unknown material variant: ${variant}`);
      current = variant;
      return current;
    },
    snapshot() {
      return { current, variants };
    }
  };
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export interface A3DScreenshotCapture {
  readonly mimeType: "image/png";
  readonly dataUrl: string;
  readonly width?: number;
  readonly height?: number;
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export function captureScreenshot(target: HTMLCanvasElement | OffscreenCanvas | A3DApp): A3DScreenshotCapture {
  const canvas = isA3DApp(target) ? findCanvasFromRenderer(target.renderer) : target;
  if (!canvas) throw new Error("captureScreenshot requires a canvas-backed A3D app or canvas.");
  if ("toDataURL" in canvas && typeof canvas.toDataURL === "function") {
    return {
      mimeType: "image/png",
      dataUrl: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height
    };
  }
  throw new Error("captureScreenshot currently requires an HTMLCanvasElement. OffscreenCanvas capture should use convertToBlob in application code.");
}

/** @deprecated Use `inspectGLTFAsset` via `@aura3d/engine/assets`. Deleted from "." in 4.0.0. */
export function inspectAsset(asset: GLTFAsset, resources?: GLTFRenderResources): GLTFAssetInspectionReport {
  return inspectGLTFAsset(asset, resources);
}

/** @deprecated Use `createAssetCompatibilityReport` via `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export function createCompatibilityReport(manifest: GLTFCorpusManifest): AssetCompatibilityReport {
  return createAssetCompatibilityReport(manifest);
}

function isA3DApp(value: HTMLCanvasElement | OffscreenCanvas | A3DApp): value is A3DApp {
  return "diagnostics" in value && typeof value.diagnostics === "function";
}

function findCanvasFromRenderer(renderer: A3DAppRendererLike | undefined): HTMLCanvasElement | OffscreenCanvas | undefined {
  return (renderer as (A3DAppRendererLike & { readonly canvas?: HTMLCanvasElement | OffscreenCanvas }) | undefined)?.canvas;
}
