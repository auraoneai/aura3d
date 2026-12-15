# Custom shaders: colour contract, chunks and NaN safety (4.1)

`material.custom({ glsl: { vertex, fragment } })` is the escape hatch for effects the
built-in materials do not cover (sky, water, energy, toon ramps). It has a colour
contract and three failure modes that cost real time on real GPUs. Chunk names and
signatures: `docs/api/glsl-chunks.md`.

## Colour contract

- A custom shader writes **linear light**. The output stage always sRGB-encodes it,
  and the default ACES operator tones it down further, so a hex colour written
  straight to `outColor` comes out greyer than authored (a day sky read grey for
  exactly this reason). Post effects are not the cause: bloom, grade, vignette and
  fxaa leave a custom shader's colour unchanged.
- To show a hex colour as authored: `#include <colorspace_decode>`, wrap the colour
  in `a3dSrgbToLinear`, and set `output: { toneMapping: "none" }` on the app.
  `<colorspace_encode>` provides `a3dLinearToSrgb` for the other direction.
- Any other tone-mapping operator still tone-maps custom colours; tune the exposure
  instead of compensating in the shader.

## Chunks

`#include <a3d_math>`, `<a3d_noise>`, `<a3d_sky>`, `<a3d_fog>`, `<a3d_triplanar>`,
`<a3d_toon>`, `<a3d_shadow>` and `<a3d_ssr>` are tested helpers prefixed `a3d`. Use them instead of
pasting hashes, fbm, sky gradients or fog into every shader. Precedence when names
collide: built-in chunks, then these, then `registerShaderChunk`, then the material's
`patch`. Most chunks are GLSL ES 3.00 only; `<a3d_shadow>`, `<a3d_scene>` and `<a3d_ssr>`
also expand in `material.custom({ wgsl })` for WebGPU twins (`A3D_AUTHOR_WGSL_CHUNKS`).

## Sun shadows

Set `receiveShadow: true` on the `material.custom` spec (or `#include <a3d_shadow>`) and multiply
your lit term by `a3dSunShadowAuto` (arguments: world position, normal): 1 in light, less in the key light's shadow.
It follows the light's `shadow` options like a PBR surface does, and is exactly 1 with no shadow map.

## Screen-space reflections

SSR reads per-pixel roughness from guides the built-in materials write. A custom
reflective surface (road, water, polished floor) should `#include <a3d_ssr>` and call its GLSL
function `a3dWriteSsrMaterial` with the world normal, world position and roughness (optionally metalness and f0);
otherwise a frame with only custom ground falls back to one roughness for the whole
frame (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`) and matte surfaces read wet. On WebGPU
include it in the WGSL twin too (`a3dWriteSsrMaterial`, or `a3dWriteSsrMaterialPbr` with
metalness and F0).

## NaN and Inf safety

Apple GPUs return NaN where a software renderer returns a number. One NaN in a
bright pixel is smeared across the whole frame by bloom, and the page presents black
even though the engine reports hundreds of draw calls.

- `pow` with a base that rounding makes slightly negative, `normalize` of a
  zero vector, `sqrt` of a negative, `acos` outside [-1, 1] and a divide by zero
  are the usual sources. Use `a3dSafeDiv`, `a3dSafeSqrt`, `a3dSafeAcos` and
  `a3dFinite` from `<a3d_math>`.
- The engine now injects a total `pow` into `material.custom` shaders that call
  `pow`, and drops non-finite samples in the output stage and the bloom downsample.
  Treat that as a net, not licence to skip clamps.
- A shader that declares an attribute or uniform it never reads is reported as
  `CUSTOM_ATTRIBUTE_UNUSED` or `CUSTOM_UNIFORM_UNUSED` and still draws.

## Related fixes that change what you see

- Directional shadows with a narrow-fov camera far from the scene (a tennis court at
  fov 15) darkened up to a third of the frame before the 4.1 depth clamp. A game
  that switched shadows off for that reason can switch them back on.
- `instances.mesh` and `batched.mesh` apply texture maps since 4.1; before that a
  textured model drawn through them was white.
- `model()` rejects http(s) URLs and models without a valid `sha256` and provenance:
  the scene then draws nothing. Declare models with `defineModelAssets`.
