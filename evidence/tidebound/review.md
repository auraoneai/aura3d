# Tidebound evidence review

Claim label: **playable — software-WebGL2 and M4 Max real-GPU verified**. The final custom water is visually compared in `screens/final/water-side-by-side.jpg`. Real-GPU performance and pixel parity are not claimed.

## Pre-registered rubric

| Check | Pass condition | Evidence |
|---|---|---|
| Opening frame | Non-blank 1280×720 frame; island, workshop, dock, skiff, lagoon, and HUD are visible | `opening.jpg`, pixel stats, draw calls |
| Fishing presentation | Boat, angler, fish, bobber, and line are visible in their intended states | `waiting.jpg`, `hooked.jpg`, `catch.jpg` |
| Full loop | Scripted input reaches cast → hook → jump → landing → catch, then reset returns to foot/free with 5 bait | `@@TB_STATE` records, browser assertions |
| Shop | Opens from spawn, shows four purchase rows, supports keyboard/click input, manages focus | `shop.jpg`, DOM assertions |
| Mobile | 390×844 has no horizontal overflow; core HUD and actions remain in frame | `mobile-opening.jpg`, overflow assertion |
| Autoplay | `?autoplay=1` reaches a catch, holds results, restarts, and begins run 2 | `@@TB_AUTOPLAY` record |
| Runtime health | Draw calls > 0, no engine diagnostics errors, no unexpected console/page errors | art evidence, browser error audit |

## Verdict

All seven pre-registered checks passed. The mismatched GLB/PBR asset pass was reverted; the final build restores the original cohesive procedural skiff, angler, shack, dock, mangroves, palms, rocks, and fish. The final real-GPU capture reached a catch, held results, restarted into run 2, showed the touch layer at 390×844, and recorded zero console errors, exceptions, or network failures. Local reference-style water motion measured 5.298 across fixed steps. The final remote software-WebGL suite passed 2/2 with a 14.012 water-motion delta, full catch/reset, mobile layout, and autoplay run 2/restart 1. Production smoke passed after deployment.

## Visual parity revision

The original opaque/striped water was removed. The final scene uses Aura3D world water with corrected NDC depth packing, scene refraction, planar reflection, five-wave swell, reference-style procedural wind normals, fine scattered Voronoi caustics, ripple contrast, sun glitter, and guarded shoreline/crest foam. The original procedural models remain intact. The reference capture is `screens/final/reference-lagoon.jpg`; the final comparison is `screens/final/water-side-by-side.jpg`. This is a reference-style pipeline, not a pixel-parity claim. Final local captures are in `screens/final/`; the render audit recorded 313 draw calls, 328,165 triangles, a 5.298 water-motion delta across fixed steps, and zero runtime errors.

## Evidence boundary

- Remote ACR Chromium uses SwiftShader. It proves correctness, draw output, and deterministic state transitions; it does **not** prove real-GPU performance or 120 Hz feel.
- The reference game was used only for mechanics, timing, controls, and state transitions. Tidebound's name, copy, species, environment, models, HUD, and presentation are original.
