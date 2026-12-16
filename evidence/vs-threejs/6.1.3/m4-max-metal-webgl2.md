# Aura3D against three.js 0.187.0: m4-max-metal-webgl2

**Every number here is GPU WebGL2.**

- Renderer: `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)`. Browser: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`. 16 logical CPUs, shared with other jobs while this ran.
- Aura3D: workspace 6.1.2 (sources, vite alias build), git `ef953286b43acfa829e33ba5a30b65e0cf743ef9`. three.js 0.187.0. Vite 7.3.2.
- 640x360, device pixel ratio 1. Frame time is the median of 60 frames after 10 warm-up frames (forest: 60); first frame is the median of 3 cold loads (forest: 3).
- Collected 2026-12-16T03:31:46.098Z; scene parts generated 2026-12-16T03:25:45.336Z to 2026-12-16T03:31:46.012Z. Method: `tools/bench-vs-threejs/METHODOLOGY.md`. Raw data: `m4-max-metal-webgl2.json`.
- All 24 apps produced a result. Console warnings or errors (other than Chrome's readPixels stall notice, which the harness causes): 0.

## Timing, draw work and memory

`three-msaa` is the equal-work arm for both Aura3D arms (Aura3D renders into 4x multisampled targets). Heap is the used JS heap after a forced collection. Garbage is the median heap growth per frame over the frames in which V8 did not collect. The window column is (heap after the frames minus heap before) / frames, the older method: V8 collects inside the window, so it under-reports heavy allocators and is shown only to compare with older results.

| Scene | Arm | Frame ms (median) | CPU ms | First frame ms | Draw calls | Triangles | Heap MB after GC | Garbage KB / frame | Window KB / frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | `three` | 0.4 | 0.0 | 86.6 | 1 | 12 | 2.68 | 7.8 | 9.9 |
| one cube | `three-msaa` | 0.5 | 0.0 | 94.0 | 1 | 12 | 2.68 | 7.8 | 9.9 |
| one cube | `aura-auto` | 0.9 | 0.3 | 249.6 | 1 | 12 | 10.16 | 56.2 | 37.3 |
| one cube | `aura-production` | 4.4 | 1.8 | 268.2 | 38 | 71 | 13.79 | 322.9 | 50.6 |
| PBR viewer | `three` | 1.4 | 0.2 | 382.8 | 20 | 3,640 | 4.14 | 14.5 | 17.8 |
| PBR viewer | `three-msaa` | 1.6 | 0.2 | 365.3 | 20 | 3,640 | 4.15 | 14.5 | 17.8 |
| PBR viewer | `aura-auto` | 7.4 | 1.6 | 574.0 | 22 | 3,642 | 18.40 | 211.7 | 38.2 |
| PBR viewer | `aura-production` | 3.4 | 1.3 | 613.1 | 30 | 3,650 | 18.38 | 207.4 | 36.3 |
| forest | `three` | 2.0 | 0.2 | 157.1 | 7 | 1,168,002 | 3.29 | 28.4 | 5.5 |
| forest | `three-msaa` | 2.2 | 0.2 | 157.5 | 7 | 1,168,002 | 3.30 | 28.4 | 5.5 |
| forest | `aura-auto` | 4.6 | 2.2 | 482.3 | 8 | 1,248,003 | 18.76 | 336.8 | 51.5 |
| forest | `aura-production` | 4.7 | 2.2 | 488.6 | 8 | 1,248,003 | 18.72 | 335.4 | 51.3 |
| skinned character | `three` | 0.8 | 0.1 | 261.6 | 5 | 22,754 | 4.73 | 18.8 | 16.1 |
| skinned character | `three-msaa` | 0.9 | 0.1 | 286.6 | 5 | 22,754 | 4.73 | 19.6 | 17.0 |
| skinned character | `aura-auto` | 4.0 | 2.8 | 686.3 | 10 | 45,507 | 32.09 | 714.4 | 94.2 |
| skinned character | `aura-production` | 4.5 | 3.1 | 668.7 | 10 | 45,507 | 32.09 | 713.9 | 75.2 |
| game loop | `three` | 0.6 | 0.1 | 124.7 | 19 | 1,050 | 3.13 | 16.2 | 16.8 |
| game loop | `three-msaa` | 0.7 | 0.1 | 124.8 | 19 | 1,050 | 3.13 | 16.2 | 16.8 |
| game loop | `aura-auto` | 2.5 | 1.7 | 363.9 | 20 | 3,099 | 15.29 | 491.9 | 87.0 |
| game loop | `aura-production` | 2.6 | 1.6 | 427.0 | 20 | 3,099 | 15.26 | 488.7 | 69.9 |
| shader water | `three` | 0.7 | 0.1 | 140.5 | 4 | 19,394 | 2.99 | 9.0 | 9.9 |
| shader water | `three-msaa` | 1.0 | 0.1 | 124.8 | 4 | 19,394 | 3.01 | 7.2 | 10.3 |
| shader water | `aura-auto` | 1.3 | 0.6 | 551.4 | 4 | 19,458 | 13.05 | 145.9 | 21.9 |
| shader water | `aura-production` | 1.2 | 0.6 | 535.7 | 4 | 19,458 | 13.02 | 145.6 | 20.4 |

## Image comparison against `three-msaa`

RMSE over the RGB bytes of the two frames on a 0 to 1 scale, at the same frame index (capture A / capture B: frames 25 and 85 after load; forest 10 and 21; skinned character 25 and 280). The `three` row is the noise floor: the same three.js scene without MSAA. Mean luma is on a 0 to 255 scale.

| Scene | Arm | RMSE A / B | Mean luma A / B | three-msaa mean luma A / B |
| --- | --- | --- | --- | --- |
| one cube | `three` (noise floor) | 0.0039 / 0.0040 | 2.9 / 3.3 | 2.9 / 3.3 |
| one cube | `aura-auto` | 0.0124 / 0.0134 | 2.5 / 2.9 | 2.9 / 3.3 |
| one cube | `aura-production` | 0.0158 / 0.0171 | 2.4 / 2.8 | 2.9 / 3.3 |
| PBR viewer | `three` (noise floor) | 0.0131 / 0.0131 | 60.5 / 60.5 | 60.5 / 60.5 |
| PBR viewer | `aura-auto` | 0.0783 / 0.0783 | 59.1 / 59.1 | 60.5 / 60.5 |
| PBR viewer | `aura-production` | 0.0783 / 0.0783 | 59.1 / 59.1 | 60.5 / 60.5 |
| forest | `three` (noise floor) | 0.0166 / 0.0166 | 147.0 / 147.1 | 147.0 / 147.1 |
| forest | `aura-auto` | 0.0494 / 0.0493 | 153.0 / 153.2 | 147.0 / 147.1 |
| forest | `aura-production` | 0.0494 / 0.0493 | 153.0 / 153.2 | 147.0 / 147.1 |
| skinned character | `three` (noise floor) | 0.0071 / 0.0071 | 141.9 / 143.5 | 141.9 / 143.5 |
| skinned character | `aura-auto` | 0.0348 / 0.0358 | 141.9 / 143.3 | 141.9 / 143.5 |
| skinned character | `aura-production` | 0.0348 / 0.0358 | 141.9 / 143.3 | 141.9 / 143.5 |
| game loop | `three` (noise floor) | 0.0073 / 0.0074 | 58.7 / 58.7 | 58.8 / 58.8 |
| game loop | `aura-auto` | 0.0364 / 0.0364 | 63.5 / 63.5 | 58.8 / 58.8 |
| game loop | `aura-production` | 0.0364 / 0.0364 | 63.5 / 63.5 | 58.8 / 58.8 |
| shader water | `three` (noise floor) | 0.0044 / 0.0043 | 175.1 / 174.8 | 175.1 / 174.8 |
| shader water | `aura-auto` | 0.0729 / 0.0735 | 160.0 / 159.4 | 175.1 / 174.8 |
| shader water | `aura-production` | 0.0729 / 0.0735 | 160.0 / 159.4 | 175.1 / 174.8 |

## JS fetched on first load

JS files the browser requested on the first cold load, gzip level 9 of each built file. "Whole load" counts everything the page requested through its last measurement and is reproducible. "Up to the first frame" stops when the first frame is ready: a chunk the library imports lazily around that moment falls on either side of it from run to run, so that column can move by one file. The Aura3D arms are source builds through a Vite alias (candidate mode), so these are not published-package sizes.

| Scene | Arm | Gzip bytes, whole load | Files, whole load | Gzip bytes up to the first frame | Files up to the first frame |
| --- | --- | --- | --- | --- | --- |
| one cube | `three` | 128,899 | 1 | 128,899 | 1 |
| one cube | `three-msaa` | 128,912 | 1 | 128,912 | 1 |
| one cube | `aura-auto` | 1,481,565 | 12 | 1,481,565 | 12 |
| one cube | `aura-production` | 1,553,428 | 14 | 1,553,428 | 14 |
| PBR viewer | `three` | 168,765 | 1 | 168,765 | 1 |
| PBR viewer | `three-msaa` | 168,786 | 1 | 168,786 | 1 |
| PBR viewer | `aura-auto` | 1,899,204 | 32 | 1,899,204 | 32 |
| PBR viewer | `aura-production` | 1,899,216 | 32 | 1,899,216 | 32 |
| forest | `three` | 132,048 | 1 | 132,048 | 1 |
| forest | `three-msaa` | 132,060 | 1 | 132,060 | 1 |
| forest | `aura-auto` | 1,837,796 | 20 | 1,837,796 | 20 |
| forest | `aura-production` | 1,837,819 | 20 | 1,837,819 | 20 |
| skinned character | `three` | 161,621 | 1 | 161,621 | 1 |
| skinned character | `three-msaa` | 161,638 | 1 | 161,638 | 1 |
| skinned character | `aura-auto` | 1,888,038 | 27 | 1,888,038 | 27 |
| skinned character | `aura-production` | 1,888,003 | 27 | 1,888,003 | 27 |
| game loop | `three` | 131,713 | 1 | 131,713 | 1 |
| game loop | `three-msaa` | 131,726 | 1 | 131,726 | 1 |
| game loop | `aura-auto` | 1,677,382 | 12 | 1,677,382 | 12 |
| game loop | `aura-production` | 1,677,381 | 12 | 1,677,381 | 12 |
| shader water | `three` | 132,714 | 1 | 132,714 | 1 |
| shader water | `three-msaa` | 132,733 | 1 | 132,733 | 1 |
| shader water | `aura-auto` | 1,775,265 | 14 | 1,775,265 | 14 |
| shader water | `aura-production` | 1,775,292 | 14 | 1,601,604 | 13 |

## Network through the first cold session

| Scene | Arm | Successful responses | JS body bytes | Total body bytes |
| --- | --- | --- | --- | --- |
| one cube | three | 2 | 520,385 | 520,687 |
| one cube | three-msaa | 2 | 520,403 | 520,710 |
| one cube | aura-auto | 13 | 4,965,632 | 4,965,933 |
| one cube | aura-production | 15 | 5,211,800 | 5,212,101 |
| PBR viewer | three | 4 | 674,299 | 2,553,455 |
| PBR viewer | three-msaa | 4 | 674,340 | 2,553,501 |
| PBR viewer | aura-auto | 35 | 6,303,436 | 8,182,591 |
| PBR viewer | aura-production | 35 | 6,303,457 | 8,182,612 |
| forest | three | 2 | 531,199 | 531,499 |
| forest | three-msaa | 2 | 531,217 | 531,522 |
| forest | aura-auto | 21 | 5,962,824 | 5,963,123 |
| forest | aura-production | 21 | 5,962,845 | 5,963,144 |
| skinned character | three | 3 | 642,117 | 2,802,896 |
| skinned character | three-msaa | 3 | 642,135 | 2,802,919 |
| skinned character | aura-auto | 29 | 6,079,068 | 8,239,846 |
| skinned character | aura-production | 29 | 6,079,089 | 8,239,867 |
| game loop | three | 2 | 528,136 | 528,439 |
| game loop | three-msaa | 2 | 528,154 | 528,462 |
| game loop | aura-auto | 13 | 5,428,215 | 5,428,517 |
| game loop | aura-production | 13 | 5,428,236 | 5,428,538 |
| shader water | three | 2 | 533,100 | 533,406 |
| shader water | three-msaa | 2 | 533,141 | 533,452 |
| shader water | aura-auto | 15 | 5,695,131 | 5,695,436 |
| shader water | aura-production | 15 | 5,695,152 | 5,695,457 |

## Ratios, `aura-auto` over `three-msaa`

| Scene | Frame ms | CPU ms | First frame ms | Draw calls | Triangles | Heap MB | Garbage KB / frame | JS gzip bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | 1.80x | 0.3 against 0.0 | 2.66x | 1 / 1 | 1.00x | 3.79x | 7.21x | 11.49x |
| PBR viewer | 4.62x | 8.00x | 1.57x | 22 / 20 | 1.00x | 4.43x | 14.60x | 11.25x |
| forest | 2.09x | 11.00x | 3.06x | 8 / 7 | 1.07x | 5.68x | 11.86x | 13.92x |
| skinned character | 4.44x | 28.00x | 2.39x | 10 / 5 | 2.00x | 6.78x | 36.45x | 11.68x |
| game loop | 3.57x | 17.00x | 2.92x | 20 / 19 | 2.95x | 4.88x | 30.36x | 12.73x |
| shader water | 1.30x | 6.00x | 4.42x | 4 / 4 | 1.00x | 4.34x | 20.26x | 13.37x |

## Paired frames

Left: `three-msaa`. Right: `aura-auto`. Capture A above capture B.

- `m4-max-metal-webgl2.baseline.png`
- `m4-max-metal-webgl2.pbr-viewer.png`
- `m4-max-metal-webgl2.forest.png`
- `m4-max-metal-webgl2.skinned-character.png`
- `m4-max-metal-webgl2.game-loop.png`
- `m4-max-metal-webgl2.shader-water.png`
