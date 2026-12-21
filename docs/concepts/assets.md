# Assets

> In three.js a model is a path string that loads from any URL and fails at run time. In Aura3D `assets add` hashes each file and generates typed keys, so `model(assets.robot)` is a typed reference and a missing asset is a compile error.

Aura3D uses a bring-your-own-assets pipeline with three parts:

- **`@aura3d/cli`** finds, converts, generates, admits and validates files. It
  writes `aura.assets.json` (source, licence, author, sha256, role, quality,
  bounds, materials, clips) and generates `src/aura-assets.ts`.
- **The typed manifest** (`aura.assets.json` plus `src/aura-assets.ts`) is the
  contract. Every admitted file sits under `public/aura-assets/` with its hash.
- **The runtime** (`@aura3d/engine`, backed by `@aura3d/assets`) loads only what
  the manifest declares, checks the sha256, and reports load state in
  `app.diagnostics().assets`.

```bash
npx @aura3d/cli@latest assets add ./assets/robot.glb --name robot
```

```ts
import { createAuraApp, lights, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", { scene: scene().add(model(assets.robot)).add(lights.studio()) });
```

Agents reference generated ids such as `assets.robot` and never invent a path.

## Boundary

The asset boundary is `@aura3d/engine` (`model`, `defineAuraAssets`,
`defineModelAssets`) and `@aura3d/engine/assets` for runtime loading, and
`@aura3d/cli` for project asset admission and validation. Asset search runs at
build time through `@aura3d/asset-index`; nothing is fetched from an
Aura-hosted catalog at runtime, and a missing production asset is reported, not
silently replaced. Claims about format support or loader behaviour must cite
the specific package API and test that backs them.

## Current Limits

- `assets resolve` covers open, licence-clear sources only; most catalog
  "characters" are not usable acting characters ([typed asset readiness](../api/assets.md#character-catalog-reality)).
- Non-glTF importers convert a documented subset of each format and report
  every loss as a diagnostic; parity is partial.
- `assets generate` and `animation generate` are paid fal.ai calls that need
  your own key; their output is admitted as `candidate`, not `release`.
- CDN upload and hosting are yours: `check-deploy` checks the build output,
  and `--public-path` on `assets add` sets the served URL.

Next: [asset docs index](../assets.md), [asset workflow](../agents/asset-workflow.md).
