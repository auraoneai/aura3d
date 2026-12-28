# create-aura3d

Scaffold an Aura3D browser app or game in one command. You get a Vite +
TypeScript project on `@aura3d/engine`, typed GLB/glTF assets in
`src/aura-assets.ts`, Playwright route-health and screenshot specs, and agent
files (skills, `llms.txt`, `AGENTS.md`, `.mcp.json`) for coding agents.

```bash
npx create-aura3d@latest my-app --template starter-product
cd my-app
npm install
npm run dev
```

With no `--template`, you get `product-viewer`. With no directory, the project
is written to `aura3d-app/`.

## Templates

There are 26 templates. The [template catalog](https://github.com/auraoneai/aura3d/blob/main/docs/templates/create-aura3d-templates.md)
describes each one and has a "which template should I pick" table.

| Purpose | Templates |
| --- | --- |
| Starter scenes (smallest, start here) | `starter-product`, `starter-outdoor`, `starter-interior`, `starter-game`, `starter-presentation` |
| Products and viewers | `product-viewer`, `premium-product-viewer`, `asset-inspector`, `character-viewer`, `material-authoring` |
| Scenes | `cinematic-scene`, `architecture-interior`, `postprocess-scene`, `large-scene`, `procedural-scene`, `custom-scene` |
| Games | `mini-game`, `racing-starter`, `falling-blocks-starter`, `fighting-game`, `arena-shooter`, `character-controller` |
| Animation production | `animation-studio`, `animation-channel`, `prompt-animation-channel`, `episode-builder` |

`npx create-aura3d@latest --help` prints the same list. The retired
`three-compat-*` names still scaffold the renamed template and print a
deprecation warning (for example `three-compat-large-scene` gives `large-scene`).

## Flags

| Flag | Default | Effect |
| --- | --- | --- |
| `<dir>` (first non-flag argument) | `aura3d-app` | Target directory. Created if missing. |
| `--template <name>` | `product-viewer` | Template to copy. Unknown names exit 1 and list the valid ones. |
| `--agent claude\|cursor\|copilot\|generic\|all` | `all` | Which agent clients get skill folders. |
| `--skills core\|all\|none` | `core` | `core` = the five core skills plus the template's own skills; `all` = every bundled skill; `none` = no skills. |
| `--no-agent` | off | Skip skills, `llms.txt`, agent docs and `.mcp.json`. |
| `--spec <file>` | | Compile an `aura3d-showcase-spec/1.0` JSON file into a showcase route instead of copying a template (used for the repo's showcase apps). Prints a JSON report; exits 1 if blocked. |
| `-h`, `--help` | | Usage and the template list. |

Subcommand: `create-aura3d install-look-assets [project-dir]` (see below).

## What it writes

1. **The template** (`src/`, `tests/`, `index.html`, `vite.config.ts`,
   `playwright.config.ts`, `package.json`, `README.md`, `AGENTS.md`,
   `aura.assets.json`, `public/aura-assets/`). `node_modules`, `dist` and
   `test-results` are never copied. Every `@aura3d/*` dependency is pinned to
   this release.
2. **Large template binaries.** Models and sounds of 256 KB or more are not in
   the npm tarball; they are listed with size and sha256 in
   `template-assets.json`. The CLI downloads any missing ones from this
   version's tagged GitHub source (jsDelivr as fallback) and writes each file
   only if size and sha256 match. On failure it exits non-zero and names the
   files; run again when online, or set `AURA3D_TEMPLATE_ASSET_BASE` to a
   mirror of `packages/create-aura3d`.
3. **Look assets.** If `src/` calls `looks.preset`, `looks.nodes`,
   `compilePromptPlanV2` or `promptPlanToSceneV2`, the CC0 HDRIs and their
   attribution go to `public/hdri/`, and the `studio`, `outdoor`, `sunset`,
   `night` and `indoor` environment probes go to `public/aura-environments/`.
4. **Agent skills** (unless `--no-agent` or `--skills none`) for each selected
   client: `.claude/skills/`, `.cursor/skills/`, `.github/skills/` (copilot),
   `.agents/skills/` (generic). The core set is `aura3d-core`,
   `aura3d-art-direction`, `aura3d-assets`, `aura3d-evidence-review` and
   `aura3d-scene-authoring`; each template adds its own (for example the game
   templates add `aura3d-browser-game` and `aura3d-game-art`).
5. **`llms.txt`** and **`docs/agents/`** (`api-signatures.md`, `recipes.md`,
   `threejs-to-aura3d.md`) at the project root.
6. **`.aura3d-skills.json`**, a ledger of sha256 hashes. Re-running the
   command updates files you have not edited and skips files you changed
   (reported as `skippedUserModified`).
7. **`.mcp.json`** for `--agent claude`, `cursor` or `all`, registering the
   Aura3D MCP server (`npx -y @aura3d/mcp`). An existing `.mcp.json` is kept.

The command prints a JSON result with `targetDir`, `template`, `files`,
`agentSkills` and any assets it fetched or failed to fetch.

## Template scripts

Every template has `npm run dev`, `npm run build` (typecheck, then
`vite build`) and `npm run preview`. In most templates `npm run test` prints a
note that browser specs run on a remote runner and then typechecks;
`npm run test:browser` runs the Playwright route-health and screenshot specs.
`animation-studio` has its own pipeline scripts instead, including a QC step that
checks the finished video for unsafe flashing; see its README.

## Add a real model

```bash
npx @aura3d/cli@latest assets add ./assets/sneaker.glb --name sneaker
npx @aura3d/cli@latest assets resolve "battle-worn knight helmet" --name helmet
```

Both commands update `aura.assets.json` and regenerate `src/aura-assets.ts`, so
scene code uses `model(assets.sneaker)` instead of a URL:

```ts
import { createAuraApp, effects, looks, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", {
  ...looks.appOptions("product-studio"),
  scene: scene()
    .add(looks.preset("product-studio"))
    .add(model(assets.sneaker))
    .add(effects.bloom({ intensity: 0.24 }))
    .add(effects.contactShadows({ intensity: 0.8 }))
});
```

No match in the catalog? Convert another format
(`npx @aura3d/cli@latest assets convert ./chair.fbx --out chair.glb`) or
generate a GLB (`npx @aura3d/cli@latest assets generate "<subject>" --name hero --dry-run`
prints the cost first). Before deploying, run
`npm run build && npx @aura3d/cli@latest check-deploy --dist dist`.

## Add look assets to an existing project

If you add a `looks.preset(...)` to a project whose template did not author a
look, copy the same HDRIs and probes in:

```bash
npx "create-aura3d@<your @aura3d/engine version>" install-look-assets .
```

Use the `create-aura3d` version that matches the project's Aura3D version. The directory defaults to the current one. The project's `package.json` must
declare an `@aura3d/*` dependency. Files go to `public/hdri/` and
`public/aura-environments/`; nothing is downloaded, identical files are kept,
and a conflicting file is reported instead of overwritten. The command does
not edit your scene. To stay offline, add `--offline --yes` to `npx` when that version is already in npm's cache.

## Programmatic API

```ts
import { CREATE_AURA3D_TEMPLATES, createA3DProject, fetchMissingTemplateAssets, installLookAssets } from "create-aura3d";

const result = createA3DProject({ targetDir: "my-app", template: "starter-product", agent: "claude", skills: "core" });
if (result.missingAssets.length > 0) await fetchMissingTemplateAssets(result, { version: "6.6.2" });
installLookAssets({ targetDir: "my-app" });
```

Other exports: `TEMPLATE_ALIASES`, `resolveTemplateAlias`,
`templateAliasWarning`, `writeAgentSkills`, `selectSkills`,
`readSkillsManifest`, `findBundledSkillsDir`, `AURA_AGENT_CLIENTS`,
`AURA_SKILLS_LEDGER`, the template-asset helpers (`readTemplateAssetManifest`,
`missingTemplateAssets`, `fetchTemplateAssets`, `templateAssetBases`,
`DEFAULT_TEMPLATE_ASSET_BASES`, `buildTemplateAssetManifest`), and the
showcase-spec validators (`probeShowcaseGameGeometry`,
`validateShowcaseAssetPairComposition`,
`validateShowcaseAssetPairCompositionFromDisk`).

## Links

- Template catalog: https://github.com/auraoneai/aura3d/blob/main/docs/templates/create-aura3d-templates.md
- Agent template guide: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Docs site: https://aura3d.auraone.ai/
- Engine: https://www.npmjs.com/package/@aura3d/engine
- CLI: https://www.npmjs.com/package/@aura3d/cli
- Repository: https://github.com/auraoneai/aura3d
