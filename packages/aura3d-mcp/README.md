# @aura3d/mcp

A stdio [Model Context Protocol](https://modelcontextprotocol.io) server for
coding agents working on Aura3D projects. It answers API questions from the
`@aura3d/*` packages installed in the project (not from memory), searches a
version-stamped bundle of the agent docs, and runs checks the agent would
otherwise skip: a static scene critic, material previews under three lighting
rigs, screenshot diffs, an automated playtest and a frame profiler. It also
serves the Animation Studio ExplainerMotion style packs and building-block
catalog.

## Install

Claude Code:

```sh
claude mcp add aura3d -- npx -y @aura3d/mcp
```

Any client that reads `.mcp.json` (Claude Code project scope, Cursor and others):

```json
{ "mcpServers": { "aura3d": { "command": "npx", "args": ["-y", "@aura3d/mcp", "--project", "/path/to/your/project"] } } }
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.aura3d]
command = "npx"
args = ["-y", "@aura3d/mcp", "--project", "/path/to/your/project"]
```

From a project that has `@aura3d/cli`, `aura3d mcp --project .` starts the same
server (it uses `node_modules/.bin/aura3d-mcp` when present, otherwise
`npx --yes @aura3d/mcp`). The package bins are `aura3d-mcp` and `mcp`.

Options and environment:

- `--project <dir>` or `AURA3D_PROJECT_DIR`: the project whose `node_modules/@aura3d/*`
  the tools read. Default: the server's working directory. Every tool also takes
  a `projectDir` argument.
- `AURA3D_MCP_DOCS_BUNDLE`: path to a different docs bundle JSON.
- `AURA3D_MCP_NO_NPX=1`: `scaffold` fails instead of falling back to `npx create-aura3d`.
- `AURA3D_CHROME` or `CHROME_PATH`: the Chrome used by the browser tools.

## What the tools need

- `get_symbol`, `get_recipe` and the version stamp read the installed packages:
  run `npm install` in the project first.
- `assets_resolve`, `assets_inspect`, `assets_generate` and `check_deploy` run
  the project's own `aura3d` binary; install `@aura3d/cli` as a dev dependency.
- `material_preview`, `screenshot_compare`, `playtest` and `profile_scene` drive
  headless Chrome: Playwright when the project has it, otherwise a local Chrome
  over the DevTools protocol.
- `animation_style_packs_list`, `animation_style_pack_get` and
  `animation_explainer_catalog` need nothing installed: the 24 style packs and the
  catalog ship inside this package (generated from the `animation-studio` template
  by `tools/style-packs/sync.mjs`).
- `assets_generate` with `dryRun: false` is a paid fal.ai call made by
  `aura3d assets generate` with your `FAL_KEY`; the default is a dry run that
  prints the cost.

## Tools

`tools/list` returns the 25 snake_case names below. `tools/call` also accepts the
dot aliases. Every answer starts with `[aura3d-mcp docs@<ver> | installed
@aura3d/engine@<ver>]` and is clipped to about 2,500 tokens.

| Tool | Alias | What it does |
| --- | --- | --- |
| `get_symbol` | | Exact public signature, doc comment, defaults and an example for an export of any installed `@aura3d/*` package (dotted names such as `AuraApp.onFrame` work; `subpath` picks an export subpath). |
| `search_docs` | | BM25 search over the docs bundle (`llms.txt`, quickstart, recipes, API signatures, three.js to Aura3D table, error codes); returns up to 8 passages with file paths. |
| `get_recipe` | | The best working scene source for a task, plus one-line signatures of the engine exports it uses. |
| `scaffold` | | Create a project from a `create-aura3d` template (installed copy, otherwise `npx create-aura3d`); writes `llms.txt` and the agent skills; does not install dependencies. |
| `assets_resolve` | `aura.assets.resolve` | Run `aura3d assets resolve --json` for a plain-language need and return candidates and the typed key to use. Dry run by default. |
| `assets_inspect` | | Run `aura3d assets inspect` on a local GLB/glTF: bounds, triangles, materials, textures, optional animation, skeleton, morph and licence detail. |
| `assets_generate` | `aura.assets.generate` | Run `aura3d assets generate <prompt> --name <name> --json` (kind, role, rig, size, style, out dir). Dry run by default; pass `dryRun: false` to pay and admit. |
| `check_deploy` | `aura.deploy.check` | Run `aura3d check-deploy --dist <dir>` (optionally `--release`) and return `ok`, failures and warnings. Build first. |
| `explain_error` | | Cause and fix for an Aura3D error or warning code from [`docs/agents/error-codes.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/error-codes.md); a whole console line works. |
| `scene_check` | `aura.scene.check` | Static critic over a file or `src/` before opening a browser: three.js runtime imports, invented asset URLs, blowout and dark-scene risk, missing `dispose()`, manifest drift, silent no-op primitive options. Returns a score and issues. |
| `material_preview` | `aura.material.preview` | Three Lights Check: render a material preset, custom PBR JSON, or a live URL or `dist/` route under `afternoon-sun`, `backlight` and `dusk` in headless Chrome, and return luminance, clipping and dynamic-range metrics with fixes. |
| `screenshot_compare` | `aura.screenshot.compare` | Capture 3 viewpoints (or 1 frame) from a URL or `dist/` and diff against baseline PNGs: RMSE, MAE, changed-pixel share, luminance delta, clipping regression. |
| `playtest` | `aura.playtest` | Boot a URL or `dist/` route, replay scripted or default keyboard and pointer input, and report console, page and HTTP errors, canvas rendering, before/after pixel diff (`deadControls`, `softLock`), `__AURA3D_GAME__` / `__auraShowcase` state and Web Audio state (`silentAudio`). |
| `profile_scene` | `aura.profile` | Sample 60+ rAF frame deltas (p50, p95, p99, fps), read Aura3D diagnostics (draw calls, triangles, backend, programs, textures, post passes, memory) and return hotspots ranked by estimated savings. |
| `reference_grid` | | Overlay calibrated metric grid lines, tick labels, optional vanishing guides and silhouette bounds on a reference PNG (or a blank blueprint canvas) for proportion-locked modelling; writes PNG and SVG. |
| `compare_takes` | | Compare 2 or more named camera takes from PNGs and telemetry you pass in: contact-sheet PNG, frame-time and draw-call deltas, luminance and pixel-diff metrics. It does not capture frames itself. |
| `animation_style_packs_list` | | List the Animation Studio ExplainerMotion style packs (id, title, tagline, category, supported aspects). Optional `category` (`product`, `shorts`, `science`, `documentary`, `history`, `data`, `engineering`, `storybook`) and `query` (case-insensitive text over id, title and tagline). Apply one with `aura3d animation scene style apply <id>`. |
| `animation_style_pack_get` | | The full JSON of one style pack by `id` (required): palette, typography, set and post pass, camera grammar, caption preset, transition, overlays, 3D explainer kinds, score bed, Foley map, 6-beat shot grammar, pacing rules and thumbnail layouts. An unknown or missing `id` returns an error listing the valid ids. |
| `animation_explainer_catalog` | | No inputs. Lists the ExplainerMotion building blocks: the 21 overlay kinds and the data payload types each accepts, 9 3D explainer beat kinds, 16 Foley SFX, 8 score beds, 8 caption presets, 10 transitions, Foley triggers, thumbnail layouts and the `scene` CLI verbs. |
| `animation_look_recipes_find` | | Up to three look recipes that match a visual brief, to apply with `aura3d looks apply <id>`. |
| `animation_look_recipe_get` | | One look recipe as JSON, with the overrides for its control take. |
| `episode_look` | | A one-line-per-item summary of the working episode document. |
| `episode_inspect` | | The value at a JSON pointer in the document, with its schema and allowed values. |
| `episode_patch` | | Applies a JSON Patch, validates the result and keeps an undo step; a rejected patch changes nothing. |
| `episode_frame` | | One preview frame on a real-GPU render host, or the command to run elsewhere. |

## Resources

`resources/list` exposes four docs from the bundle:

| URI | Content |
| --- | --- |
| `aura3d://llms.txt` | Aura3D in one page for agents. |
| `aura3d://docs/threejs-to-aura3d` | Each three.js idiom and the Aura3D call to write instead. |
| `aura3d://docs/api-signatures` | Generated signature tables of the public engine API. |
| `aura3d://docs/error-codes` | Cause and fix for every Aura3D error and warning code. |

## Related

- [`@aura3d/cli`](../aura3d-cli/README.md): the CLI the asset and deploy tools call.
- [Agent docs](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md): the source of the docs bundle.
