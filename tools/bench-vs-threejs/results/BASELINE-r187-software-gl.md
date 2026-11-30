# Aura3D against three.js 0.187.0: BASELINE-r187-software-gl

**Every number here is software WebGL2 (SwiftShader, a CPU rasteriser). None of it is real-GPU evidence: fill cost dominates on a CPU, so the frame-time ratios can be very different on a GPU.**

- Renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`. Browser: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/147.0.7727.15 Safari/537.36`. 64 logical CPUs, shared with other jobs while this ran.
- Aura3D: workspace 5.7.2 (sources, vite alias build), git `cb18033c155358127b43722a94558a6c924c2fa7`. three.js 0.187.0. Vite 7.3.2.
- 640x360, device pixel ratio 1. Frame time is the median of 60 frames after 10 warm-up frames (forest: 12); first frame is the median of 3 cold loads (forest: 1).
- Collected 2026-11-30T14:32:54.826Z; scene parts generated 2026-11-30T14:12:46.616Z to 2026-11-30T14:18:26.697Z. Method: `tools/bench-vs-threejs/METHODOLOGY.md`. Raw data: `BASELINE-r187-software-gl.json`.
- All 24 apps produced a result. Console warnings or errors (other than Chrome's readPixels stall notice, which the harness causes): 0.

## Timing, draw work and memory

`three-msaa` is the equal-work arm for both Aura3D arms (Aura3D renders into 4x multisampled targets). Heap is the used JS heap after a forced collection. Garbage is the median heap growth per frame over the frames in which V8 did not collect. The window column is (heap after the frames minus heap before) / frames, the older method: V8 collects inside the window, so it under-reports heavy allocators and is shown only to compare with older results.

| Scene | Arm | Frame ms (median) | CPU ms | First frame ms | Draw calls | Triangles | Heap MB after GC | Garbage KB / frame | Window KB / frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | `three` | 0.3 | 0.0 | 59.8 | 1 | 12 | 2.58 | 7.6 | 9.7 |
| one cube | `three-msaa` | 0.5 | 0.0 | 58.2 | 1 | 12 | 2.58 | 7.6 | 9.7 |
| one cube | `aura-auto` | 21.9 | 1.1 | 499.5 | 2 | 13 | 16.16 | 266.7 | 36.8 |
| one cube | `aura-production` | 22.9 | 1.3 | 506.7 | 2 | 13 | 16.18 | 266.6 | 25.3 |
| PBR viewer | `three` | 22.8 | 0.2 | 913.6 | 25 | 7,264 | 4.07 | 14.7 | 4.9 |
| PBR viewer | `three-msaa` | 51.8 | 0.2 | 977.7 | 25 | 7,264 | 4.08 | 14.9 | 5.2 |
| PBR viewer | `aura-auto` | 56.9 | 1.7 | 3,214.0 | 27 | 7,266 | 21.61 | 645.6 | 93.7 |
| PBR viewer | `aura-production` | 63.8 | 2.2 | 3,117.9 | 35 | 7,274 | 21.62 | 644.3 | 84.1 |
| forest | `three` | 398.5 | 0.4 | 611.8 | 7 | 1,168,002 | 3.09 | 41.6 | 42.4 |
| forest | `three-msaa` | 452.7 | 0.5 | 663.1 | 7 | 1,168,002 | 3.10 | 41.6 | 42.4 |
| forest | `aura-auto` | 688.4 | 10.9 | 2,695.2 | 287 | 894,121 | 21.69 | 1,097.6 | 175.2 |
| forest | `aura-production` | 700.7 | 10.5 | 2,610.4 | 287 | 894,121 | 21.69 | 1,161.0 | 136.4 |
| skinned character | `three` | 5.0 | 0.1 | 292.1 | 5 | 22,754 | 4.62 | 12.6 | 3.3 |
| skinned character | `three-msaa` | 7.6 | 0.1 | 302.5 | 5 | 22,754 | 4.62 | 12.6 | 2.9 |
| skinned character | `aura-auto` | 48.0 | 2.3 | 1,121.8 | 6 | 22,755 | 34.57 | 1,062.6 | 48.0 |
| skinned character | `aura-production` | 56.6 | 3.4 | 1,162.9 | 10 | 45,507 | 34.64 | 1,118.9 | 70.2 |
| game loop | `three` | 2.1 | 0.1 | 99.9 | 19 | 1,050 | 3.05 | 9.7 | 13.7 |
| game loop | `three-msaa` | 2.8 | 0.1 | 101.3 | 19 | 1,050 | 3.05 | 9.7 | 13.7 |
| game loop | `aura-auto` | 37.8 | 1.9 | 820.6 | 20 | 3,099 | 19.10 | 1,080.6 | 44.3 |
| game loop | `aura-production` | 36.9 | 1.8 | 821.1 | 20 | 3,099 | 19.10 | 1,076.9 | 59.0 |
| shader water | `three` | 13.0 | 0.1 | 122.8 | 4 | 19,394 | 2.92 | 1.5 | 6.9 |
| shader water | `three-msaa` | 42.7 | 0.1 | 190.7 | 4 | 19,394 | 2.93 | 1.7 | 7.1 |
| shader water | `aura-auto` | 25.8 | 1.1 | 455.9 | 4 | 19,458 | 16.36 | 284.7 | 37.2 |
| shader water | `aura-production` | 25.6 | 1.2 | 462.7 | 4 | 19,458 | 16.36 | 284.8 | 36.8 |

## Image comparison against `three-msaa`

RMSE over the RGB bytes of the two frames on a 0 to 1 scale, at the same frame index (capture A / capture B: frames 25 and 85 after load; forest 10 and 21; skinned character 25 and 280). The `three` row is the noise floor: the same three.js scene without MSAA. Mean luma is on a 0 to 255 scale.

| Scene | Arm | RMSE A / B | Mean luma A / B | three-msaa mean luma A / B |
| --- | --- | --- | --- | --- |
| one cube | `three` (noise floor) | 0.0039 / 0.0040 | 2.9 / 3.3 | 2.9 / 3.3 |
| one cube | `aura-auto` | 0.0126 / 0.0135 | 2.5 / 2.9 | 2.9 / 3.3 |
| one cube | `aura-production` | 0.0126 / 0.0135 | 2.5 / 2.9 | 2.9 / 3.3 |
| PBR viewer | `three` (noise floor) | 0.0131 / 0.0131 | 60.8 / 60.8 | 60.8 / 60.8 |
| PBR viewer | `aura-auto` | 0.0748 / 0.0748 | 59.7 / 59.7 | 60.8 / 60.8 |
| PBR viewer | `aura-production` | 0.0748 / 0.0748 | 59.7 / 59.7 | 60.8 / 60.8 |
| forest | `three` (noise floor) | 0.0166 / 0.0167 | 147.0 / 147.1 | 147.0 / 147.2 |
| forest | `aura-auto` | 0.0553 / 0.0551 | 154.5 / 154.7 | 147.0 / 147.2 |
| forest | `aura-production` | 0.0553 / 0.0551 | 154.5 / 154.7 | 147.0 / 147.2 |
| skinned character | `three` (noise floor) | 0.0071 / 0.0071 | 141.9 / 143.5 | 141.9 / 143.5 |
| skinned character | `aura-auto` | 0.0338 / 0.0347 | 141.9 / 143.4 | 141.9 / 143.5 |
| skinned character | `aura-production` | 0.0338 / 0.0347 | 141.9 / 143.4 | 141.9 / 143.5 |
| game loop | `three` (noise floor) | 0.0073 / 0.0073 | 58.7 / 58.7 | 58.8 / 58.8 |
| game loop | `aura-auto` | 0.0359 / 0.0359 | 63.5 / 63.5 | 58.8 / 58.8 |
| game loop | `aura-production` | 0.0359 / 0.0359 | 63.5 / 63.5 | 58.8 / 58.8 |
| shader water | `three` (noise floor) | 0.0044 / 0.0044 | 175.2 / 174.8 | 175.2 / 174.8 |
| shader water | `aura-auto` | 0.0726 / 0.0731 | 160.0 / 159.5 | 175.2 / 174.8 |
| shader water | `aura-production` | 0.0726 / 0.0731 | 160.0 / 159.5 | 175.2 / 174.8 |

## JS fetched on first load

JS files the browser requested on the first cold load, gzip level 9 of each built file. "Whole load" counts everything the page requested through its last measurement and is reproducible. "Up to the first frame" stops when the first frame is ready: a chunk the library imports lazily around that moment falls on either side of it from run to run, so that column can move by one file. The Aura3D arms are source builds through a Vite alias (candidate mode), so these are not published-package sizes.

| Scene | Arm | Gzip bytes, whole load | Files, whole load | Gzip bytes up to the first frame | Files up to the first frame |
| --- | --- | --- | --- | --- | --- |
| one cube | `three` | 129,555 | 1 | 129,555 | 1 |
| one cube | `three-msaa` | 129,567 | 1 | 129,567 | 1 |
| one cube | `aura-auto` | 2,948,405 | 59 | 2,856,293 | 58 |
| one cube | `aura-production` | 2,948,410 | 59 | 2,856,298 | 58 |
| PBR viewer | `three` | 169,885 | 1 | 169,885 | 1 |
| PBR viewer | `three-msaa` | 169,906 | 1 | 169,906 | 1 |
| PBR viewer | `aura-auto` | 2,866,611 | 59 | 2,866,611 | 59 |
| PBR viewer | `aura-production` | 2,866,617 | 59 | 2,866,617 | 59 |
| forest | `three` | 132,755 | 1 | 132,755 | 1 |
| forest | `three-msaa` | 132,767 | 1 | 132,767 | 1 |
| forest | `aura-auto` | 2,949,314 | 59 | 2,857,202 | 58 |
| forest | `aura-production` | 2,949,320 | 59 | 2,857,208 | 58 |
| skinned character | `three` | 162,617 | 1 | 162,617 | 1 |
| skinned character | `three-msaa` | 162,630 | 1 | 162,630 | 1 |
| skinned character | `aura-auto` | 2,969,657 | 64 | 2,877,545 | 63 |
| skinned character | `aura-production` | 2,969,663 | 64 | 2,877,551 | 63 |
| game loop | `three` | 132,445 | 1 | 132,445 | 1 |
| game loop | `three-msaa` | 132,457 | 1 | 132,457 | 1 |
| game loop | `aura-auto` | 2,952,503 | 59 | 2,860,391 | 58 |
| game loop | `aura-production` | 2,952,509 | 59 | 2,860,397 | 58 |
| shader water | `three` | 133,421 | 1 | 133,421 | 1 |
| shader water | `three-msaa` | 133,437 | 1 | 133,437 | 1 |
| shader water | `aura-auto` | 3,030,443 | 59 | 2,857,660 | 58 |
| shader water | `aura-production` | 3,030,450 | 59 | 2,857,667 | 58 |

## Ratios, `aura-auto` over `three-msaa`

| Scene | Frame ms | CPU ms | First frame ms | Draw calls | Triangles | Heap MB | Garbage KB / frame | JS gzip bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | 43.80x | 1.1 against 0.0 | 8.58x | 2 / 1 | 1.08x | 6.26x | 35.09x | 22.76x |
| PBR viewer | 1.10x | 8.50x | 3.29x | 27 / 25 | 1.00x | 5.30x | 43.33x | 16.87x |
| forest | 1.52x | 21.80x | 4.06x | 287 / 7 | 0.77x | 7.00x | 26.38x | 22.21x |
| skinned character | 6.32x | 23.00x | 3.71x | 6 / 5 | 1.00x | 7.48x | 84.33x | 18.26x |
| game loop | 13.50x | 19.00x | 8.10x | 20 / 19 | 2.95x | 6.26x | 111.40x | 22.29x |
| shader water | 0.60x | 11.00x | 2.39x | 4 / 4 | 1.00x | 5.58x | 167.47x | 22.71x |

## Before and after the scenes were made equal

"Before" is a run of the same harness, the same Aura3D sources and three.js 0.187.0 on the scene sources as they were (`BASELINE-r187-software-gl.before-equalisation.json`). The "before" run used a scratch copy of this tool in which the five scene files changed by the equalisation (baseline aura, three and three-msaa; pbr-viewer aura; forest aura) were restored to commit f887e2dd7, with the harness, the three.js version and the Aura3D sources the same as in the main run; the git sha in its JSON names the harness commit, not those scene files. `aura-auto` against `three-msaa`, capture A.

| Scene |  | RMSE | Mean luma Aura3D | Mean luma three-msaa | Triangles Aura3D | Triangles three-msaa | Draw calls Aura3D | Frame ms Aura3D | Frame ms three-msaa |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | before | 0.0509 | 12.7 | 2.9 | 13 | 12 | 2 | 20.7 | 0.6 |
| one cube | after | 0.0126 | 2.5 | 2.9 | 13 | 12 | 2 | 21.9 | 0.5 |
| PBR viewer | before | 0.3462 | 126.1 | 60.8 | 7,266 | 7,264 | 27 | 58.3 | 48.1 |
| PBR viewer | after | 0.0748 | 59.7 | 60.8 | 7,266 | 7,264 | 27 | 56.9 | 51.8 |
| forest | before | 0.1317 | 128.9 | 147.0 | 1,400,659 | 1,168,002 | 11 | 1,637.1 | 430.7 |
| forest | after | 0.0553 | 154.5 | 147.0 | 894,121 | 1,168,002 | 287 | 688.4 | 452.7 |

## Paired frames

Left: `three-msaa`. Right: `aura-auto`. Capture A above capture B.

- `BASELINE-r187-software-gl.baseline.png`
- `BASELINE-r187-software-gl.pbr-viewer.png`
- `BASELINE-r187-software-gl.forest.png`
- `BASELINE-r187-software-gl.skinned-character.png`
- `BASELINE-r187-software-gl.game-loop.png`
- `BASELINE-r187-software-gl.shader-water.png`
- `BASELINE-r187-software-gl.before.baseline.png`
- `BASELINE-r187-software-gl.before.pbr-viewer.png`
- `BASELINE-r187-software-gl.before.forest.png`

## Notes on this baseline

How it was taken: `BENCH_WORK=/tmp/bench-parity/work-final3 BENCH_REPORTS=/tmp/bench-parity/reports-final3 tools/bench-vs-threejs/harness/run-local.sh`, then `node tools/bench-vs-threejs/harness/collect-local.mjs /tmp/bench-parity/reports-final3 tools/bench-vs-threejs/results BASELINE-r187-software-gl --before /tmp/bench-parity/reports-before3 --before-note "<text>"`. Candidate mode: the Aura3D arms are the workspace sources of the commit named above, whose `packages/` are unmodified `main` (`3d6d2b2f4`).

**Repeatability.** The run was made three times on the same scene and library sources. Draw calls, triangles, RMSE, mean luma and all 48 captured frames (byte for byte) were identical in all three, and the heap after collection stayed within 0.05 MB. The first run ended while another job held the machine at a load average of 94: its frame times were up to 2.35 times and its first-frame times up to 3.2 times those of the other two, so it is not used. Between the two runs on a quiet machine (load average 3 to 11) the frame-time median moved by 5% or less in 17 of 24 apps and by 10% or less in 23; the largest change was 10.8% (skinned character, `aura-production`, 51.1 to 56.6 ms). First-frame time moved by at most 9.2% and garbage per frame by at most 7.0%. Read a timing difference below about 10% as noise. This table is the third run.

**What the frames show** (`aura-auto` beside `three-msaa`, looked at one by one):

- **One cube.** Same cube, same pose, black background on both sides. The three.js cube is a lighter, slightly pink orange and the Aura3D cube a darker, more saturated orange: tone mapping is at each library's default.
- **PBR viewer.** Same truck, same framing, same dark slate ground, shadow under the truck in the same place. three.js has a strong white bloom halo around the cab and roof and a near-black background; Aura3D has no visible halo, a lighter blue-grey background, a slightly lighter ground, and darker green window glass.
- **Forest.** Same trees in the same places with the same canopy width; the two rocks in the foreground line up. Aura3D's canopies are a paler, greyer green and the distance fades to a lighter haze, with a thin bright band along the horizon that three.js does not have.
- **Skinned character.** Same soldier, pose and shadow in both captures. three.js's ground is one flat green; Aura3D's ground darkens toward the horizon. The shadow is in the same place on both sides.
- **Game loop.** Same board, player cube and coins. Aura3D's board is a paler, greyer blue; three.js's is a more saturated blue. Coin and cube shadows match in position.
- **Shader water.** Same waves and sun glint. three.js's sky is a pale grey-white with a soft white sun; Aura3D's sky is bluer, the sun disc is larger and cream-coloured, and there is a bright band on the horizon.
- **Before equalisation** (the three `before.*` sheets). One cube: Aura3D's background is a dark blue-black where three.js is black. PBR viewer: Aura3D's ground is light grey where three.js's is dark slate, and there is no bloom halo. Forest: Aura3D's canopies are about twice as wide and a darker, more saturated green, so far fewer trees are visible and no ground or rocks show between them.

**Not equal scenes (not touched in this pass).** In the skinned-character and game-loop scenes the Aura3D side still uses `shadow: true`, which renders a 2048x2048 shadow map, against a fixed 1024x1024 box in three.js. In the skinned-character scene `aura-production` submits twice the triangles of `aura-auto` (45,507 against 22,755 per frame, 10 draw calls against 6).

**Library observations from this run, reported and not fixed** (details and numbers in `METHODOLOGY.md`, "What stays different after equalisation"):

1. `instances.cone` uses a unit cone of radius 1 where the cylinder and sphere use 0.5 (`packages/rendering/src/geometry/Primitives.ts`, the `"cone"` case). The forest scene compensates.
2. `environments.hdri({ texture })` given a plain `{ type, format, url }` object that is not an asset ref falls back to the procedural studio environment. In this harness that produced no console message and no request for the file (the source adds a warning to an internal list, `packages/engine/src/agent-api/compiler/renderer.ts:1029`), and the picture changed after the first frames of a static scene (mean luma 111.8, then 121.6 from frame 4 in `aura-auto` and frame 3 in `aura-production`). The benchmark's PBR scene had this until this pass. `tests/browser/frame-cost-pbr-harness.ts:45` has the same source pattern; it was outside this work's scope and was not run.
3. With authored segment `params` on its three instanced nodes (8,000, 8,000 and 2,000 instances) the forest's shadow pass went from 1 draw per node to batches of 64 instances: 11 draw calls became 287. The same build opened with `?shadowfit=current` draws 8.
4. Per-frame garbage is high in every scene: 267 KB per frame for one cube, 646 KB for the PBR viewer, 285 KB for the water, and 1,063 to 1,098 KB for the forest, the skinned character and the game loop, against 1.7 to 41.6 KB in three.js with MSAA.
5. A scene with one lit cube and nothing else renders through two 4x multisampled 640x360 targets and a blit (2 draw calls, 21.9 ms per frame against 0.5 ms).
6. Bloom at `threshold: 1` adds 0.1 mean luma to the PBR frame where three.js's `UnrealBloomPass` at threshold 1 adds 15.7.
7. Aura3D's UV sphere keeps 20 degenerate pole triangles that three.js's `SphereGeometry` drops (160 against 140 triangles at 10 x 8 segments).
