# Assets

In Aura3D a model is a typed reference, not a URL string. `aura3d assets add`
copies the file under `public/aura-assets/`, records its sha256, source and
licence in `aura.assets.json`, and generates `src/aura-assets.ts`. Scene code
writes `model(assets.robot)`; a missing key is a compile error, and the runtime
verifies the hash when it loads the file.

```bash
npx @aura3d/cli@latest assets resolve "street lamp" --role prop --dry-run   # project asset, open source, or a primitives recipe
npx @aura3d/cli@latest assets add ./assets/robot.glb --name robot            # a file you already have
npx @aura3d/cli@latest assets validate --source --release                    # licence, provenance and source gates
npx @aura3d/cli@latest check-deploy --dist dist                              # every hashed file is in the build
```

## Pipeline

1. **Find**: `assets resolve` tries the project's admitted assets, then open
   licence-clear sources, then prints a procedural recipe. `assets search`
   lists candidates yourself. There is no hosted catalog.
2. **Bring in**: `assets add` for GLB/glTF, textures, environments, audio,
   navigation, LUTs and scalar volumes. Other model formats go through
   `assets convert` first.
3. **Generate (paid)**: `assets generate` and `animation generate` call fal.ai
   with your `FAL_KEY` when no open asset fits. `--dry-run` prints the cost.
4. **Prepare**: `assets optimize`, `assets normalize`, `assets slim`,
   `assets merge-clips`, `animation import`, `assets repair-skin`.
5. **Check**: `assets inspect`, `assets validate` (`--release`, `--skin`,
   `--pbr`, `--route`), `assets validate-game`, `assets validate-animation`.
6. **Use**: `model(assets.<key>)` from `@aura3d/engine`.
7. **Ship**: `check-deploy --dist dist` (add `--release`, `--browser`).

## Asset docs

| Doc | What it covers |
| --- | --- |
| [Asset workflow](agents/asset-workflow.md) | The step-by-step path: resolve, search, admit, convert, generate, optimise, characters and clips. |
| [Asset selection](agents/asset-selection.md) | Which source to use for which role, and the evidence a primary asset needs. |
| [Typed asset readiness](api/assets.md) | Manifest fields, provenance flags, release validation, the character catalog reality. |
| [CLI asset tools](api/cli-asset-tools.md) | `optimize`, `merge-clips`, skin validation and repair, `convert`, paid generation, `normalize`, `slim`, `preview`, `animation import`, `check-deploy --browser`, `evidence judge`. |
| [CLI reference](api/cli-reference.md) | Every command and flag, generated from `aura3d help --json`. |
| [Assets concept](concepts/assets.md) | Where the CLI, the manifest and the runtime meet. |
| [Decoder deployment](assets/decoder-deployment.md) | Serving Basis, Draco and Meshopt decoders same-origin with `@aura3d/assets/vite`. |
| [glTF compression](assets/gltf-compression.md) | Draco, Meshopt and KTX2 decode paths. |
| [Native format conformance](assets/native-format-conformance.md) | Which importer and exporter combinations have fixtures, and their status. |
| [Native formats](api/native-formats.md) | The bounded importers and exporters in `@aura3d/assets`. |
| [Deployment](agents/deployment.md) | What `check-deploy` gates and how to ship a route. |

Packages: [`@aura3d/cli`](../packages/aura3d-cli/README.md),
[`@aura3d/assets`](../packages/assets/README.md),
[`@aura3d/asset-index`](../packages/asset-index/README.md).
