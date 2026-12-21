// The root's workflow and diagnostic factories are synchronous. Keep their
// value imports independent of the compatibility API's model inspectors.
import type { RenderableAsset } from "@aura3d/assets/browser";
import {
  createExternalParityEnvironmentPipeline,
  type ExternalParityEnvironmentPipeline,
  type ExternalParityEnvironmentPipelineOptions,
  type RenderDeviceDiagnostics
} from "@aura3d/rendering";
import {
  createAnimationLabWorkflow,
  createAssetViewerWorkflow,
  createComparisonWorkflow,
  createInteractiveSceneWorkflow,
  createMaterialStudioWorkflow,
  createProductConfiguratorWorkflow,
  createSceneShowcaseWorkflow
} from "@aura3d/workflows";

/**
 * @deprecated Import the workflow factories from `@aura3d/engine/workflows` (`createAssetViewerWorkflow`, `createProductConfiguratorWorkflow`, `createMaterialStudioWorkflow`, `createSceneShowcaseWorkflow`, `createInteractiveSceneWorkflow`, `createAnimationLabWorkflow`, `createComparisonWorkflow`). The `workflows` namespace is still exported from `@aura3d/engine` for compatibility.
 */
export const workflows = {
  assetViewer: createAssetViewerWorkflow,
  productConfigurator: createProductConfiguratorWorkflow,
  materialStudio: createMaterialStudioWorkflow,
  sceneShowcase: createSceneShowcaseWorkflow,
  interactiveScene: createInteractiveSceneWorkflow,
  animationLab: createAnimationLabWorkflow,
  comparison: createComparisonWorkflow
} as const;

/** @deprecated Deleted from "." in 4.0.0 — use `typeof workflows` composition locally. */
export type A3DWorkflowApi = typeof workflows;

/** @deprecated Deleted from "." in 4.0.0 — duplicate of `ExternalParityEnvironmentPipelineOptions`. */
export type A3DEnvironmentOptions = ExternalParityEnvironmentPipelineOptions;
/** @deprecated Deleted from "." in 4.0.0 — duplicate of `ExternalParityEnvironmentPipeline`. */
export type A3DEnvironment = ExternalParityEnvironmentPipeline;

/** @deprecated Deleted from "." in 4.0.0 — a second environment API beside `environments.*`; use `createExternalParityEnvironmentPipeline` from `@aura3d/rendering`. */
export function createEnvironment(options: A3DEnvironmentOptions): A3DEnvironment {
  return createExternalParityEnvironmentPipeline(options);
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export interface A3DAssetDiagnostics {
  readonly kind: RenderableAsset["kind"];
  readonly url?: string;
  readonly warnings: readonly string[];
  readonly unsupportedFeatures: readonly string[];
  readonly textureCount: number;
  readonly animationCount: number;
  readonly skinCount: number;
  readonly morphTargetMeshCount: number;
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export function createAssetDiagnostics(asset: RenderableAsset): A3DAssetDiagnostics {
  const gltf = asset.gltf;
  return {
    kind: asset.kind,
    ...(asset.url ? { url: asset.url } : {}),
    warnings: asset.warnings,
    unsupportedFeatures: gltf?.loaderDiagnostics.unsupportedExtensions ?? [],
    textureCount: gltf?.textures.length ?? 0,
    animationCount: gltf?.animations.length ?? 0,
    skinCount: gltf?.skins.length ?? 0,
    morphTargetMeshCount: gltf?.meshes.filter((mesh) => mesh.morphTargets.length > 0).length ?? 0
  };
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export interface A3DRenderDiagnostics {
  readonly drawCalls: number;
  readonly buffers: number;
  readonly shaders: number;
  readonly textureCount?: number;
  readonly warnings: readonly string[];
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export function createRenderDiagnostics(diagnostics?: RenderDeviceDiagnostics): A3DRenderDiagnostics {
  return {
    drawCalls: diagnostics?.drawCalls ?? 0,
    buffers: diagnostics?.buffers ?? 0,
    shaders: diagnostics?.shaders ?? 0,
    textureCount: diagnostics?.textures,
    warnings: diagnostics ? [] : ["No render diagnostics have been recorded yet."]
  };
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export interface A3DDiagnosticsPanel {
  readonly kind: "a3d-diagnostics-panel";
  update(next: { readonly render?: RenderDeviceDiagnostics; readonly asset?: A3DAssetDiagnostics }): void;
  snapshot(): {
    readonly render: A3DRenderDiagnostics;
    readonly asset?: A3DAssetDiagnostics;
  };
}

/** @deprecated Use `@aura3d/engine/devtools`. Deleted from "." in 4.0.0. */
export function createDiagnosticsPanel(initial: { readonly render?: RenderDeviceDiagnostics; readonly asset?: A3DAssetDiagnostics } = {}): A3DDiagnosticsPanel {
  let render = createRenderDiagnostics(initial.render);
  let asset = initial.asset;
  return {
    kind: "a3d-diagnostics-panel",
    update(next) {
      if (next.render) render = createRenderDiagnostics(next.render);
      if (next.asset) asset = next.asset;
    },
    snapshot() {
      return {
        render,
        ...(asset ? { asset } : {})
      };
    }
  };
}
