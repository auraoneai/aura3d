# Workflows

Repeatable processes for building, converting, checking and shipping Aura3D games and apps. For building a new game start at [build-a-browser-game.md](../guides/build-a-browser-game.md); for shipping rules see [shipping-and-deploy.md](../agents/shipping-and-deploy.md).

| Doc | What it covers |
| --- | --- |
| [game-conversion-playbook.md](game-conversion-playbook.md) | Moving an existing browser game onto Aura3D: deterministic reference capture, typed contract, differential tests, render parity gates, art pass, real-device checks. |
| [game-names.md](game-names.md) | The live game roster: public names, app folders, URLs, genres and naming rules. Generated data: `game-inventory.json` (`node tools/site/gen-game-inventory.mjs`). |
| [game-portfolio-consolidation.md](game-portfolio-consolidation.md) | Historical record of the retired game portfolios and the Crayon port roster. |
| [render-gate-motion.md](render-gate-motion.md) | The multi-frame motion check of the release render gate (`tools/release/render-gate/`). |
| [elevenlabs-game-audio.md](elevenlabs-game-audio.md) | Generating and wiring music and sound effects for live games through Prism (`tools/audio/elevenlabs-game-audio.mts`). |
| [animation-episode-production.md](animation-episode-production.md) | Prompt to rendered episode with the `animation-studio` template. |
| [product-and-authoring-workflows.md](product-and-authoring-workflows.md) | `@aura3d/workflows`, `@aura3d/product-studio` and `@aura3d/editor-runtime` at a glance. |

Worked examples: [../examples/README.md](../examples/README.md) and the Aura Slam 3D conversion record [../aura-slam/ARCHITECTURE.md](../aura-slam/ARCHITECTURE.md).

Historical records (4.x, kept for their section ids): [threejs-parity-gaps.md](../archive/workflows/threejs-parity-gaps.md), [aura3d-vs-threejs-matrix.md](../archive/workflows/aura3d-vs-threejs-matrix.md), [aura3d-only-audit.md](../archive/workflows/aura3d-only-audit.md). The current three.js comparison is [aura3d-vs-threejs.md](../aura3d-vs-threejs.md).
