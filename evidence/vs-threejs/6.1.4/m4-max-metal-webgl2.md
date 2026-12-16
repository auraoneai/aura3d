# Aura3D against three.js 0.187.0: m4-max-metal-webgl2

**Every number here is GPU WebGL2.**

- Renderer: `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)`. Browser: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`. 16 logical CPUs, shared with other jobs while this ran.
- Aura3D: workspace 6.1.4-rc (6.1.3 sources, vite alias build), git `5ea0ac9e7c8e070810ecd20f144bcd265c2aa231`. three.js 0.187.0. Vite 7.3.2.
- 640x360, device pixel ratio 1. Frame time is the median of 60 frames after 10 warm-up frames (forest: 60); first frame is the median of 3 cold loads (forest: 3).
- Collected 2026-12-16T12:32:52.981Z; scene parts generated 2026-12-16T12:30:48.818Z to 2026-12-16T12:32:52.896Z. Method: `tools/bench-vs-threejs/METHODOLOGY.md`. Raw data: `m4-max-metal-webgl2.json`.
- All 24 apps produced a result. Console warnings or errors (other than Chrome's readPixels stall notice, which the harness causes): 0.

## Timing, draw work and memory

`three-msaa` is the equal-work arm for both Aura3D arms (Aura3D renders into 4x multisampled targets). Heap is the used JS heap after a forced collection. Garbage is the median heap growth per frame over the frames in which V8 did not collect. The window column is (heap after the frames minus heap before) / frames, the older method: V8 collects inside the window, so it under-reports heavy allocators and is shown only to compare with older results.

| Scene | Arm | Frame ms (median) | CPU ms | First frame ms | Draw calls | Triangles | Heap MB after GC | Garbage KB / frame | Window KB / frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | `three` | 0.4 | 0.0 | 77.1 | 1 | 12 | 2.68 | 7.8 | 9.9 |
| one cube | `three-msaa` | 0.4 | 0.0 | 73.8 | 1 | 12 | 2.68 | 7.8 | 9.9 |
| one cube | `aura-auto` | 0.8 | 0.2 | 159.2 | 1 | 12 | 9.74 | 50.5 | 32.0 |
| one cube | `aura-production` | 3.1 | 0.9 | 148.1 | 38 | 71 | 13.26 | 293.4 | 75.1 |
| PBR viewer | `three` | 1.1 | 0.1 | 229.7 | 20 | 3,640 | 4.14 | 14.5 | 17.8 |
| PBR viewer | `three-msaa` | 1.2 | 0.1 | 195.3 | 20 | 3,640 | 4.15 | 14.5 | 17.8 |
| PBR viewer | `aura-auto` | 5.9 | 0.7 | 304.5 | 22 | 3,642 | 17.83 | 163.9 | 48.8 |
| PBR viewer | `aura-production` | 2.4 | 0.6 | 302.8 | 30 | 3,650 | 17.83 | 162.6 | 47.0 |
| forest | `three` | 1.8 | 0.1 | 110.9 | 7 | 1,168,002 | 3.30 | 28.4 | 5.5 |
| forest | `three-msaa` | 1.9 | 0.1 | 127.9 | 7 | 1,168,002 | 3.30 | 28.4 | 5.5 |
| forest | `aura-auto` | 3.0 | 0.9 | 218.5 | 8 | 1,248,003 | 18.27 | 260.3 | 46.7 |
| forest | `aura-production` | 2.9 | 0.9 | 225.3 | 8 | 1,248,003 | 18.24 | 259.1 | 46.1 |
| skinned character | `three` | 0.7 | 0.1 | 150.1 | 5 | 22,754 | 4.73 | 19.9 | 17.3 |
| skinned character | `three-msaa` | 0.7 | 0.1 | 151.5 | 5 | 22,754 | 4.73 | 19.9 | 17.3 |
| skinned character | `aura-auto` | 1.9 | 0.8 | 347.9 | 10 | 45,507 | 31.59 | 648.6 | 66.3 |
| skinned character | `aura-production` | 2.5 | 1.2 | 316.5 | 10 | 45,507 | 31.57 | 651.2 | 63.5 |
| game loop | `three` | 0.5 | 0.1 | 123.0 | 19 | 1,050 | 3.13 | 16.2 | 16.8 |
| game loop | `three-msaa` | 0.7 | 0.1 | 130.8 | 19 | 1,050 | 3.13 | 16.2 | 16.8 |
| game loop | `aura-auto` | 2.3 | 1.3 | 306.6 | 20 | 3,099 | 14.74 | 387.3 | 44.8 |
| game loop | `aura-production` | 2.0 | 1.2 | 284.4 | 20 | 3,099 | 14.70 | 384.6 | 54.6 |
| shader water | `three` | 0.8 | 0.1 | 114.3 | 4 | 19,394 | 2.99 | 9.0 | 10.2 |
| shader water | `three-msaa` | 1.0 | 0.1 | 142.4 | 4 | 19,394 | 3.01 | 8.6 | 10.3 |
| shader water | `aura-auto` | 1.2 | 0.6 | 526.7 | 4 | 19,458 | 13.06 | 131.6 | 55.0 |
| shader water | `aura-production` | 1.3 | 0.6 | 467.8 | 4 | 19,458 | 13.04 | 130.6 | 53.5 |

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
| one cube | `aura-auto` | 1,404,684 | 11 | 1,404,684 | 11 |
| one cube | `aura-production` | 1,476,474 | 13 | 1,476,474 | 13 |
| PBR viewer | `three` | 168,765 | 1 | 168,765 | 1 |
| PBR viewer | `three-msaa` | 168,786 | 1 | 168,786 | 1 |
| PBR viewer | `aura-auto` | 1,800,372 | 29 | 1,800,372 | 29 |
| PBR viewer | `aura-production` | 1,800,346 | 29 | 1,800,346 | 29 |
| forest | `three` | 132,048 | 1 | 132,048 | 1 |
| forest | `three-msaa` | 132,060 | 1 | 132,060 | 1 |
| forest | `aura-auto` | 1,725,030 | 21 | 1,725,030 | 21 |
| forest | `aura-production` | 1,725,015 | 21 | 1,725,015 | 21 |
| skinned character | `three` | 161,621 | 1 | 161,621 | 1 |
| skinned character | `three-msaa` | 161,638 | 1 | 161,638 | 1 |
| skinned character | `aura-auto` | 1,794,413 | 28 | 1,794,413 | 28 |
| skinned character | `aura-production` | 1,794,384 | 28 | 1,794,384 | 28 |
| game loop | `three` | 131,713 | 1 | 131,713 | 1 |
| game loop | `three-msaa` | 131,726 | 1 | 131,726 | 1 |
| game loop | `aura-auto` | 1,553,969 | 12 | 1,553,969 | 12 |
| game loop | `aura-production` | 1,553,975 | 12 | 1,553,975 | 12 |
| shader water | `three` | 132,714 | 1 | 132,714 | 1 |
| shader water | `three-msaa` | 132,733 | 1 | 132,733 | 1 |
| shader water | `aura-auto` | 1,798,204 | 11 | 1,798,204 | 11 |
| shader water | `aura-production` | 1,798,242 | 11 | 1,798,242 | 11 |

## Network through the first cold session

| Scene | Arm | Successful responses | JS body bytes | Total body bytes |
| --- | --- | --- | --- | --- |
| one cube | three | 2 | 520,385 | 520,687 |
| one cube | three-msaa | 2 | 520,403 | 520,710 |
| one cube | aura-auto | 12 | 4,702,940 | 4,703,241 |
| one cube | aura-production | 14 | 4,945,354 | 4,945,655 |
| PBR viewer | three | 4 | 674,299 | 2,553,455 |
| PBR viewer | three-msaa | 4 | 674,340 | 2,553,501 |
| PBR viewer | aura-auto | 32 | 5,986,719 | 7,865,874 |
| PBR viewer | aura-production | 32 | 5,986,740 | 7,865,895 |
| forest | three | 2 | 531,199 | 531,499 |
| forest | three-msaa | 2 | 531,217 | 531,522 |
| forest | aura-auto | 22 | 5,577,620 | 5,577,919 |
| forest | aura-production | 22 | 5,577,641 | 5,577,940 |
| skinned character | three | 3 | 642,117 | 2,802,896 |
| skinned character | three-msaa | 3 | 642,135 | 2,802,919 |
| skinned character | aura-auto | 30 | 5,767,739 | 7,928,517 |
| skinned character | aura-production | 30 | 5,767,760 | 7,928,538 |
| game loop | three | 2 | 528,136 | 528,439 |
| game loop | three-msaa | 2 | 528,154 | 528,462 |
| game loop | aura-auto | 13 | 5,024,917 | 5,025,219 |
| game loop | aura-production | 13 | 5,024,938 | 5,025,240 |
| shader water | three | 2 | 533,100 | 533,406 |
| shader water | three-msaa | 2 | 533,141 | 533,452 |
| shader water | aura-auto | 12 | 5,775,575 | 5,775,880 |
| shader water | aura-production | 12 | 5,775,596 | 5,775,901 |

## Ratios, `aura-auto` over `three-msaa`

| Scene | Frame ms | CPU ms | First frame ms | Draw calls | Triangles | Heap MB | Garbage KB / frame | JS gzip bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | 2.00x | 0.2 against 0.0 | 2.16x | 1 / 1 | 1.00x | 3.63x | 6.47x | 10.90x |
| PBR viewer | 4.92x | 7.00x | 1.56x | 22 / 20 | 1.00x | 4.30x | 11.30x | 10.67x |
| forest | 1.58x | 9.00x | 1.71x | 8 / 7 | 1.07x | 5.54x | 9.17x | 13.06x |
| skinned character | 2.71x | 8.00x | 2.30x | 10 / 5 | 2.00x | 6.68x | 32.59x | 11.10x |
| game loop | 3.29x | 13.00x | 2.34x | 20 / 19 | 2.95x | 4.71x | 23.91x | 11.80x |
| shader water | 1.20x | 6.00x | 3.70x | 4 / 4 | 1.00x | 4.34x | 15.30x | 13.55x |

## Paired frames

Left: `three-msaa`. Right: `aura-auto`. Capture A above capture B.

- `m4-max-metal-webgl2.baseline.png`
- `m4-max-metal-webgl2.pbr-viewer.png`
- `m4-max-metal-webgl2.forest.png`
- `m4-max-metal-webgl2.skinned-character.png`
- `m4-max-metal-webgl2.game-loop.png`
- `m4-max-metal-webgl2.shader-water.png`
