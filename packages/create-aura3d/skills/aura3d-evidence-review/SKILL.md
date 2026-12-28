---
name: aura3d-evidence-review
description: Reviews Aura3D work before it is called done, public, or shippable by collecting route-health, screenshots, visual QA, asset release checks, and `check-deploy` output, then choosing a claim label through a capped critique loop. Use when finishing a route or template, writing README or showcase claims, comparing candidate assets from different sources, writing manifest thumbnails (CPU base-colour previews) with `assets thumbnail` or `assets preview`, or running `assets validate --release` and `check-deploy`.
when-to-use: Before calling work done, public or shippable, and before any README, showcase or release claim.
compatibility: [real-gpu, remote-render]
related-skills: [aura3d-art-direction, aura3d-performance, aura3d-assets]
---

# Aura3D evidence review

Every shipped claim carries its evidence. This skill turns a finished change
into an evidence bundle and one claim label — claim labels live here only; other
skills link to them, never restate or reinterpret them. Label meanings and the
benchmark exception are in [boundaries](../aura3d-core/references/boundaries.md).

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` and confirm `assets validate`,
   `assets thumbnail`, and `check-deploy` are listed.
2. Read `package.json` scripts. Templates gate on `npm run build` and
   `npm run test` (route-health and screenshot specs under `tests/`).
3. Read `aura.assets.json` and `src/aura-assets.ts` so you know which typed
   assets the route claims.
4. Decide the mode. Benchmark mode: run `npm install && npm run build`, report
   the output and the runner-owned capture command, then stop. Skip every
   step below.

## Procedure

1. Pre-register the rubric before looking at output. Write 3 to 6 checks
   taken from the prompt and the claim you intend to make, for example
   "product centered and seated", "studio lighting visible", "metal and rubber
   read differently". Add the role evidence from `aura3d-assets`.
2. Run the local finite gates.

   ```bash
   npm run build
   npx @aura3d/cli@latest assets validate --source --no-placeholders --require-license
   npx @aura3d/cli@latest assets validate --release
   npx @aura3d/cli@latest check-deploy --dist dist --release
   ```

   Read `failures` in the JSON, not only the exit code. Keep the reports.
   With `@aura3d/mcp` connected, close the loop via `scene_check`, Three-Lights
   `material_preview`, `screenshot_compare`, headless WebGPU `playtest` (replaying
   `game.record()` / `game.replay()` tapes for soft-locks, dead controls, and
   silent audio), `profile_scene` (ranked ms-savings), and `check_deploy`.
   Static `check-deploy` covers assets/provenance only; `assertAuraScreenshotNotBlank`
   and `assertAuraRouteReady` from `@aura3d/engine/devtools` prove pixels inside
   the browser gate.
3. Run the browser gate (`npm run test`, a Playwright suite) on a remote runner,
   never in the local agent process, never as local Playwright, never through
   GitHub Actions. In the Aura3D repository:
   `RUN_ID=ev-1 SPECS="tests/browser/<route>.spec.ts" tools/remote-acr/run.sh`
   (artifacts in `tests/reports/remote-acr/ev-1/artifacts/`). It writes route-health output and
   `tests/reports/screenshot.png` plus pixel metrics. Capture desktop and
   mobile viewports and retain the PNGs with hashes.
   Games and simulations: drive the page through `installQaHooks`
   (`window.__AURA_<NAME>__.stepFrames/state/replay`) and compare the `state` hook with a
   recorded reference whose tolerance comes from two independent sessions.
   Test the **production build**, not the dev server: bundling can drop modules
   and the production bridge refuses unhashed model URLs, so assert a non-blank
   canvas, `drawCalls > 0`, zero console errors and 200 for every asset URL. A
   state hook that advances proves nothing about pixels (a page can run its
   simulation under a black canvas).
   For WebGPU, record the selected backend and adapter. Compare a browser
   screenshot with `await app.capture?.({ type: "png-blob" })` at the same
   paused frame when available. A good readback with only the HUD visible in
   the screenshot still fails presentation. Run the
   [native clear control](https://github.com/auraoneai/aura3d/blob/main/tests/browser/native-webgpu-compositor.spec.ts)
   on the same runner with `AURA3D_WEBGPU_VENDOR` set to the physical vendor.
   A skipped control leaves compositor behavior unverified.
   Software GL (SwiftShader) proves correctness and draw-call counts only. Ship
   the safety net (`installSafetyNet`, `?diag=1`, black-frame self-heal) on any
   route you deploy, ask for a real-device `?diag=1` screenshot before claiming it
   works on GPUs, and label software-only runs as such.
4. For kit-based or prompt-plan scenes, collect structured evidence:
   `collectAuraSceneEvidence(scene)` for bodies, cameras, clips, and asset
   provenance; `app.diagnostics().look` (resolved look, expansion, lint
   findings); and `compilePromptPlan(plan).report.repairHints`. Structural
   name heuristics exist under `structuralQA.*` — they are diagnostics, never
   acceptance evidence.
5. Open the screenshots yourself and grade each rubric item `pass`, `warn`,
   or `fail` in one batch. Every verdict cites a file: a PNG, a report field,
   or a validation failure line.
6. Critique loop, at most 6 rounds for visual findings (the look-dev loop).
   For each `fail`, apply the highest-leverage fix — lint codes first, then
   the lowest rubric category (a repair hint, the matching scene kit, a better
   typed asset), rerun only the affected gates, and regrade. Do not change
   labels, rubric items, or thresholds to make a round pass.
7. Grade cinematic scenes on the ladder: L0 text only, L1 primitive sketch,
   L2 asset-backed draft, L3 realtime cinematic scene, L4 production handoff.
   Only L3 or better is public product proof.
8. Parity and look claims against an original: report a seeded, randomised
   blind A/B judge as identification accuracy against chance (50%) with trial
   count and seed, and say it is a model's judgement, not a human's. "Same game
   design" and "indistinguishable" are different claims; never say pixel parity
   from histograms and a judge. Bake-offs: when comparing candidates from different sources,
   use one brief, one rubric, one camera and lighting setup, and the same
   gates for both. Report both verdict sets and pick on evidence, not source.
9. Thumbnails and posters: `npx @aura3d/cli@latest assets thumbnail` writes
   manifest thumbnails as CPU base-colour previews (bind pose, base colour,
   flat lambert in Node; no lighting, PBR or GPU), and `assets preview` draws
   front, side, back and three-quarter sheets the same way. Label both "CPU
   base-colour preview"; they catch wrong facing, scale or missing textures but
   never prove the look. The poster is the screenshot spec output from the
   browser gate. Marketing previews use a static approved poster unless the
   live embed passes the same gates as the route.
10. Choose the label and write the claim at exactly that strength. Record
    the prompt, typed asset keys, screenshot paths, route-health report,
    verdicts, label, and next action.
11. A video you ship: run `npx @aura3d/cli@latest film qa out.mp4` (needs `ffmpeg` and `ffprobe`) and keep the
    `--json` report. It fails on unsafe flashing; a pass is evidence, not a safety certification.

## What does not count

- blank, cropped, tiny, or unreadable screenshots, or PNG size alone;
- renderer-internal imports offered as root API proof;
- CSS, DOM, or canvas stand-ins for particles, bloom, lighting, or labels;
- stale route-health that names assets the source no longer uses;
- `structuralQA`/`visualQA` name-heuristic output as acceptance evidence — it
  diagnoses, it does not prove pixels;
- an in-repo scorer as release proof (use a neutral human or opposite-vendor
  model reviewer);
- a report generated with missing evidence inputs, even when it exits 0;
- software-GL frames offered as proof of real-GPU behaviour;
- a CPU base-colour preview or thumbnail (`assets preview`, `assets thumbnail`)
  offered as a render, a poster, or lighting and material evidence;
- a live smoke that only checks the simulation state advanced.

## Stop and report

- A gate command is missing from the installed CLI or scripts: label the
  work `blocked`, name the missing gate, and do not substitute a weaker check.
- `assets validate --release` lists provenance failures: label `prototype`
  until durable evidence exists.
- After 6 critique rounds any rubric item still fails: stop, report the
  failing items with their evidence, and label `prototype`.
- Browser evidence could not be captured (no capture runner available): the
  claim stays `prototype` AND the report names which look-dev loop step
  failed (capture, judge, or lint); do not describe visual results you did
  not see.
- The claim needs WebGPU, PBR, postprocess, skinned animation, morph, or game
  runtime proof and the pixels do not show it: remove the claim.

## References

- [Boundaries](../aura3d-core/references/boundaries.md)
- [QA and replay kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/qa-kit.md)
- [Runtime safety net](https://github.com/auraoneai/aura3d/blob/main/docs/api/safety-net.md)
- [Verification](https://github.com/auraoneai/aura3d/blob/main/docs/agents/verification.md)
- [Lessons learned and new-game checklist](https://github.com/auraoneai/aura3d/blob/main/docs/agents/lessons-learned.md)
- [Rendering proof required](https://github.com/auraoneai/aura3d/blob/main/docs/agents/rendering-proof-required.md)
- [Art direction and look checklist](https://github.com/auraoneai/aura3d/blob/main/docs/agents/art-direction.md)
- [Deployment](https://auraone.ai/aura3d/docs/deployment)
