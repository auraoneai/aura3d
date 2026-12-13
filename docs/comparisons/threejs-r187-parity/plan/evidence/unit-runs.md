# Focused CPU runs

Vitest 3.2.4 at `d36f6811b322c669fd67d93dc7dd418044f154ea`. These are selected source suites. Counts include repeated executions. Run each group with `pnpm exec vitest run` followed by the listed files. The two Naga-dependent skips require a validator in the execution environment.

## 1.tests · 232 passed (232)

- `tests/unit/rendering/native-render-bundle-root-integration.test.ts`
- `tests/unit/parity/tsl-lit-lowering.test.ts`
- `tests/unit/rendering/native-pipeline-warmup.test.ts`
- `tests/unit/rendering/native-compute-interop.test.ts`
- `tests/unit/rendering/transient-light-program-fallback.test.ts`
- `tests/unit/parity/viewport-views.test.ts`
- `tests/unit/parity/runtime.test.ts`
- `tests/unit/parity/tsl-wgsl.test.ts`
- `tests/unit/rendering/native-gpu-sort.test.ts`
- `tests/unit/rendering/native-compute-graph.test.ts`
- `tests/unit/textures/texture-utils.test.ts`
- `tests/unit/textures/engine-render-target-formats.test.ts`
- `tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts`
- `tests/unit/rendering/parity-shader-error-callback.test.ts`

## 243.tests · 112 passed (112)

- `tests/unit/addons/native-objects-generators.test.ts`
- `tests/unit/gu47/eg/water-programs-webgpu.test.ts`
- `tests/unit/geometry/geometry-attribute-api.test.ts`
- `tests/unit/procedural/parity-procedural-presets.test.ts`
- `tests/unit/geometry/parity-typeface-text.test.ts`
- `tests/unit/animation/parity-clip-helpers.test.ts`
- `tests/unit/gu47/eg/water-passes-restore-target.test.ts`

## 306.tests · 273 passed (273)

- `tests/unit/geometry/geometry-attribute-api.test.ts`
- `tests/unit/math/native-polygon-triangulation.test.ts`
- `tests/unit/parity/geometry-counts.test.ts`
- `tests/unit/parity/curves.test.ts`
- `tests/unit/agent-api/scene-query-graph-primitives.test.ts`
- `tests/unit/geometry/native-independent-extrusion.test.ts`
- `tests/unit/rendering/geometry-primitives.test.ts`
- `tests/unit/parity/geometry-custom-attributes.test.ts`
- `tests/unit/geometry/cone-unit-size.test.ts`
- `tests/unit/geometry/extrude-cap-wall-conformity.test.ts`
- `tests/unit/geometry/native-independent-shape-triangulation.test.ts`
- `tests/unit/agent-api/native-geometry-morph-utilities.test.ts`
- `tests/unit/geometry/geometry-spec-ops.test.ts`
- `tests/unit/rendering/geometry-buffer-device-ownership.test.ts`
- `tests/unit/rendering/native-morph-geometry-channels.test.ts`
- `tests/unit/geometry/native-curve-frames.test.ts`
- `tests/unit/agent-api/clock-three-parity.test.ts`

## 442-tests-b · 104 passed (104)

- `tests/unit/agent-api/native-dynamic-texture-lifecycle.test.ts`
- `tests/unit/rendering/parity-render-target-formats-webgl2.test.ts`
- `tests/unit/engine/model-texture-share.test.ts`
- `tests/unit/gu47/e6/shared-texture-decodes.test.ts`
- `tests/unit/rendering/webgl2-texture-residency.test.ts`
- `tests/unit/rendering/native-webgpu-array-fallback.test.ts`
- `tests/unit/rendering/native-webgpu-texture-residency.test.ts`
- `tests/unit/rendering/native-render-target-ownership.test.ts`
- `tests/unit/assets/compressed-texture-support.test.ts`
- `tests/unit/engine/native-worker-canvas-texture.test.ts`

## 442-tests · 159 passed (159)

- `tests/unit/rendering/native-render-resources.test.ts`
- `tests/unit/rendering/texture-update.test.ts`
- `tests/unit/assets/texture-residency-controller.test.ts`
- `tests/unit/loading/hdr-texture-url.test.ts`
- `tests/unit/parity/texture.test.ts`
- `tests/unit/textures/pmrem-generator.test.ts`
- `tests/unit/textures/texture-utils.test.ts`
- `tests/unit/textures/texture-format-table.test.ts`
- `tests/unit/textures/engine-render-target-formats.test.ts`
- `tests/unit/loading/cube-texture-urls.test.ts`
- `tests/unit/rendering/parity-texture-partial-upload.test.ts`

## 476.tests · 247 passed (247)

- `tests/assets/native-exporters.test.ts`
- `tests/unit/assets/native-gltf-required-texture-transform-independent.test.ts`
- `tests/assets/native-public-loader-contracts.test.ts`
- `tests/unit/parity/gltf-decoders.test.ts`
- `tests/unit/assets/native-gltf-instance-export.test.ts`
- `tests/unit/assets/render-item-export.test.ts`
- `tests/unit/assets/gltf-animation-pointer-and-variants.test.ts`
- `tests/unit/geometry/geometry-attribute-api.test.ts`
- `tests/unit/agent-api/native-shader-graph-persistence.test.ts`
- `tests/unit/loading/cube-texture-urls.test.ts`
- `tests/unit/loading/loader-utils.test.ts`

## 542.tests · 603 passed (603)

- `tests/unit/parity/exr.test.ts`
- `tests/assets/native-scene-formats.test.ts`
- `tests/assets/native-format-catalog.test.ts`
- `tests/assets/native-asset-graph.test.ts`
- `tests/unit/geometry/parity-typeface-text.test.ts`
- `tests/assets/native-loader-request-policy.test.ts`
- `tests/assets/native-scalar-volume-loader.test.ts`
- `tests/assets/gltf-compression-decoders.test.ts`
- `tests/assets/native-vox-format.test.ts`
- `tests/assets/native-splat-loader.test.ts`
- `tests/unit/assets/gltf-parsed-asset-reuse.test.ts`
- `tests/assets/native-legacy-scene-formats.test.ts`
- `tests/unit/parity/gltf-decoders.test.ts`
- `tests/assets/native-mesh-image-formats.test.ts`
- `tests/assets/native-scientific-formats.test.ts`
- `tests/assets/native-mesh-formats.test.ts`
- `tests/unit/assets/texture-residency-controller.test.ts`
- `tests/unit/assets/builtin-format-registry.test.ts`
- `tests/unit/loading/gltf-material-lobes.test.ts`
- `tests/unit/loading/hdr-texture-url.test.ts`
- `tests/unit/loading/gltf-uv-sets.test.ts`
- `tests/unit/assets/asset-import-preflight.test.ts`
- `tests/unit/assets/mtl-loader.test.ts`
- `tests/unit/loading/gltf-mesh-quantization.test.ts`
- `tests/unit/loading/gltf-xmp-metadata.test.ts`
- `tests/unit/loading/cube-texture-urls.test.ts`
- `tests/unit/assets/fbx-vertex-colors.test.ts`

## 608.vitest · 386 passed (386)



## 651.tests · 235 passed | 2 skipped (237)

- `tests/unit/post/post-chain.test.ts`
- `tests/unit/rendering/native-post-shaders.test.ts`
- `tests/unit/rendering/native-post-chain-cleanup-retry.test.ts`
- `tests/unit/rendering/native-post-v2-init-rollback.test.ts`
- `tests/unit/rendering/native-webgpu-ssr.test.ts`
- `tests/unit/post/custom-pass-textures.test.ts`
- `tests/unit/post/glsl-to-wgsl.test.ts`
- `tests/unit/post/smaa-coverage.test.ts`
- `tests/unit/post/custom-pass-readiness.test.ts`
- `tests/unit/gu47/ec/ssr.test.ts`
- `tests/unit/gu47/e6/ssr-roughness-gate.test.ts`
- `tests/unit/gu47/ed/post-pass-dispose.test.ts`
- `tests/unit/agent-api/webgpu-post-gap-native-depth.test.ts`

## 716.tests · 746 passed (746)

- `tests/unit/math/parity-math-classes.test.ts`
- `tests/unit/debug/native-helpers.test.ts`
- `tests/unit/audio/parity-audio-filters-listener.test.ts`
- `tests/unit/helpers/parity-live-helpers.test.ts`
- `tests/unit/math/parity-interpolants.test.ts`
- `tests/unit/math/three-compat-parity.test.ts`
- `tests/unit/helpers/parity-view-gizmo.test.ts`
- `tests/unit/audio/audio-context-ownership.test.ts`
- `tests/unit/math/native-mutable-color.test.ts`
- `tests/unit/math/native-independent-projection.test.ts`
- `tests/unit/audio/spatial-attenuation.test.ts`
- `tests/unit/audio/analyser.test.ts`

## 86.tests · 314 passed (314)

- `tests/unit/rendering/native-transmission-capture.test.ts`
- `tests/unit/parity/shader-material.test.ts`
- `tests/unit/rendering/native-webgpu-transmission-capture.test.ts`
- `tests/unit/materials/material-render-state-options.test.ts`
- `tests/unit/parity-shading/classic-materials.test.ts`
- `tests/unit/rendering/native-line-material.test.ts`
- `tests/unit/parity-shading/standard-pbr-slots.test.ts`
- `tests/unit/materials/model-material-render-state.test.ts`
- `tests/unit/rendering/webgpu-pbr-material-bindings.test.ts`
- `tests/unit/parity/override-material.test.ts`
- `tests/unit/materials/material-flat-shading.test.ts`
- `tests/unit/lighting/parity-shadow-side.test.ts`
- `tests/unit/materials/primitive-sheen-lobe-selection.test.ts`
- `tests/unit/agent-api/native-specialized-materials-wp30.test.ts`
- `tests/unit/engine/material-physical-mount-p3.test.ts`
- `tests/unit/engine/material-physical-p3.test.ts`
- `tests/unit/lighting/parity-material-fog-opt-out.test.ts`
- `tests/unit/parity/custom-material-shadow.test.ts`
