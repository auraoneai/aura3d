# Future engine work

What is still open in the engine after 6.6.1 (2026-12-24). Finished items and their history are in
[`docs/archive/project/engine-work-5.2-to-6.5.1.md`](../archive/project/engine-work-5.2-to-6.5.1.md).

Rule for turning a feature on in a game: it draws without errors on a real GPU, the look matches, and the frame rate is at
least 0.92 times what it was. Until then it stays behind a flag (`?backend=`, `?worker=1`, `?gamut=p3`, `?vsm=1`).

All numbers: one Apple M6 Mac, uncapped frame time, medians of alternating runs. No Windows, phone or headset GPU was tested.

## Speed

Motion blur, Iron Crown and worker rendering are closed at their measured limits (2026-12-24); reopen one only with a new idea.

- **Motion blur: closed.** It adds about 3% per drawn frame in Heatsink and its port on WebGPU, under the 5% goal, and 4 to 7% in Roadster Rush,
  where the page's main thread is the limit. On WebGL2 it added about 18% there in the last standard run. It stays off in the games.
- **Iron Crown: closed, the engine did not get slower.** In normal play 6.6.1 drew 48.6 frames a second and 6.6.0 49.5 (0.98, WebGPU, ten
  alternating rounds; an earlier run gave 0.96). The game draws only when a 1/60 s step is due, so in the uncapped test browser a frame that ends
  early waits for the next step. With a test switch that draws on every turn, 6.6.1 reached 94.8 a second and 6.6.0 69.3 (1.37, six rounds).
  A change that leaves the reflection-guide attachments out of draws that do not write them did not help in normal play (48.4), so it is not
  merged; it is on the branch `webgpu-guide-omit`. In the earlier 6.6.1 against 6.6.0 test Slingshot Siege and Ramayan drew 4% more, Heatsink 11%
  and Drift and Deliver 20%.
- **Worker rendering: closed as opt-in.** In 6.6.1 it is the 6.6.0 worker. A finished change that starts the next frame at once is on the branch
  `worker-pacing` (first commit d5da7276c2; the last commit there is unverified): Aura Diamond 0.975, Bellkeeper's Walk 0.98 and Ramayan 0.976 of the page's frames, four rounds each. Before it is
  merged, compare page and worker pictures in the eight games not yet compared. Two games stay below 0.97: Lamplight Line 0.95, whose worker thread
  is about 99% busy, and Bunker Zero 0.93, whose blurred HUD panels are drawn again on every page repaint (1.01 with the HUD hidden).

## WebGPU

- **Speed goal met in 6.6.1:** every showcase game draws at least 0.92 of its WebGL2 frames and defaults to WebGPU.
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
