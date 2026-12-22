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

## Next-Gen Visual, Shader, Physics, World & Directing Systems (Aura3D 6.5.0 — 18 Core Packages)

Aura3D 6.5.0 incorporates native dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00)
algorithms adapted exclusively from verified OSI-permissive open-source works
(`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `CC0-1.0`, `Unlicense`,
and `Public Domain`). For split-license repositories noted below, only
MIT-licensed shader math/code is adapted — zero third-party binary art, models,
textures, or audio assets are copied.

- **Temporal/Spatial Upscaling & Real-Time Denoising (Package 1):** **`pmndrs/upscaler`** (`https://github.com/pmndrs/upscaler`, MIT), **`mrdoob/three.js`** (`TAAUNode`, `FSR1Node`, `https://github.com/mrdoob/three.js`, MIT), **`SnapdragonGameStudios/snapdragon-gsr`** (`https://github.com/SnapdragonGameStudios/snapdragon-gsr`, BSD-3-Clause), and **`pmndrs/denoiser`** (`https://github.com/pmndrs/denoiser`, MIT) — adapted for FSR3/TAAU/FSR1/SGSR upscaling, dynamic-scale control, and AMD FidelityFX / Intel OIDN fp16 denoising (`packages/rendering/src/post/TemporalUpscaler.ts`, `packages/rendering/src/post/RealTimeDenoiser.ts`, `renderer.upscaler`, `effects.ffxDenoise`).
- **Neural PBR Texture Compression `AF-NTC` (Package 2):** **`wrong-nebula/afntc`** (`https://github.com/wrong-nebula/afntc`, MIT) — adapted for register-resident WebGPU `shader-f16` 5-channel neural PBR texture compression and `.afntc` container encoding/decoding (`packages/rendering/src/materials/NeuralPbrCompression.ts`, `packages/aura3d-cli/src/commands/compressAfntc.ts`, `material.neuralPBR`).
- **Next-Gen Lighting Quartet (Package 3):** **`playcanvas/engine`** (`ltc.js`, `world-clusters.js`, `https://github.com/playcanvas/engine`, MIT), **`Unity-Technologies/VolumetricLighting`** (`https://github.com/Unity-Technologies/VolumetricLighting`, MIT), **`Hoodgail/three-voxel-reflections`** (`https://github.com/Hoodgail/three-voxel-reflections`, MIT), **`Hoodgail/three-gpu-baker`** (`https://github.com/Hoodgail/three-gpu-baker`, MIT), **`turanszkij/WickedEngine`** (`https://github.com/turanszkij/WickedEngine`, MIT), **`wizgrav/cl2`** (`https://github.com/wizgrav/cl2`, MIT), and **`Orillusion/orillusion`** (`https://github.com/Orillusion/orillusion`, MIT) — adapted for analytic Heitz LTC rect/tube/disc/sphere area lights, camera-independent 6-cone voxel radiance reflections, real-time multi-bounce radiance cache & SH9 lightmap baking, wavefront screen-space contact shadows, and dual WebGPU/WebGL2 clustered lighting (`packages/rendering/src/lighting/LtcAreaLights.ts`, `RectIntegration.ts`, `VoxelConeReflections.ts`, `WavefrontContactShadows.ts`, `ClusteredLightGrid.ts`, `lights.area`, `lights.fromEnvironment`, `effects.voxelReflections`, `lighting.radianceCache`, `lighting.bakeLightMap`, `shadows.contact`, `lighting.clustered`).
- **GPU Screen-Space & Clustered Decals + UV Mesh Painting (Package 4):** **`ColinLeung-NiloCat/UnityURPUnlitScreenSpaceDecalShader`** (`https://github.com/ColinLeung-NiloCat/UnityURPUnlitScreenSpaceDecalShader`, MIT), **`diharaw/deferred-decals`** (`https://github.com/diharaw/deferred-decals`, MIT), **`bevyengine/bevy`** (`decal/clustered.wesl`, `https://github.com/bevyengine/bevy`, MIT / Apache-2.0), **`marcofugaro/three-projected-material`** (`https://github.com/marcofugaro/three-projected-material`, MIT), and **`gkjohnson/three-mesh-bvh`** (`https://github.com/gkjohnson/three-mesh-bvh`, MIT) — adapted for instanced OBB depth-reconstructed PBR decals, Forward+ WGSL clustered decal binning, and BVH-accelerated O(1) UV-space mesh painting (`packages/rendering/src/vfx/GpuDecalSystem.ts`, `packages/rendering/src/vfx/UvMeshPaint.ts`, `effects.decal`, `decals.gpuPool`, `effects.meshPaint`).
- **Character Realism Quartet & Procedural Animation / IK Suite (Package 5):**
  - **`GarrettGunnell/Shell-Texturing`** (`https://github.com/GarrettGunnell/Shell-Texturing`, MIT), **`Sorumi/UnityFurShader`** (`https://github.com/Sorumi/UnityFurShader`, Apache-2.0), **`GPUOpen-Effects/TressFX`** (`https://github.com/GPUOpen-Effects/TressFX`, MIT), **`creategamecharacters/threejs-hair-shader`** (`https://github.com/creategamecharacters/threejs-hair-shader`, MIT), **`blackears/godot_eyeball_shader`** (`https://github.com/blackears/godot_eyeball_shader`, MIT), **`zulubo/EyeShader`** (`https://github.com/zulubo/EyeShader`, MIT), **`google/filament`** (`subsurface`, `cloth`, `https://github.com/google/filament`, Apache-2.0), and **`iryoku/separable-sss`** (`https://github.com/iryoku/separable-sss`, BSD-2-Clause — Uses Separable SSS. Copyright (C) 2011 by Jorge Jimenez and Diego Gutierrez.) — adapted for multi-layer GPU shell fur, Kajiya-Kay dual-lobe hair, procedural Voronoi parallax eyeballs, single-pass & separable SSS, and Charlie microfiber velvet (`packages/rendering/src/materials/CharacterRealismShaders.ts`, `material.furShells`, `material.hairKajiyaKay`, `material.realisticEye`, `material.subsurface`, `effects.separableSSS`, `material.velvet`).
  - **`sketchpunklabs/ossos`** (`https://github.com/sketchpunklabs/ossos`, MIT), **`PabloMesquida/three-procedural-locomotion`** (`https://github.com/PabloMesquida/three-procedural-locomotion`, MIT), **`gkjohnson/closed-chain-ik-js`** (`https://github.com/gkjohnson/closed-chain-ik-js`, Apache-2.0), **`pixiv/three-vrm`** (`springbone`, `https://github.com/pixiv/three-vrm`, MIT), **`majidmanzarpour/threejs-procedural-spider`** (`https://github.com/majidmanzarpour/threejs-procedural-spider`, MIT), and **`ashleve/ActiveRagdoll`** (`https://github.com/ashleve/ActiveRagdoll`, MIT) — adapted for FABRIK/CCD/closed-chain DLS IK, terrain foot-locking, VRM 1.0 SpringBones, zero-clip creature gaits, multi-mode transform locomotion, and PD-motor active ragdolls (`packages/animation/src/ProceduralIkRig.ts`, `TerrainFootLock.ts`, `VrmSpringBoneSystem.ts`, `ProceduralCreatureGait.ts`, `ActiveRagdollDriver.ts`, `animation.ik`, `animation.footLock`, `animation.springBones`, `animation.proceduralGait`, `animation.activeRagdoll`, `animation.transformLocomotion`).
- **Shader Studies Wave 2 — Stochastic Hex-Tiling, Silhouette POM, 3D TSL Solids & Refractive Optics (Package 6):** **`AcademySoftwareFoundation/MaterialX`** (`mx_hextiledimage`, `https://github.com/AcademySoftwareFoundation/MaterialX`, Apache-2.0), **`crapthings/tsl-hex-tiling`** (`https://github.com/crapthings/tsl-hex-tiling`, MIT), **`SkyeShark/threejs-silhouette-pom`** (`https://github.com/SkyeShark/threejs-silhouette-pom`, MIT), **`owenyuwono/apate`** (`https://github.com/owenyuwono/apate`, MIT), **`boytchev/tsl-textures`** (`https://github.com/boytchev/tsl-textures`, MIT), **`RodZill4/material-maker`** (`https://github.com/RodZill4/material-maker`, MIT), **`gokayfem/glsl-studies`** (`electronics/`, `thermal/`, `wear/`, `ceramics/`, `minerals/`, `ice/`, `textiles/`, `urban/`, `https://github.com/gokayfem/glsl-studies`, MIT), **`pmndrs/drei`** (`https://github.com/pmndrs/drei`, MIT), **`MaximeHeckel/blog.maximeheckel.com`** (`https://github.com/MaximeHeckel/blog.maximeheckel.com`, MIT), **`CJT-Jackton/URP-Iridescence-Example`** (`https://github.com/CJT-Jackton/URP-Iridescence-Example`, CC0-1.0), and **`KhronosGroup/glTF-Sample-Renderer`** (`https://github.com/KhronosGroup/glTF-Sample-Renderer`, Apache-2.0) — adapted for 3-tap stochastic hex-tiling, Silhouette POM, 3D solid TSL materials, 15 composable wear masks, Wave-2 study packs, BVH dispersive gemstones, Belcour-Barla Airy thin-film soap bubbles, parallax ice crystal, lava crust, bioluminescent, and slime gel (`packages/rendering/src/materials/HexTilingAndSpom.ts`, `ProceduralStudiesWave2.ts`, `RefractiveOpticsShaders.ts`, `material.hexTile`, `material.silhouetteRelief`, `material.wearLayer`, `material.study`, `material.gemstone`, `material.soapBubble`, `material.iceCrystal`, `material.lavaCrust`, `material.bioluminescent`, `material.slimeGel`).
- **Dynamic Weather, Roof-Occluded Rain, Snow, Branching Lightning & Aeolian Worlds (Package 7):** **`ektogamat/threejs-conference`** (`https://github.com/ektogamat/threejs-conference`, MIT), **`SardineFish/raindrop-fx`** (`https://github.com/SardineFish/raindrop-fx`, MIT), **`Noniv/snowflow_demo`** (`https://github.com/Noniv/snowflow_demo`, MIT), **`SahilK-027/Elemental-Serenity`** (`https://github.com/SahilK-027/Elemental-Serenity`, MIT), **`Token-Gremlin/natural-disasters`** (`https://github.com/Token-Gremlin/natural-disasters`, MIT), **`SahilK-027/Lightning-VFX`** (`https://github.com/SahilK-027/Lightning-VFX`, MIT), **`pmndrs/three-stdlib`** (`https://github.com/pmndrs/three-stdlib`, MIT), **`siliconjungle/inkwell-webgpu-sand`** (`https://github.com/siliconjungle/inkwell-webgpu-sand`, MIT), and **`siliconjungle/inkwell-webgpu-flowers`** (`https://github.com/siliconjungle/inkwell-webgpu-flowers`, MIT) — adapted for roof-occluded GPU rain, sliding/merging lens raindrop refraction, snow accumulation & 4-season morph, branching lightning, volumetric tornadoes, heat haze, bufferless aeolian sand/snow surfaces, and compute-culled flower meadows (`packages/rendering/src/world/weather/OccludedRainAndLens.ts`, `SnowAccumulationField.ts`, `BranchingLightning.ts`, `AeolianSandAndFlowers.ts`, `weather.rain`, `effects.lensRain`, `world.snowCover`, `effects.lightning`, `effects.tornado`, `effects.heatHaze`, `world.aeolianSurface`, `world.flowerMeadow`).
- **Underwater Biome, Multi-Cascade GPU FFT Open Ocean & Stylized Water (Package 8):** **`Noniv/abyssal-garden`** (`https://github.com/Noniv/abyssal-garden`, MIT), **`dgreenheck/tidewater`** (`https://github.com/dgreenheck/tidewater`, MIT), **`IanCadle/Ultra-Water`** (`https://github.com/IanCadle/Ultra-Water`, MIT), **`Noniv/web-ocean`** (`https://github.com/Noniv/web-ocean`, MIT), **`kanaworksai-hue/minamo`** (`https://github.com/kanaworksai-hue/minamo`, MIT), **`jeantimex/webgpu-water`** (`https://github.com/jeantimex/webgpu-water`, MIT), and **`norio/three-stylized-water`** (`https://github.com/norio/three-stylized-water`, MIT) — adapted for Beer-Lambert underwater optics, wave-broken Snell's window, split-waterline lens meniscus, Stockham IFFT ocean cascades, plunging shore breakers, interactive wave-equation tank, buoyant dive camera, and stylized water (`packages/rendering/src/world/water/UnderwaterBiome.ts`, `OceanFftCompute.ts`, `StylizedWaterShader.ts`, `world.underwater`, `effects.underwater`, `world.water`, `camera.buoyant`).
- **Living Worlds — Spatial-Hash Boids, Leaves/Fireflies, VAT Crowds & 144-View Universal Impostors (Package 9):** **`jtsorlinis/BoidsWebGPU`** (`https://github.com/jtsorlinis/BoidsWebGPU`, MIT), **`software-mansion/TypeGPU`** (`https://github.com/software-mansion/TypeGPU`, MIT), **`webgpu/webgpu-samples`** (`https://github.com/webgpu/webgpu-samples`, BSD-3-Clause), **`thebenezer/threejs-fireflies`** (`https://github.com/thebenezer/threejs-fireflies`, MIT), **`sweriko/Horde`** (`https://github.com/sweriko/Horde`, MIT), **`MikeFernandez-Pro/three-vat`** (`https://github.com/MikeFernandez-Pro/three-vat`, MIT), **`SkyeShark/SeedThree`** (`https://github.com/SkyeShark/SeedThree`, MIT), **`agargaro/octahedral-impostor`** (`https://github.com/agargaro/octahedral-impostor`, MIT), and **`agargaro/instanced-mesh`** (`https://github.com/agargaro/instanced-mesh`, MIT) — adapted for uniform-grid spatial-hash GPU boids, swirling leaves, Kuramoto fireflies, 1-draw VAT & octahedral-impostor crowds, 144-view universal impostors, botanical alpha-cutout leaf sprays, 38 tree species, living tree physics, and understory foliage (`packages/rendering/src/world/living/GpuBoidsFlock.ts`, `GpuCrowdVatImpostor.ts`, `UniversalOctahedralImpostor.ts`, `packages/rendering/src/world/vegetation/ProceduralTreeGenerator.ts`, `world.flock`, `world.leaves`, `world.fireflies`, `world.crowd`, `lod.octahedralImpostor`, `world.tree`, `world.understory`, `world.foliageRustle`).
- **Signature Game VFX, Audio-Reactive Drivers, NPR Looks, Film Post & 1-Draw GPU Text (Package 10):** **`mustache-dev/Three-VFX`** (`https://github.com/mustache-dev/Three-VFX`, MIT), **`Alchemist0823/three.quarks`** (`https://github.com/Alchemist0823/three.quarks`, MIT), **`meyda/meyda`** (`https://github.com/meyda/meyda`, MIT), **`kevinraymond/fosfora`** (`https://github.com/kevinraymond/fosfora`, Apache-2.0), **`AdultLink/HoloShield`** (`https://github.com/AdultLink/HoloShield`, MIT), **`AdultLink/VerticalDissolve`** (`https://github.com/AdultLink/VerticalDissolve`, MIT), **`jeromeetienne/threex.laser`** (`https://github.com/jeromeetienne/threex.laser`, MIT), **`verekia/tslfx`** (`https://github.com/verekia/tslfx`, MIT), **`patch-gg/pixelfx`** (`https://github.com/patch-gg/pixelfx`, MIT), **`GarrettGunnell/Post-Processing`** (`https://github.com/GarrettGunnell/Post-Processing`, MIT), **`ColinLeung-NiloCat/UnityURPToonLitShaderExample`** (`https://github.com/ColinLeung-NiloCat/UnityURPToonLitShaderExample`, MIT), **`iamtechartist/pixel-art-lightning-farm`** (`https://github.com/iamtechartist/pixel-art-lightning-farm`, MIT), **`daniel-ilett/ps1-affine-shader`** (`https://github.com/daniel-ilett/ps1-affine-shader`, MIT), **`gingerbeardman/webgl-crt-shader`** (`https://github.com/gingerbeardman/webgl-crt-shader`, MIT), **`tbpfs/shan-hai-scroll-3d`** (`https://github.com/tbpfs/shan-hai-scroll-3d`, MIT), **`google/filament`** (`dof/`, Apache-2.0), **`marc-gronenberg/Marcs-Film-Emulator`** (`https://github.com/marc-gronenberg/Marcs-Film-Emulator`, MIT), **`Makio64/ultra-text`** (`https://github.com/Makio64/ultra-text`, MIT), and **`pmndrs/glyph`** (`https://github.com/pmndrs/glyph`, MIT) — adapted for depth-colliding GPU compute particles, Web Audio FFT/beat drivers, hex force-fields, burn dissolve, volumetric lasers, 244 pixel VFX, Moebius/halftone/Sumi-e/cel/impasto/PS1/CRT NPR looks, physical bokeh DoF, film halation, and 1-draw Slug/MSDF GPU 3D text (`packages/rendering/src/vfx/GpuComputeParticles.ts`, `EnergyCombatVfx.ts`, `AudioReactiveDriver.ts`, `PixelVfxCatalog.ts`, `packages/rendering/src/post/NprStylizedLooks.ts`, `OpticalFilmPost.ts`, `packages/rendering/src/text/GpuSlugMsdfText.ts`).
- **3D Gaussian Splatting & SDF Pixel-Splat Dioramas (Package 11):** **`sparkjsdev/radix`** (`https://github.com/sparkjsdev/radix`, MIT), **`sparkjsdev/spark`** (`https://github.com/sparkjsdev/spark`, MIT), **`siliconjungle/shapeshift-labs-ink-studio`** (`https://github.com/siliconjungle/shapeshift-labs-ink-studio`, MIT), and **`patch-gg/pixel-splats`** (`https://github.com/patch-gg/pixel-splats`, Apache-2.0) — adapted for single-draw GPU radix-sorted `.spz`/`.ply`/`.rad`/`.rdx` Gaussian splats with PBR depth compositing and SDF octree pixel-art splat dioramas (`packages/rendering/src/splats/GaussianSplatEngine.ts`, `SdfPixelSplatDiorama.ts`, `splats.load`, `splats.sdfPixelDiorama`).
- **Neural Multigrid Deformables, MLS-MPM Continuum & GPU AVBD Physics (Package 12):** **`wrong-nebula/tinyNeDO`** (`https://github.com/wrong-nebula/tinyNeDO`, Apache-2.0), **`holtsetio/flow`** (`https://github.com/holtsetio/flow`, MIT), **`holtsetio/softbodies`** (`https://github.com/holtsetio/softbodies`, MIT), **`holtsetio/aurelia`** (`https://github.com/holtsetio/aurelia`, MIT), and **`jure/webphysics`** (`https://github.com/jure/webphysics`, MIT) — adapted for FP16 WebGPU multigrid deformables (Cosserat hair, tearing cloth, softbodies, Mesh-to-SDF), 100k-particle MLS-MPM continuum, and GPU-compute graph-colored AVBD (`packages/physics/src/gpu/NeuralDeformables.ts`, `MlsMpmContinuum.ts`, `GpuAvbdSolver.ts`, `physics.deformable`, `physics.mpm`, `physics.destructible`).
- **Voxel Destruction, Voronoi Shatter, WebGPU Marching Cubes & XPBD Ropes (Package 13):** **`sbobyn/three-voxel-destruction`** (`https://github.com/sbobyn/three-voxel-destruction`, MIT), **`dgreenheck/three-pinata`** (`https://github.com/dgreenheck/three-pinata`, MIT per `lib/LICENSE`), **`Twinklebear/webgpu-marching-cubes`** (`https://github.com/Twinklebear/webgpu-marching-cubes`, MIT), **`markeasting/THREE-XPBD`** (`https://github.com/markeasting/THREE-XPBD`, MIT), and **`iamtechartist/stained-glass-game-vfx`** (`https://github.com/iamtechartist/stained-glass-game-vfx`, MIT) — adapted for flood-fill voxel chunk destruction, watertight Voronoi fracturing, Blelloch-scan WebGPU Marching Cubes metaballs/SDF volumes, XPBD ropes/chains, and shatter-reform VFX (`packages/physics/src/destruction/VoxelAvbdDestruction.ts`, `VoronoiShatter.ts`, `XpbdRopePhysics.ts`, `packages/rendering/src/world/sdf/WebGpuMarchingCubes.ts`, `world.voxelDestructible`, `physics.shatter`, `world.metaballs`, `world.sdfVolume`, `physics.rope`, `effects.shatterReform`).
- **Sparse OpenVDB Volumes & Compute Froxel Fog (Package 14):** **`mjurczyk/openvdb`** (`https://github.com/mjurczyk/openvdb`, MIT), **`bevyengine/bevy`** (`volumetric_fog.wesl`, MIT / Apache-2.0), and **`diharaw/volumetric-fog`** (`https://github.com/diharaw/volumetric-fog`, MIT) — adapted for sparse `.vdb`/`.wvdb` blackbody volume raymarching, streaming `.abc`/`.webabc` mesh caches, and WebGPU `160×90×64` compute froxel volumetric fog (`packages/rendering/src/vfx/OpenVdbVolume.ts`, `FroxelFogVolumes.ts`, `effects.vdbVolume`, `effects.fogVolume`, `world.meshCache`).
- **Parallax Interior Rooms, Procedural Cities/Roads/OSM & Neon Signage (Package 15):** **`codedgar/three-fenestra`** (`https://github.com/codedgar/three-fenestra`, MIT), **`hxtnv/citygen`** (`https://github.com/hxtnv/citygen`, MIT), **`TheDuckCow/godot-road-generator`** (`https://github.com/TheDuckCow/godot-road-generator`, MIT), **`mrdoob/slop-newyork`** (`https://github.com/mrdoob/slop-newyork`, MIT), **`billpwchan/neon-zenith`** (`https://github.com/billpwchan/neon-zenith`, MIT code/shader math only; zero art/assets copied), **`AdultLink/TexturePanner`** (`https://github.com/AdultLink/TexturePanner`, MIT), and **`marian42/wavefunctioncollapse`** (`https://github.com/marian42/wavefunctioncollapse`, MIT) — adapted for 1-quad parallax interior rooms, deterministic WFC cities, banked spline highways, binary OSM cities, and neon/LED signage (`packages/rendering/src/world/urban/ParallaxInteriorRoom.ts`, `ProceduralCityAndRoads.ts`, `OsmCityLoader.ts`, `NeonAndLedSignage.ts`, `material.parallaxRoom`, `world.city`, `world.roadSpline`, `world.osmCity`, `prefabs.neonSign`, `material.ledBillboard`).
- **Space, Planetary Scattering, Black Holes, Aurora, Nebulae & Floating Origin (Package 16):** **`ebruneton/precomputed_atmospheric_scattering`** (`https://github.com/ebruneton/precomputed_atmospheric_scattering`, BSD-3-Clause), **`ebruneton/black_hole_shader`** (`https://github.com/ebruneton/black_hole_shader`, BSD-3-Clause), **`dgreenheck/webgpu-black-hole`** (`https://github.com/dgreenheck/webgpu-black-hole`, MIT), **`dgreenheck/webgpu-galaxy`** (`https://github.com/dgreenheck/webgpu-galaxy`, MIT), **`Andicraft/UE4-AuroraEffect`** (`https://github.com/Andicraft/UE4-AuroraEffect`, MIT), **`wwwtyro/space-3d`** (`https://github.com/wwwtyro/space-3d`, Unlicense), **`felixpy/tailfin`** (`https://github.com/felixpy/tailfin`, MIT), and **`owenyuwono/demiurge`** (`https://github.com/owenyuwono/demiurge`, MIT) — adapted for Bruneton ground-to-orbit planet atmospheres & rings, O(1) geodesic LUT & Kerr black holes, aurora curtains, volumetric nebulae, warp lines, and floating-origin recentering (`packages/rendering/src/world/space/BrunetonPlanet.ts`, `RelativisticBlackHole.ts`, `AuroraAndNebula.ts`, `FloatingOrigin.ts`, `world.planet`, `world.blackHole`, `sky.aurora`, `sky.nebula`, `effects.warpLines`, `world.floatingOrigin`).
- **WebGPU Path Tracing, Cinemachine Director, Cutaway, Portals, Pacejka Vehicles, Edinburgh Optics & Impact Crumple (Packages 17–18):** **`gkjohnson/three-gpu-pathtracer`** (`https://github.com/gkjohnson/three-gpu-pathtracer`, MIT), **`kanaworksai-hue/hush`** (`https://github.com/kanaworksai-hue/hush`, MIT), **`pmndrs/klipp`** (`https://github.com/pmndrs/klipp`, MIT), **`johnpolacek/three-isometric-cutaway`** (`https://github.com/johnpolacek/three-isometric-cutaway`, MIT), **`blendi/impossible-spaces`** (MIT), **`patch/car`** (MIT), **`w1379/Edinburgh-Through-the-Lens`** (`https://github.com/w1379/Edinburgh-Through-the-Lens`, MIT code/shader math only; zero art/assets copied), and **`lovisdotio/low-sun`** (`https://github.com/lovisdotio/low-sun`, MIT) — adapted for BVH WebGPU progressive path tracing + 1-spp `Hush` denoising, Cinemachine virtual camera director, shadow-safe isometric cutaway, recursive oblique-frustum portals, Pacejka suspension vehicles, dual-HDRI sky/IBL split + `after-rain-*` & `sunfall-cinema` polarized film print grade + shift-lens projection + 180° shutter blur + chipped paint, and radial-crease math impact crumple (`packages/rendering/src/pathtracing/WebGpuPathTracer.ts`, `packages/engine/src/agent-api/camera/CinemachineDirector.ts`, `IsometricCutaway.ts`, `packages/rendering/src/world/portals/NonEuclideanPortal.ts`, `packages/physics/src/vehicle/PacejkaVehicleKit.ts`, `packages/rendering/src/post/EdinburghOpticsExt.ts`, `packages/rendering/src/vfx/ImpactCrumpleAndSplinters.ts`).

## Unreal-Class Browser Engine Pillars (Aura3D 6.5.0 — 8 UE5 Pillars)

Aura3D 6.5.0 also incorporates eight zero-WASM / WebGPU-first engine pillars
adapted exclusively from verified OSI-permissive open-source works (`MIT`,
`Apache-2.0`, `BSD-3-Clause`, and `Public Domain`):

- **Pillar 1 — Browser Nanite (Virtual Geometry Meshlets, Cluster DAG & Hi-Z):** **`ericflo/webgpu-virtual-mesh`** (`https://github.com/ericflo/webgpu-virtual-mesh`, Apache-2.0), **`IanCadle/Gelatin`** (`https://github.com/IanCadle/Gelatin`, MIT), **`VictorZakharov/threejs-nanites`** (`https://github.com/VictorZakharov/threejs-nanites`, MIT), and **`apekshik/three-nanite`** (`https://github.com/apekshik/three-nanite`, MIT) — adapted for 2-phase Cluster DAG culling (`<= 8` storage buffers/stage), 4-mip LDS Hi-Z occlusion, 4-bucket `drawIndexedIndirect`, meshlet Range streaming, and `WEBGL_multi_draw` WebGL2 fallback (`packages/rendering/src/virtualgeometry/VirtualGeometryMeshlets.ts`, `packages/engine/src/agent-api/nodes/virtualGeometry.ts`, `renderer.virtualGeometry`, `lod.meshlets`).
- **Pillar 2 — Virtual Shadow Maps (Paged VSM, Shadow Atlas & Sparse RT Sun Shadows):** **`increasinglyHuman/poqpoq-sundial`** (`https://github.com/increasinglyHuman/poqpoq-sundial`, MIT), **`IanCadle/Gelatin`** (`vsm.mjs`, MIT), **`lupodevelop/noctil`** (`https://github.com/lupodevelop/noctil`, Apache-2.0), and **`SamG-Coder/iso-rpg-engine`** (`https://github.com/SamG-Coder/iso-rpg-engine`, MIT) — adapted for GPU-driven paged VSM clipmaps, toroidal page caching, quadtree buddy shadow atlases, and edge-only sparse compute RT sun shadows (`packages/rendering/src/shadows/VirtualShadowMaps.ts`, `packages/engine/src/agent-api/nodes/virtualShadows.ts`, `shadows.vsm`, `shadows.atlas`, `shadows.rayTraced`).
- **Pillar 3 — Composable PCG Biome & Spline Graphs:** **`c4rl05/pcg-ts`** (`https://github.com/c4rl05/pcg-ts`, MIT), **`SeloSlav/spline-based-procedural-dirt-road-system`** (`https://github.com/SeloSlav/spline-based-procedural-dirt-road-system`, MIT), **`ThreeNativeHQ/threenative-engine`** (`https://github.com/ThreeNativeHQ/threenative-engine`, MIT), and **`maxliebscher/KonstruktJS`** (`https://github.com/maxliebscher/KonstruktJS`, MIT) — adapted for deterministic hash-keyed PCG DAGs, Field-AST to WGSL compute compilation, incremental `partialCook`, road/river SDF exclusion masks, and terrain-sheared spline bridges/fences (`packages/rendering/src/world/pcg/PcgBiomeGraph.ts`, `packages/engine/src/agent-api/world/pcgWorld.ts`, `world.pcg`).
- **Pillar 4 — Live Browser Viewport Studio & Surgical Code Sync:** **`pun1th01/click-to-source-3d`** (`https://github.com/pun1th01/click-to-source-3d`, MIT), **`redcamel/RedGPUEditor`** (`https://github.com/redcamel/RedGPUEditor`, MIT), **`playcanvas/director`** (`https://github.com/playcanvas/director`, MIT), and **`JDamour/forge-studio`** (`https://github.com/JDamour/forge-studio`, MIT) — adapted for AST source provenance stamping, surgical `.ts` scene-patch writeback, non-destructive scene patches, G-buffer LookDev debug modes, and undoable gizmo/MCP command buses (`packages/engine/src/agent-api/studio/ViewportStudio.ts`, `packages/aura3d-cli/src/commands/studio.ts`, `studio`).
- **Pillar 5 — Motion Matching, Spring Inertialization & ARKit-52 Face Rig:** **`Siroko/kansei`** (`https://github.com/Siroko/kansei`, MIT), **`orangeduck/Motion-Matching`** (`https://github.com/orangeduck/Motion-Matching`, MIT), **`raincrash/likeness`** (`https://github.com/raincrash/likeness`, MIT), **`met4citizen/TalkingHead`** (`https://github.com/met4citizen/TalkingHead`, MIT), and **`nmfisher/blender_livelinkface`** (`https://github.com/nmfisher/blender_livelinkface`, MIT) — adapted for pure-TS zero-WASM 2-level AABB motion matching, Bollo/Holden critically damped spring inertialization, 52-channel ARKit One-Euro smoothing & VRM/Oculus viseme retargeting, and UE5 LiveLinkFace 61-float binary UDP / VMC OSC bridges (`packages/animation/src/MotionMatching.ts`, `packages/animation/src/ArkitFaceRig.ts`, `packages/engine/src/agent-api/nodes/motionMatchingFaceRig.ts`, `animation.motionMatching`, `animation.inertialization`, `animation.faceRig`).
- **Pillar 6 — Pure-TS Recast NavMesh, ORCA Crowds & Game AI:** **`isaac-mason/navcat`** (`https://github.com/isaac-mason/navcat`, MIT), **`davudk/pathfinding-demo`** (`https://github.com/davudk/pathfinding-demo`, MIT), **`Mugen87/yuka`** (`https://github.com/Mugen87/yuka`, MIT), **`eurusik/alife-sdk`** (`https://github.com/eurusik/alife-sdk`, MIT), **`snape/RVO2`** (`https://github.com/snape/RVO2`, Apache-2.0), and **`nikkorn/mistreevous`** (`https://github.com/nikkorn/mistreevous`, MIT) — adapted for pure-TS zero-WASM Recast/Detour NavMesh & BV-tree funneling, exact 2D/3D ORCA crowd avoidance & RTS flow fields, multi-sense vision/hearing perception, EQS tactical cover queries, reactive Behavior Trees, and GOAP planning (`packages/engine/src/agent-api/ai/NavMeshAndCrowds.ts`, `PerceptionAndBrain.ts`, `packages/engine/src/agent-api/nodes/gameAiPack.ts`, `ai.navMesh`, `ai.crowdAgents`, `ai.perception`, `ai.queryEnvironment`, `ai.behaviorTree`, `ai.goap`).
- **Pillar 7 — Raytraced Acoustics & MetaSounds Audio Graph:** **`JustGoscha/omg-audio`** (`https://github.com/JustGoscha/omg-audio`, Apache-2.0), **`ValveSoftware/steam-audio`** (`https://github.com/ValveSoftware/steam-audio`, Apache-2.0), **`VideoGameOutlaw/patchcord`** (`https://github.com/VideoGameOutlaw/patchcord`, MIT), **`GoogleChrome/omnitone`** (`https://github.com/GoogleChrome/omnitone`, Apache-2.0), and **`khoin/DattorroReverbNode`** (`https://github.com/khoin/DattorroReverbNode`, Public Domain) — adapted for budgeted WebGPU WGSL 64-bit carry acoustic ray walks, Kurze-Anderson knife-edge diffraction, retarded-time Doppler, native-browser HRTF extraction, volumetric reverb zones, and cycle-safe single-Worklet MetaSounds DSP graphs (`packages/rendering/src/audio/RaytracedAcoustics.ts`, `MetaSoundsAudioGraph.ts`, `packages/engine/src/agent-api/nodes/acousticsAudioPack.ts`, `audio.acoustics`, `audio.reverbZones`, `audio.graph`).
- **Pillar 8 — Multiplayer Replication, Client Prediction & GGPO Rollback:** **`cBournhonesque/lightyear`** (`https://github.com/cBournhonesque/lightyear`, Apache-2.0 / MIT), **`colyseus/colyseus`** (`https://github.com/colyseus/colyseus`, MIT), **`jnr-rodrigues/tickback`** (`https://github.com/jnr-rodrigues/tickback`, MIT), **`dmotz/trystero`** (`https://github.com/dmotz/trystero`, MIT), **`crashtestbrandt/orbitnet`** (`https://github.com/crashtestbrandt/orbitnet`, MIT / Apache-2.0), **`ErenYeager1836/subtick`** (`https://github.com/ErenYeager1836/subtick`, MIT), and **`Walkerdine/arena-shooter`** (`https://github.com/Walkerdine/arena-shooter`, MIT) — adapted for unreliable WebTransport/WebRTC datagram rooms, flat columnar `Uint8Array` `memcmp` delta rings, O(1) `StateView` interest management, client prediction/reconciliation, GGPO XOR+RLE rollback, Q16.16 determinism, and sub-tick server lag rewind (`packages/engine/src/agent-api/net/MultiplayerReplication.ts`, `packages/engine/src/agent-api/nodes/multiplayerPack.ts`, `net.room`, `net.sync`, `net.predict`).

## OpenJPH (HTJ2K code tables)

The HTJ2K cleanup-pass code tables in `@aura3d/assets` (`HTJ2KTables`) are transcribed as in OpenJPH 0.26.3
(https://github.com/aous72/OpenJPH).

```text
BSD 2-Clause License

Copyright (c) 2019, Aous Naman
Copyright (c) 2019, Kakadu Software Pty Ltd, Australia
Copyright (c) 2019, The University of New South Wales, Sydney, Australia
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Noto Sans (embedded Latin-1 subset)

`@aura3d/assets` embeds a Latin-1 subset of Noto Sans Regular
(https://github.com/notofonts/latin-greek-cyrillic) for 3D text.

```text
Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
