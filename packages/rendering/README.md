# @aura3d/rendering

`@aura3d/rendering` owns render-device abstraction, WebGL2/mock backends, buffers, geometry, textures, samplers, shader modules, shader libraries, material schemas, render pipelines, render graphs, lighting, shadows, diagnostics-facing render state, and particle rendering/effects.

## Public API

- `RenderDevice`, `createRenderDevice`, `MockRenderDevice`, `WebGL2Device`, `WebGPUDevice` (from `@aura3d/rendering/webgpu`): backend lifecycle, resource creation, draw commands, diagnostics, WebGPU device-lost reporting, and explicit WebGPU capability handling.
- `VertexFormat`, `VertexBuffer`, `IndexBuffer`, `Geometry`, `Texture`, `Sampler`, `UniformLayout`, `TextureBinding`: GPU resource and layout data, including texture readiness and color-space binding validation.
- `PortableShaderMaterial`, `ShaderModule`, `ShaderLibrary`, `ShaderPreprocessor`, `SHADER_CHUNKS`: paired GLSL/WGSL custom materials, typed portable bindings, native compiler diagnostics, atomic live replacement, shader source ownership, named variants, reflection, preprocessing, and cache-safe revisions. See `docs/rendering/portable-custom-materials.md`.
- `Material`, `MaterialInstance`, `MaterialBinding`, `UnlitMaterial`, `TexturedUnlitMaterial`, `PBRMaterial`, `NormalMappedPBRMaterial`, `MaterialPresetRegistry`: material schemas, uniform/texture binding, diagnostics, and presets.
- `RenderGraph`, `ForwardPass`, `DepthPass`, `ShadowPass`, `ShadowMap`, `ShadowProjectionBuilder`, `CascadedShadowMaps`, `ToneMappingPass`, `BloomPass`, `FXAAPass`: pass orchestration, resource lifetime plans, forward rendering, depth/shadow contracts, cascade data, and deterministic post-process passes.
- `ShaderGraphCompiler`, `A3D_AUTHOR_WGSL_CHUNKS`, `SSR_GUIDES`, `validateWebGPUTemporalInputs`, `webgpuTaaResolveUniforms`, `webgpuTaaEligible`: GLSL/WGSL shader-graph lowering (including WGSL compute & integer atomics), forward per-pixel SSR material guides (single-sample and 4x MSAA, `#include <a3d_ssr>`), and single-sample native WebGPU TAA resolve helpers.
- `RuntimeQualityGovernor`, `RUNTIME_QUALITY_LADDER`: zero-remount runtime quality stepping across the 6.0 budgeted trimmed-mean default (`policy: "p95"`), the 6.1 opt-in 120-frame nearest-rank p95 policy (`policy: "p95-120"`), and the direct thermal ladder (`docs/api/quality-governor.md`).
- `LightCollector`, `LightUniforms`, `LightingDebug`: directional, point, and spot light collection, uniform packing, and debug lines.
- `Renderer`: public facade for render source submission, resize, diagnostics, and disposal.
- `Particle`, `ParticleEmitter`, particle modules, `ParticleRenderer`, `ParticleRenderPass`, `GPUParticleBackend`, `ParticleSystem`: CPU/GPU particle spawn/update contracts, diagnostics counters, and render integration.

## Selecting a device

Await `createRenderDevice` to load the implementation for the selected
backend. A host that already owns a WebGL2 context can lend it to a device
by passing the matching canvas. Dispose the device before the host reuses
the context.

```ts
import { createRenderDevice } from "@aura3d/rendering";

export async function borrowDevice(context: WebGL2RenderingContext) {
  return createRenderDevice({ backend: "webgl2", canvas: context.canvas, context });
}
```

For a WebGPU route that needs real drawing, request `backend: "webgpu"`
with `requireNativeRendering: true` and handle device creation failure.
Supply required adapter features and limits through `webgpuRequiredFeatures`
and `webgpuRequiredLimits`. A borrowed WebGL2 context is invalid on that route.

## Verification

Renderer resources, portable custom materials, vertex formats, shader libraries, shader markers, material binding, PBR lighting, render graph ordering/lifetime plans, deterministic tone-mapping/bloom/FXAA post-process passes, shadow pass/projection, lighting debug cascades, particle rendering, GPU particle spawn/update paths, WebGPU device-lost diagnostics, WebGL2 browser pixels, visual pixels, shader verification, and performance baselines are covered by `tests/unit/rendering/*.test.ts`, `tests/browser/portable-custom-materials.spec.ts`, `tests/browser/rendering-webgl2.spec.ts`, `tests/browser/shadow-browser.spec.ts`, `tests/browser/particle-browser.spec.ts`, `tests/browser/gpu-particle-backend.spec.ts`, `tests/visual/*.spec.ts`, and `tests/performance/system-baselines.ts`. Export and import consistency is covered by `pnpm verify:exports` and `pnpm verify:imports`.

The supported low-level extension contract, lifecycle ownership, semantic-version
compatibility policy, and two external-consumer proofs are documented in
`docs/architecture/extension-points.md` and gated by
`pnpm renderer:extension-escape-hatch`. `renderer.device` is a public readonly
escape hatch; the renderer owns that device and disposes it.
