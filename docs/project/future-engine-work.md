# Future engine work

What is still open in the engine after 6.5.2 (2026-12-23). Finished items and their history are in
[`docs/archive/project/engine-work-5.2-to-6.5.1.md`](../archive/project/engine-work-5.2-to-6.5.1.md).

Rule for turning a feature on in a game: it draws without errors on a real GPU, the look matches, and the frame rate is at
least 0.92 times what it was. Until then it stays behind a flag (`?backend=`, `?worker=1`, `?gamut=p3`, `?vsm=1`).

All numbers: one Apple M6 Mac, uncapped frame time, medians of alternating runs. No Windows, phone or headset GPU was tested.

## Speed

- **Motion blur adds 5 to 7% per drawn frame on WebGPU** in four games and 21% in Roadster Rush on WebGL2, just above the 5% goal, so it
  stays off in the games. What is left on WebGPU is about 1 ms, mostly GPU time in the final blur step. Storing depth with the velocity saves
  about 4% but changes the picture slightly.
- **Worker rendering shows at least 97% of the page's frames in seven of ten games.** Below it: Vault Breakers 0.96, Lamplight
  Line 0.95, Bunker Zero 0.93. In Lamplight Line the worker's thread has no idle time left; in Bunker Zero the GPU blurs the picture
  behind the HUD on every page repaint (without the HUD the worker reaches 1.01). It stays opt-in. Numbers: `docs/api/worker-renderer.md`.

## WebGPU

- **Five games still draw fewer than 0.92 of their WebGL2 frames on WebGPU:** Splat Turf 0.91, Ninja Runner 0.91, Aura FC 0.90, Drift and
  Deliver 0.89, Heatsink port 0.85. They default to WebGL2. What is left is spread thin; the largest single item is uploading uniforms,
  about 0.3 ms a frame in Drift.
- **Aura Hoops drew an all-white WebGPU canvas once** on 6.5.1. 106 cold starts under stress were clean and two suspected causes are ruled
  out. Closed unless it is seen again.

## Agent efficiency

- **E1, exact signatures plus a screenshot on every render: closed, not shipped.** Two rounds of 15 runs per arm. On published 6.5.2
  median turns fell from 23 to 18 and input tokens from 962K to 679K, but the visual gain of the first round did not repeat (5 of 15
  blind pairs won), one follow-up check was lost, and the cost did not fall ($12.50 against $12.09). Results:
  `tools/agent-eval/c1/README.md`.

## Kept off on purpose

- `world.grass` in Aura Links, Aura Diamond and Where the Wind Wanders: it costs under 2%, but adds specks or looks worse than the
  ground those games already have.
- `shadows.vsm` in the games: it costs about the same as the default cascades, and no visible gain has been shown there.
