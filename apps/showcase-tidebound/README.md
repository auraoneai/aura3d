# Tidebound: Echo Lagoon

An original Aura3D coastal fishing game. Pilot a survey skiff from Mara's island workshop through a mangrove channel, cast into Echo Lagoon, land specimens, and reinvest the haul into bait, cooler space, line, and lure upgrades.

The reference game was used only to observe mechanics, timing, controls, and state transitions. Tidebound's name, copy, species, environment, models, HUD, and audio presentation are original.

## Play

- **WASD / arrows:** move on foot or steer the skiff.
- **Shift:** sprint on foot.
- **E:** open the tide shop, board, or step ashore.
- **Space:** cast; hold through the nibble/bite to set the hook; hold while hooked to reel.
- **1–4:** buy shop items.
- **H:** hide the HUD.
- **M:** mute.
- **R:** reset.
- **P / O:** toggle autoplay.
- **Touch:** the game kit dpad is bound to movement, cast, interact, and run.

The loop is endless: catch → auto-sell at the shop → upgrade → cast again. Missing the bite costs the already-consumed bait. If the player is stranded with no bait, no coins, and an empty cooler, Mara offers one free bait.

## Structure

- `src/game/contract.ts` — typed state, tuning, world layout, and pure helpers.
- `src/game/sim.ts` — seeded fixed-step simulation, boat/foot modes, fishing state machine, economy, and shop.
- `src/game/art.ts` — procedural Aura3D lagoon, island, dock, workshop, mangroves, skiff, angler, fish, line, and VFX.
- `src/game/hud.ts` — accessible resource HUD, catch card, and focus-managed shop.
- `src/main.ts` — game kit shell, camera, input, audio, autoplay, safety net, and QA hooks.

## Verification

```bash
node_modules/.bin/vitest run tests/unit/tidebound/sim.test.ts
pnpm --dir apps/showcase-tidebound typecheck
pnpm --dir apps/showcase-tidebound build
SPECS="tests/browser/tidebound.spec.ts" EXTRA_DIRS="apps/showcase-tidebound" RUN_ID="tidebound-1" tools/remote-acr/run.sh
```

The browser suite is remote-only. It proves software-WebGL2 correctness, draw output, the full catch loop, reset, mobile layout, and deterministic autoplay restart. It is not real-GPU performance evidence.
