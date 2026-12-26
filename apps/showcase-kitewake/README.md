# Kitewake

Follow the gold shards across three chains of islands. Fire a flare when the lantern is in range to raise the bridge. On Storm ridge, jump the red shots, fire while the sentinel's core glows mint, then land on the last island. Each shard counts once. Falls return the fox to the latest checkpoint.

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move left or right | A / D or ← / → | Stick |
| Move away or toward | W / S | Stick |
| Sprint | Shift | Run |
| Jump higher | Hold Space | Hold Jump |
| Vault | Hold ↓ and jump | Hold Dive and jump |
| Dive in midair | ↓ or X | Dive |
| Fire an auto-aimed flare | F | Flare |
| Pause, restart, camera, mute | P or Esc, R, C, M | Top bar |

Run `pnpm exec vite --config apps/showcase-kitewake/vite.config.ts` from the monorepo root. The gallery route is `/apps/showcase-kitewake/`. Add `?autoplay=1` for an input-driven run or `?manual=1` to step the simulation through `window.__AURA_KITEWAKE__`.

## Renderer migration

The reference at revision `d8b1869a3e3fa6ecd89d65b9a7074b00226930fc` has one inline script that acquires WebGL2 directly. It calls shader creation, indexed and non-indexed drawing, animation frame scheduling and Web Audio APIs. No Three.js import, renderer, loader or composer was found. The Three.js codemod has no applicable module. This is an independent implementation with original art and layouts. No third-party source, characters, maps, sound or trailer files are bundled.

| Responsibility | Implementation |
| --- | --- |
| Graphics context, render passes, frame scheduling | `createAuraApp`, `app.onFrame` and `warmPrograms` in the view and shell |
| Meshes, shaders, batch drawing | Native PBR materials, groups, primitives, instanced rain and cloud banks in `art.ts` and `view.ts` |
| Camera and lighting | Perspective follow camera with a wider framing option, outdoor lighting and changing skies |
| Physics and interactions | Route-local 60 Hz simulation in `sim.ts` for depth movement, lifts, traction, projectiles and checkpoints |
| Controls and sound | Action bindings, four-button touch layout and procedural effects in `main.ts` |

The three authored weather states change by stage. Flares target the lantern and sentinel automatically. The route omits free-aim surface picking, spreading fire, crowds, a character inspection lab and a free-orbit camera.

Run `pnpm exec vitest run tests/unit/kitewake.test.ts tests/unit/kitewake-art.test.ts` to exercise movement, combat, recovery, replay and scene lighting. The scene uses procedural geometry throughout. No external model files are required.
