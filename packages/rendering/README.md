# @aura3d/rendering

The renderer that `@aura3d/engine` runs on: render devices for WebGL2 and WebGPU, GPU resources, shader libraries,
materials, render graphs and passes, lighting and shadows, post-processing, particles, world systems (water, sky,
vegetation, terrain, weather, cities, space), volumetrics and the runtime quality governor.

Apps do not import this package. `createAuraApp` from `@aura3d/engine` owns the renderer, and the engine's `material`,
`lights`, `shadows`, `effects`, `sky`, `world` and `looks` namespaces compile down to it. The
[rendering guide](../../docs/rendering/README.md) lists every one of those builders. Use `@aura3d/rendering` directly to
extend the renderer: a custom device consumer, a paired GLSL/WGSL material, a pass, or a test that drives the renderer
without the engine.

## Entry points

| Specifier | What it exports |
| --- | --- |
| `@aura3d/rendering` | Devices (`createRenderDevice`, `WebGL2Device`, `MockRenderDevice`), `Renderer`, resources (`VertexBuffer`, `IndexBuffer`, `Geometry`, `Texture`, `Sampler`, `TextureBinding`), shaders (`ShaderLibrary`, `ShaderModule`, `createDefaultShaderLibrary`, `SHADER_CHUNKS`, `A3D_AUTHOR_WGSL_CHUNKS`, `PortableShaderMaterial`), materials (`Material`, `UnlitMaterial`, `PBRMaterial`), passes (`RenderGraph`, `ForwardPass`, `DepthPass`, `ShadowPass`, `CascadedShadowMaps`, `ToneMappingPass`, `BloomPass`, `FXAAPass`), lighting (`LightCollector`), particles (`ParticleSystem`, `GPUParticleBackend`), compute (`ComputePipeline`), path tracing settings (`createPathTracerConfig`, with `sampler: "random"` (default) or `"sobol"`), quality (`RuntimeQualityGovernor`, `RUNTIME_QUALITY_LADDER`), animation rendering (`createAnimationRenderPreset`, `applyAnimationRenderPreset`) |
| `@aura3d/rendering/webgpu` | `WebGPUDevice` and WebGPU pipelines: deferred, visibility buffer, meshlets, GPU sort, Gaussian splat sort, WebGPU bloom, TAA and post stages |
| `@aura3d/rendering/production-runtime` | The production frame graph and passes (opaque, depth prepass, contact shadows, DOF, colour grading, FXAA, bloom), PMREM, physical PBR material, light manager |
| `@aura3d/rendering/world` | Water, ocean, sky, clouds, vegetation, terrain, weather, city and space systems behind `world.*` and `sky.*` |
| `@aura3d/rendering/lighting` | Lightmap and probe baking, voxel indirect lighting (also published as `@aura3d/engine/lighting`) |
| `@aura3d/rendering/shader-graph` | Shader-graph document types and errors |
| `@aura3d/rendering/volumetrics` | Gaussian splat and scalar volume renderers |
| `@aura3d/rendering/reflection-surfaces` | Planar mirror, glass and water surfaces (`createReflectionSurface`, live when given a renderer) and the SSR pass |
| `@aura3d/rendering/extension-scalar-atlas` | Scalar atlas shared by renderer extensions |
| `@aura3d/rendering/wireframe-edges`, `@aura3d/rendering/procedural-soundscape`, `@aura3d/rendering/engine-shaders`, `@aura3d/rendering/neural-pbr-compression` | Small modules the engine and CLI import without the whole barrel |
| `@aura3d/rendering/asset-runtime` | The geometry, material and texture modules `@aura3d/assets` needs, without the rest of the renderer. The same classes as the root entry |
| `@aura3d/rendering/contracts`, `@aura3d/rendering/lanes`, `@aura3d/rendering/reference` | Shared contract types, engine integration lanes, and reference post passes used by tests |

## Using the renderer without the engine

`@aura3d/engine` decides which renderer features to load. An app on `@aura3d/rendering` alone asks for them:

- **Physical materials** (clearcoat, sheen, transmission, specular and the rest): pass flags to `Renderer.create()`. The code
  for them is a separate chunk of about 59 KB gzip that is fetched only then, or when `createGLTFRenderResources()` from
  `@aura3d/assets` meets a file that uses one. Transmission has a flag of its own because it captures the scene behind the
  surface. With `new Renderer(...)`, await `ensureMaterialLobes()` yourself first.

  ```ts
  import { Renderer } from "@aura3d/rendering";
  import { createTrustedQrFlags } from "@aura3d/rendering/contracts";

  const qrFlags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_MATERIALS: true, A3D_QR_MATERIALS_TRANSMISSION: true });
  const renderer = await Renderer.create({ backend: "mock", width: 320, height: 180, qrFlags });
  renderer.dispose();
  ```

- **A sky in reflection probes**: await `prepareProbeSky()` before the first `renderProbeFace(..., { sky })`.

Do not await these at the top level of a module: a production bundle can deadlock there. Call them from a function.

## Example: a device and a portable material

`createRenderDevice` loads the backend you ask for. A host that already owns a WebGL2 context can lend it; dispose the
device before the host reuses the context.

```ts
import { createRenderDevice, createDefaultShaderLibrary, PortableShaderMaterial } from "@aura3d/rendering";

export async function borrowDevice(context: WebGL2RenderingContext) {
  return createRenderDevice({ backend: "webgl2", canvas: context.canvas, context });
}

export function pulseMaterial() {
  const shaderLibrary = createDefaultShaderLibrary();
  return new PortableShaderMaterial({
    shaderLibrary,
    name: "pulse",
    sources: {
      glsl: {
        vertex: "#version 300 es\nlayout(location=0) in vec3 a_position;\nuniform mat4 u_modelViewProjection;\nvoid main(){gl_Position=u_modelViewProjection*vec4(a_position,1.0);}",
        fragment: "#version 300 es\nprecision highp float;\nuniform vec3 u_color;\nout vec4 outColor;\nvoid main(){outColor=vec4(u_color,1.0);}"
      },
      wgsl: {
        vertex: "/* @aura3d-bindings */\n@vertex fn vs_main(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{ return aura.u_modelViewProjection*vec4<f32>(p,1.0); }",
        fragment: "/* @aura3d-bindings */\n@fragment fn fs_main()->@location(0) vec4<f32>{ return vec4<f32>(aura.u_color,1.0); }"
      }
    },
    uniforms: [{ name: "u_color", kind: "vec3", value: [0.2, 0.7, 1] }]
  });
}
```

For WebGPU, pass `backend: "webgpu"` with `requireNativeRendering: true`, and list required adapter features in
`webgpuRequiredFeatures`. A borrowed WebGL2 context is invalid on that path.

## Guides

- [Rendering guide](../../docs/rendering/README.md): every engine-level look, material, light, effect and world system.
- [Portable custom materials](../../docs/rendering/portable-custom-materials.md): paired GLSL/WGSL materials, bindings, diagnostics, hot reload.
- [Renderer lifecycle](../../docs/rendering/renderer-lifecycle.md): ownership, disposal and context loss.
- [Weighted transparency](../../docs/rendering/native-transparency.md).
- [Runtime quality governor](../../docs/api/quality-governor.md).
- [Extension points](../../docs/architecture/extension-points.md): the supported low-level extension contract. `renderer.device` is a readonly escape hatch; the renderer owns and disposes it.

## Verification

Unit tests live in `tests/unit/rendering/`; browser pixel tests run remotely (`tools/remote-acr/run.sh`). Renderer
claims follow [rendering proof required](../../docs/agents/rendering-proof-required.md).
