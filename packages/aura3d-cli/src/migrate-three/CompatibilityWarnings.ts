import { THREE_COMPAT_CODEMOD_IMPORTS, THREE_COMPAT_EXCLUDED_THREE_IMPORTS } from "./ImportMap";
import { createR3fMigrationWarnings } from "./R3fMigration";

export interface ThreeCompatCompatibilityWarning {
  readonly code: string;
  readonly message: string;
}

export function createThreeCompatCompatibilityWarnings(source: string): readonly ThreeCompatCompatibilityWarning[] {
  return [
    ...(/WebGLRenderer|WebGPURenderer/.test(source) ? [{ code: "renderer-adapter", message: "Select the backend through createAuraApp(canvas, { scene, renderer: { backend } }) and await app.ready()." }] : []),
    ...(/OrbitControls|MapControls|TrackballControls|ArcballControls|FlyControls|FirstPersonControls|PointerLockControls|DragControls|TransformControls/.test(source)
      ? [{ code: "controls-adapter", message: "controls classes exist as named exports of @aura3d/engine/controls; they drive an Aura camera-like, not a three renderer." }]
      : []),
    ...(/GLTFLoader/.test(source) ? [{ code: "loader-adapter", message: "loader.load(url) becomes model(assets.<typedKey>) — register the GLB via `aura3d assets add`." }] : []),
    ...createCodemodPostprocessWarnings(source),
    ...createExcludedImportWarnings(source),
    ...createWebgpuOnlyWarnings(source),
    ...createR3fMigrationWarnings(source)
  ];
}

/**
 * Post-processing specifiers the codemod covers via a real GPU path (AD-01
 * effects.* nodes, app.addPostPass). The specifier-rewriter leaves them so
 * the import line isn't turned into a broken named import; the warning
 * points at the honest target.
 */
function createCodemodPostprocessWarnings(source: string): readonly ThreeCompatCompatibilityWarning[] {
  const matched = Object.entries(THREE_COMPAT_CODEMOD_IMPORTS).filter(([specifier]) => source.includes(specifier));
  if (matched.length === 0) return [];
  return [{
    code: "postprocessing-codemod",
    message: "Run `aura3d migrate three` for construct rewrites or manual migration guidance for these add-ons. "
      + matched.map(([spec, target]) => `${spec} → ${target}`).join("; ")
  }];
}

/** AD-04 loaders and AD-05 exporters: excluded by contract, never aliased. */
function createExcludedImportWarnings(source: string): readonly ThreeCompatCompatibilityWarning[] {
  const matched = Object.entries(THREE_COMPAT_EXCLUDED_THREE_IMPORTS).filter(([specifier]) => source.includes(specifier));
  if (matched.length === 0) return [];
  return [{
    code: "excluded-import",
    message: "these three imports are excluded by the parity contract and are never migrated: "
      + matched.map(([spec, note]) => `${spec} (${note})`).join("; ")
  }];
}

/** Distinguish portable material graphs from device-specific kernels. */
function createWebgpuOnlyWarnings(source: string): readonly ThreeCompatCompatibilityWarning[] {
  const warnings: ThreeCompatCompatibilityWarning[] = [];
  if (/\bthree\/webgpu\b|WebGPURenderer|NodeMaterial/.test(source)) {
    warnings.push({
      code: "webgpu-flagged",
      message: "For a WebGPU-only app select renderer: { backend: \"webgpu\", allowFallback: false } in createAuraApp. Rebuild supported material.node graphs with Aura tsl.* for WebGL2 and WebGPU, including normalNode, roughnessNode and metalnessNode."
    });
  }
  if (/GPUComputationRenderer|ComputeNode|computeShader|\.compute\s*\(|\bimport\s*\{[^}]*\bcompute\b[^}]*\}\s*from\s*["']three\/tsl["']/.test(source)) {
    warnings.push({
      code: "compute-webgpu-only",
      message: "SH-04 requires WebGPU. After app.ready(), check app.compute.available before allocating resources. Port GPUComputationRenderer and three/tsl compute kernels manually to WGSL using app.compute.pipeline, app.compute.buffer and app.compute.dispatch."
    });
  }
  // WGSL sources only run on the WebGPU backend; the live path needs GLSL.
  if (/\bwgsl\b|@module\s+wgsl|three\/tsl/.test(source)) {
    warnings.push({
      code: "wgsl-webgpu-only",
      message: "Raw WGSL requires WebGPU. Author GLSL for WebGL2 or use supported Aura tsl.* material graphs that lower to both GLSL and WGSL."
    });
  }
  return warnings;
}
