# Aura3D against three.js 0.187.0: after the parity work (interim run at 7973e4b10)

**Every number here is software WebGL2 (SwiftShader, a CPU rasteriser). None of it is real-GPU evidence: fill cost dominates on a CPU, so the frame-time ratios can be very different on a GPU.**

- Renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`. Browser: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/147.0.7727.15 Safari/537.36`. 64 logical CPUs, shared with other jobs while this ran.
- Aura3D: workspace 5.7.2 (sources, vite alias build), git `7973e4b10168800145f621a7b8cb157d458d91f2`. three.js 0.187.0. Vite 7.3.2.
- 640x360, device pixel ratio 1. Frame time is the median of 60 frames after 10 warm-up frames (forest: 12); first frame is the median of 3 cold loads (forest: 1).
- Collected 2026-11-30T16:53:17.489Z; scene parts generated 2026-11-30T16:47:19.543Z to 2026-11-30T16:53:07.119Z. Method: `tools/bench-vs-threejs/METHODOLOGY.md`. Raw data: `AFTER-interim-7973e4b10.json`.
- All 24 apps produced a result. Console warnings or errors (other than Chrome's readPixels stall notice, which the harness causes): 0.

## Timing, draw work and memory

`three-msaa` is the equal-work arm for both Aura3D arms (Aura3D renders into 4x multisampled targets). Heap is the used JS heap after a forced collection. Garbage is the median heap growth per frame over the frames in which V8 did not collect. The window column is (heap after the frames minus heap before) / frames, the older method: V8 collects inside the window, so it under-reports heavy allocators and is shown only to compare with older results.

| Scene | Arm | Frame ms (median) | CPU ms | First frame ms | Draw calls | Triangles | Heap MB after GC | Garbage KB / frame | Window KB / frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | `three` | 0.3 | 0.0 | 60.8 | 1 | 12 | 2.58 | 7.6 | 9.7 |
| one cube | `three-msaa` | 0.6 | 0.0 | 68.0 | 1 | 12 | 2.58 | 7.6 | 9.7 |
| one cube | `aura-auto` | 3.4 | 0.9 | 470.0 | 1 | 12 | 15.26 | 208.8 | 34.9 |
| one cube | `aura-production` | 22.7 | 1.9 | 531.8 | 2 | 13 | 16.22 | 252.6 | 43.0 |
| PBR viewer | `three` | 22.9 | 0.2 | 911.3 | 25 | 7,264 | 4.07 | 14.7 | 4.9 |
| PBR viewer | `three-msaa` | 50.1 | 0.5 | 1,306.6 | 25 | 7,264 | 4.08 | 14.9 | 5.2 |
| PBR viewer | `aura-auto` | 59.7 | 3.4 | 3,236.1 | 27 | 7,266 | 21.68 | 631.8 | 74.5 |
| PBR viewer | `aura-production` | 65.8 | 3.1 | 3,350.2 | 35 | 7,274 | 21.68 | 630.8 | 74.1 |
| forest | `three` | 426.1 | 0.6 | 578.8 | 7 | 1,168,002 | 3.10 | 41.6 | 42.3 |
| forest | `three-msaa` | 476.1 | 0.6 | 668.7 | 7 | 1,168,002 | 3.09 | 41.6 | 42.4 |
| forest | `aura-auto` | 697.3 | 10.9 | 2,867.3 | 287 | 894,121 | 21.76 | 1,072.1 | 188.8 |
| forest | `aura-production` | 676.4 | 10.7 | 2,788.2 | 287 | 894,121 | 21.75 | 1,086.1 | 165.7 |
| skinned character | `three` | 4.9 | 0.1 | 324.0 | 5 | 22,754 | 4.62 | 12.6 | 3.3 |
| skinned character | `three-msaa` | 8.3 | 0.2 | 319.0 | 5 | 22,754 | 4.62 | 12.6 | 3.3 |
| skinned character | `aura-auto` | 51.8 | 3.7 | 1,172.3 | 6 | 22,755 | 34.65 | 1,047.2 | 68.1 |
| skinned character | `aura-production` | 58.0 | 4.0 | 1,125.1 | 10 | 45,507 | 34.71 | 1,103.9 | 69.8 |
| game loop | `three` | 2.2 | 0.1 | 96.8 | 19 | 1,050 | 3.05 | 9.7 | 13.7 |
| game loop | `three-msaa` | 2.8 | 0.1 | 98.2 | 19 | 1,050 | 3.05 | 9.7 | 13.7 |
| game loop | `aura-auto` | 36.4 | 1.8 | 835.8 | 20 | 3,099 | 19.16 | 1,066.1 | 72.4 |
| game loop | `aura-production` | 38.9 | 2.5 | 838.2 | 20 | 3,099 | 19.15 | 1,063.3 | 26.8 |
| shader water | `three` | 12.4 | 0.1 | 129.1 | 4 | 19,394 | 2.92 | 1.5 | 6.9 |
| shader water | `three-msaa` | 41.9 | 0.1 | 192.1 | 4 | 19,394 | 2.93 | 1.7 | 7.1 |
| shader water | `aura-auto` | 26.3 | 1.2 | 454.3 | 4 | 19,458 | 16.42 | 270.7 | 23.3 |
| shader water | `aura-production` | 26.2 | 1.1 | 451.0 | 4 | 19,458 | 16.41 | 269.9 | 36.1 |

## Image comparison against `three-msaa`

RMSE over the RGB bytes of the two frames on a 0 to 1 scale, at the same frame index (capture A / capture B: frames 25 and 85 after load; forest 10 and 21; skinned character 25 and 280). The `three` row is the noise floor: the same three.js scene without MSAA. Mean luma is on a 0 to 255 scale.

| Scene | Arm | RMSE A / B | Mean luma A / B | three-msaa mean luma A / B |
| --- | --- | --- | --- | --- |
| one cube | `three` (noise floor) | 0.0039 / 0.0040 | 2.9 / 3.3 | 2.9 / 3.3 |
| one cube | `aura-auto` | 0.0124 / 0.0134 | 2.5 / 2.9 | 2.9 / 3.3 |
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
| one cube | `aura-auto` | 2,936,526 | 61 | 2,844,414 | 60 |
| one cube | `aura-production` | 2,936,532 | 61 | 2,844,420 | 60 |
| PBR viewer | `three` | 169,885 | 1 | 169,885 | 1 |
| PBR viewer | `three-msaa` | 169,906 | 1 | 169,906 | 1 |
| PBR viewer | `aura-auto` | 2,856,771 | 61 | 2,856,771 | 61 |
| PBR viewer | `aura-production` | 2,856,777 | 61 | 2,856,777 | 61 |
| forest | `three` | 132,755 | 1 | 132,755 | 1 |
| forest | `three-msaa` | 132,767 | 1 | 132,767 | 1 |
| forest | `aura-auto` | 2,943,056 | 61 | 2,850,944 | 60 |
| forest | `aura-production` | 2,943,063 | 61 | 2,850,951 | 60 |
| skinned character | `three` | 162,617 | 1 | 162,617 | 1 |
| skinned character | `three-msaa` | 162,630 | 1 | 162,630 | 1 |
| skinned character | `aura-auto` | 2,959,447 | 66 | 2,867,335 | 65 |
| skinned character | `aura-production` | 2,959,453 | 66 | 2,867,341 | 65 |
| game loop | `three` | 132,445 | 1 | 132,445 | 1 |
| game loop | `three-msaa` | 132,457 | 1 | 132,457 | 1 |
| game loop | `aura-auto` | 2,940,654 | 61 | 2,848,542 | 60 |
| game loop | `aura-production` | 2,940,660 | 61 | 2,848,548 | 60 |
| shader water | `three` | 133,421 | 1 | 133,421 | 1 |
| shader water | `three-msaa` | 133,437 | 1 | 133,437 | 1 |
| shader water | `aura-auto` | 3,018,586 | 61 | 2,845,803 | 60 |
| shader water | `aura-production` | 3,018,594 | 61 | 2,845,811 | 60 |

## Ratios, `aura-auto` over `three-msaa`

| Scene | Frame ms | CPU ms | First frame ms | Draw calls | Triangles | Heap MB | Garbage KB / frame | JS gzip bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | 5.67x | 0.9 against 0.0 | 6.91x | 1 / 1 | 1.00x | 5.91x | 27.47x | 22.66x |
| PBR viewer | 1.19x | 6.80x | 2.48x | 27 / 25 | 1.00x | 5.31x | 42.40x | 16.81x |
| forest | 1.46x | 18.17x | 4.29x | 287 / 7 | 0.77x | 7.04x | 25.77x | 22.17x |
| skinned character | 6.24x | 18.50x | 3.67x | 6 / 5 | 1.00x | 7.50x | 83.11x | 18.20x |
| game loop | 13.00x | 18.00x | 8.51x | 20 / 19 | 2.95x | 6.28x | 109.91x | 22.20x |
| shader water | 0.63x | 12.00x | 2.36x | 4 / 4 | 1.00x | 5.60x | 159.24x | 22.62x |

## Paired frames

Left: `three-msaa`. Right: `aura-auto`. Capture A above capture B.

- `AFTER-interim-7973e4b10.baseline.png`
- `AFTER-interim-7973e4b10.pbr-viewer.png`
- `AFTER-interim-7973e4b10.forest.png`
- `AFTER-interim-7973e4b10.skinned-character.png`
- `AFTER-interim-7973e4b10.game-loop.png`
- `AFTER-interim-7973e4b10.shader-water.png`
