# Future engine work

What is still open in the engine after 6.7.0 (2026-12-28). Finished items and their history are in
[`docs/archive/project/engine-work-5.2-to-6.5.1.md`](../archive/project/engine-work-5.2-to-6.5.1.md).

Rule for turning a feature on in a game: it draws without errors on a real GPU, the look matches, and the frame rate is at
least 0.92 times what it was. Until then it stays behind a flag (`?backend=`, `?worker=1`, `?gamut=p3`, `?vsm=1`).

All numbers, unless an entry names another machine: one Apple M6 Mac, uncapped frame time, medians of alternating runs. No Windows, phone or headset GPU was tested.

## Speed

Nothing is open here (2026-12-25).

- **Motion blur: free at 60 Hz on WebGPU since 6.6.2.** In a visible window at the display's 60 Hz, turning it on and off inside a running
  game changed the frame rate by 0.04% in Roadster Rush (72 pairs) and not measurably in Heatsink (48 pairs). In the uncapped test browser it adds
  5.3% per drawn frame in Roadster Rush (52 pages; 6.5% in 6.6.1, 72 pages), so the 5% goal is missed there by 0.3. The rest is about 0.5 ms of
  script in small parts. A second rewrite, with one lasting record per object instead of per-frame tables, measured 5.3% again (55 pages), so it
  is not merged (branch `motion-blur-records`); getting lower needs another design, not more tuning. The pass no longer draws groups that are out of view, too slow to show or without a previous frame, and reuses its records.
  On WebGL2, which no showcase game uses by default, it adds about 8%, also in a window, and these changes made no clear difference. It stays off
  in the games, as a choice of look.
- **Iron Crown: closed, 6.6.1 is not slower.** In a visible window at the display's 60 Hz it drew 1.012 and 1.015 times the frames of 6.6.0 (two
  runs of ten alternating rounds, WebGPU) with a third less script work a frame. The 2 to 4% loss reported before appears only in the uncapped
  test browser: the game draws when a 1/60 s step is due, and without a display to pace it a frame that ends early waits for the next step.
  With a test switch that draws on every turn, 6.6.1 reached 94.8 frames a second there and 6.6.0 69.3. Two changes were tried and dropped, since
  neither won back the uncapped loss: leaving the reflection-guide attachments out of draws that do not write them (branch `webgpu-guide-omit`), and
  sending recorded draws to the GPU earlier, which cost Roadster Rush 0.3 ms a frame.
- **Worker rendering: finished in 6.6.2, opt-in.** The worker starts a late frame at once and is no longer
  sent transforms that did not change. Frames shown against the page (WebGPU, visible window, five rounds; Cross Hop twenty): Lamplight Line 0.965,
  Bellkeeper's Walk 0.976, Ramayan 0.977, Bunker Zero 0.98, Aura Diamond 0.993, Slingshot Siege 1.04, Iron Crown 1.08, Cross Hop 1.14, Tidebound
  1.17, Vault Breakers 1.19. Page and worker pictures were compared by eye in all ten games on both backends and match. It stays opt-in because
  not every `createAuraApp` feature works in a worker ([worker renderer](../api/worker-renderer.md)).

## WebGPU

- **Speed goal met in 6.6.1:** every showcase game draws at least 0.92 of its WebGL2 frames and defaults to WebGPU.
- **Recovery after a lost GPU: open.** Games built with `createGame` pause when the device is lost. In Iron Crown the replacement
  renderer then held its first frame for 78 draws whose programs were compiling, no later frame was drawn, and the mount failed after 15 seconds.
  The older site does the same. Letting the engine's own frame loop finish that first frame passed a unit test but did not help on a real GPU. The
  likely reason, not yet proven, is that `createGameApp` mounts with `autoStart: false` and its paused runtime is what draws frames.
- **Aura Hoops drew an all-white WebGPU canvas once** on 6.5.1. 106 cold starts under stress were clean and two suspected causes are ruled
  out. Closed unless it is seen again.

## Physics and path tracing

- **Sobol sampler: measured, stays opt-in.** The rule for making `"sobol"` the default was an error no higher than random's at 16, 64 and
  256 samples in three scenes on both backends, and a frame time within 5%. The error passed: 0.46, 0.44 and 0.48 of random's with
  area lights, 0.78, 0.72 and 0.69 on a glossy product, 1.00, 0.91 and 0.81 in a diffuse room, the same on WebGL2 and WebGPU on an Apple
  M4 Mac (virtualised, headless Chrome 159) and an NVIDIA L40S (headless Chromium 150, Linux). The time passed in every case on the M4, but on the
  L40S the glossy product took 7.2% longer on WebGPU at 256 samples. So `"random"` stays the default. Finding what costs the time in that case is
  the open step ([evidence](../../evidence/gpu-verify/6.7.0/summary.json)).
- **`physics.fluidSurface` and `physics.whitewater` stay `prototype`.** Both were captured on WebGL2 and WebGPU on the M4 and the pictures
  reviewed. They run on the CPU, suit small scenes only, and faint reflection noise can remain on curved water.
- **`physics.mpm`: not done.** Two-way pushing inside the solver, mesh and distance-field colliders on the grid, and drawing sand,
  snow or mud as a surface. The last one needs meshing on the GPU.
- **Fluid surfaces: not done.** Meshing on the GPU for larger scenes, foam webbing and wet surfaces.

## Agent efficiency

- **E1, exact signatures plus a screenshot on every render: closed, not shipped.** Two rounds of 15 runs per arm. On published 6.5.2
  median turns fell from 23 to 18 and input tokens from 962K to 679K, but the visual gain of the first round did not repeat (5 of 15
  blind pairs won), one follow-up check was lost, and the cost did not fall ($12.50 against $12.09). Results:
  `tools/agent-eval/c1/README.md`.

## Kept off on purpose

- `world.grass` in Aura Links, Aura Diamond and Where the Wind Wanders: it costs under 2%, but adds specks or looks worse than the
  ground those games already have.
- `shadows.vsm` in the games: it costs about the same as the default cascades, and no visible gain has been shown there.
