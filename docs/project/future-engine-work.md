# Future engine work

What is still open in the engine after 6.5.2 (2026-12-23). Finished items and their history are in
[`docs/archive/project/engine-work-5.2-to-6.5.1.md`](../archive/project/engine-work-5.2-to-6.5.1.md).

Rule for turning a feature on in a game: it draws without errors on a real GPU, the look matches, and the frame rate is at
least 0.92 times what it was. Until then it stays behind a flag (`?backend=`, `?worker=1`, `?gamut=p3`, `?vsm=1`).

All numbers: one Apple M6 Mac, uncapped frame time, medians of alternating runs. No Windows, phone or headset GPU was tested.

## Next feature release

- **Publish the decal `texture`, `fade` and `fadeOut` options** of `app.effects.decal`. They work at run time and Aura Hoops
  uses them, but they are not in the public types yet.
- **Publish `occlusionPolicy` on the label type.** It works since 6.5.3 but is not in the public types yet.

## Speed

- **Motion blur adds 5 to 7% per drawn frame on WebGPU** in four games and 21% in Roadster Rush on WebGL2, just above the 5% goal, so it
  stays off in the games. What is left on WebGPU is about 1 ms, mostly GPU time in the final blur step. Storing depth with the velocity saves
  about 4% but changes the picture slightly.
- **Worker rendering presents fewer frames than the page in most games** (between +6% and -24% in ten games) and input delay
  rises. The cause is not found. It stays opt-in.

## WebGPU

- **WebGPU draws fewer frames than WebGL2 in some games**, mostly the racing and runner games with many draws (0.8 to 0.9 times). They
  default to WebGL2 until it reaches 0.92.
- **Aura Hoops drew an all-white WebGPU canvas once** on 6.5.1. It did not happen again in about 60 loads. No cause is known.

## Building apps

- **New projects move to Vite 8 in the next release.** Building a template then needs a 125 MB Node heap instead of 1.35 to 1.7 GB. It is
  finished and tested (commit 140e2c3a30) but adds a public option and changes builds for people already on Vite 8, so it is not in a patch.
- **Template browser specs:** framing values are out of date in several templates, and `character-controller` and `fighting-game` look for a
  model the template does not have. Eight templates set `data-aura3d-ready` before the first complete frame.

## Showcase games

- **Soundglass's cream title is almost unreadable** on the near-white backdrop that its default studio HDRI brings. The website serves that
  file, so visitors would see it. The game is not on the site yet.
- **Soundglass before it goes public:** use the engine's audio instead of its own `AudioContext`
  (`audio-context-ownership.test.ts`), and stop importing the root `vite.config`, so it builds on its own from the packed engine.
- **Tidebound on WebGPU:** 2 of 3 starts drew nothing with Chrome's frame cap off, though all 26 starts at a normal frame rate worked. It
  stays on WebGL2 until the stall is understood.

## Agent efficiency

- **E1, exact signatures plus a screenshot on every render: closed, not shipped.** Two rounds of 15 runs per arm. On published 6.5.2
  median turns fell from 23 to 18 and input tokens from 962K to 679K, but the visual gain of the first round did not repeat (5 of 15
  blind pairs won), one follow-up check was lost, and the cost did not fall ($12.50 against $12.09). Results:
  `tools/agent-eval/c1/README.md`.
- **Stacker follow-up check `pausedFreezesSlab`** failed two runs with nearly the same value, though in the second the game's code stops all motion while
  paused. Find out why before the stacker task is used again.

## Kept off on purpose

- `world.grass` in Aura Links, Aura Diamond and Where the Wind Wanders: it costs under 2%, but adds specks or looks worse than the
  ground those games already have.
- `shadows.vsm` in the games: it costs about the same as the default cascades, and no visible gain has been shown there.
