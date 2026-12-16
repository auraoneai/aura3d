# Third-Party Notices

Aura3D incorporates procedural graphics algorithms and surface microstructure
techniques adapted from the following MIT-licensed open-source works.

## GLSL Studies (`gokayfem/glsl-studies`)

Procedural surface microstructure generators in
`packages/rendering/src/ProceduralMicrostructureTextures.ts` and TSL solid nodes
in `packages/engine/src/agent-api/nodes/proceduralStudies.ts` (metallic
car-paint micro-flakes, forged layered Damascus steel, galvanized zinc spangle,
concentric lathe-turned radial brushed metal, anodized titanium interference
finish, industrial powder-coat orange peel, sand-cast iron stipple, pebbled
tooled leather, asphalt aggregate, copper verdigris oxidation runoff, precious
opal play-of-color, and raindrop pond ripples) are adapted from MIT-licensed
studies in [gokayfem/glsl-studies](https://github.com/gokayfem/glsl-studies).

```text
MIT License

Copyright (c) gokayfem (glsl-studies contributors)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Upstream Mathematical Primitives Cited by `glsl-studies`

- **David Hoskins — Hash without Sine** (MIT, 2014): Hash constants and structure
  referenced in toroidal procedural noise utilities.
- **Inigo Quilez — Voronoi Edges & Smooth Distance Blends** (MIT, 2013): Nearest
  and second-nearest Voronoi cell edge distance formulation used in metallic
  platelet, zinc spangle, leather grain, and stone aggregate generators.

## Sierra Water (`rehan/sierra-water` / Patch.gg)

Physical water spectrum, mipmapped spectral slope atlas, Voronoi bubble-edge
surface atlas, two-way Beer-Lambert clear-water optics, Jacobian receiver-space
optical focusing caustics, CPU dominant-mode buoyancy probe, and interactive
Kelvin wake / ripple algorithms in
`packages/rendering/src/world/water/SierraWaterSpectrum.ts`,
`packages/rendering/src/world/water/WaterWakeField.ts`,
`packages/rendering/src/world/water/shaders/water.ts`,
`packages/rendering/src/world/water/shaders/waterRadiance.ts`, and
`packages/rendering/src/world/water/WaterMaterial.ts` are adapted from the
MIT-licensed [rehan/sierra-water](https://patch.gg/rehan/sierra-water) project.

```text
MIT License

Copyright (c) 2026 Rehan and Sierra Water contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Patch.gg & Open-Source Visual Systems (Aura3D 6.3.0)

Aura3D 6.3.0 incorporates dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) algorithms
adapted from the following verified MIT and CC0-1.0 open-source projects:

- **`patch/fire`** (`https://git.patch.gg/patch/fire.git`) — MIT License, Copyright (c) 2026 Patch. Adapted for 3D volumetric raymarched flame & smoke SDF (`packages/rendering/src/vfx/VolumetricFireShader.ts`, `effects.fire`).
- **`patch/stylised-sky`** (`https://git.patch.gg/patch/stylised-sky.git`) & **`SkyeShark/Eanpa-Sky`** (`https://github.com/SkyeShark/Eanpa-Sky`) — MIT License, Copyright (c) 2026 Patch & SkyeShark. Adapted for zero-asset 24-hour painted cumulus sky & analytical ground cloud shadows (`packages/rendering/src/atmosphere/StylisedSkyShader.ts`, `sky.stylised`).
- **`pmndrs/sky`** (`https://github.com/pmndrs/sky`), **`takram-design-engineering/three-geospatial`** (`https://github.com/takram-design-engineering/three-geospatial`), **`nagoya0/webgpu-skyscape`** (`https://github.com/nagoya0/webgpu-skyscape`), **`patch/clouds`** (`https://patch.gg/patch/clouds`), and **`CK42BB/procedural-clouds-threejs`** (`https://github.com/CK42BB/procedural-clouds-threejs`) — MIT License. Adapted for Hillaire EGSR 2020 multi-scattering sky atmosphere and 3D raymarched volumetric clouds + Beer Shadow Maps (`packages/rendering/src/atmosphere/HillaireAtmosphere.ts`, `VolumetricClouds.ts`, `sky.hillaire`, `world.clouds`).
- **`blendi/touch-grass`**, **`patch/soil-and-grass`**, **`siliconjungle/inkwell-webgpu-grass`**, **`maxliebscher/WeedsJS`**, **`dgreenheck/ez-tree`**, **`patch/forests`**, and **`blendi/terrarium`** — MIT License. Adapted for 200k-blade interactive ground-memory GPU clipmap grass, 7-species procedural tree generation, horizon forest impostors, seeded droplet hydraulic erosion, triplanar rock/snow terrain, and two-curtain waterfalls (`packages/rendering/src/world/vegetation/InteractiveGrassField.ts`, `ProceduralTreeGenerator.ts`, `packages/rendering/src/world/terrain/HydraulicErosion.ts`, `world.interactiveGrass`, `world.tree`, `world.forest`, `world.waterfall`, `world.erodeHeightfield`).
- **`blendi/inkwave` / `DevFrancois/inkwave`**, **`Noniv/snowflow_demo`**, and **`patch/car`** — MIT License. Adapted for C² cubic B-spline wet-paint meniscus & 24-slot GPU ripples, toroidal zero-copy deformable snow/sand/mud tracks, and multi-surface ring-buffer tire skidmark ribbons (`packages/rendering/src/world/trails/GroundTrailField.ts`, `world.paintSurface`, `world.groundTrail`, `effects.tireTrails`).
- **`blendi/painted-valley`**, **`blendi/oil-paint`**, **`blendi/watercolour`**, **`blendi/quarantine`** (`src/lens.js`), **`blendi/meadow-blade`** (`src/render/retro.ts`), **`w1379/Edinburgh-Through-the-Lens`** (`MIT` code), **`EddizEge/nightshift`**, **`Leonxlnx/Strada`**, **`crossps/tornado-3js`**, and **`ektogamat/lensflare-threejs-vanilla`** (CC0-1.0) — MIT / CC0-1.0. Adapted for world-pinned stylized looks, optical bodycam, 360p 4×4 Bayer retro dither, 35mm film stock, shift-lens projection, wet urban pavement/puddles, wet automotive rain beads/wiper glass/prism lenses, architectural runoff weathering & parallax interior windows, and anamorphic lens flare + Karis bloom (`packages/rendering/src/post/StylizedLooksShaders.ts`, `AnamorphicLensFlare.ts`, `packages/rendering/src/materials/WetUrbanShaders.ts`).
- **`norio/three-gtvbao`** (MIT) & **`andrewslabmd/n8ao-webgpu`** (CC0-1.0) — Adapted for 32-bit horizon sector GT-VBAO and bilateral spatial AO denoise (`packages/rendering/src/post/VisibilityBitmaskAO.ts`, `effects.ambientOcclusion`).
- **`pmndrs/gi`** & **`0beqz/realism-effects`** — MIT License. Adapted for WebGPU `DDGIVolume` 3D octahedral irradiance/Chebyshev probe GI and universal SSGI fallback (`packages/rendering/src/lighting/DiffuseGI.ts`, `effects.globalIllumination`).
- **`bandinopla/three-simplecloth`**, **`sparklecatta-lang/XSXB-Slash`**, **`majidmanzarpour/threejs-game-skills`**, **`patch/elements` / `IanCadle/ultra-elements`**, **`sbobyn/three-avbd`**, **`blendi/slice-anything`**, and **`dgreenheck/threejs-particle-fluids`** — MIT License. Adapted for Verlet/XPBD GPU cloth, swept 3D blade slash ribbons, depth-soft & 8 elemental spell shaders, 3D AVBD breakable structural destruction, exact solid mesh plane slicing, and spatial-hash PBF particle fluids (`packages/rendering/src/vfx/ClothAndSlashVfx.ts`, `packages/physics/src/destruction/AvbdDestruction.ts`, `packages/physics/src/fluids/PbfParticleFluids.ts`).
