# @aura3d/mcp

Closed-loop stdio [Model Context Protocol](https://modelcontextprotocol.io) server for Aura3D coding agents (`npx -y @aura3d/mcp` or `npx -y aura3d-mcp`).

Gives agents version-pinned, public-surface-only knowledge of Aura3D **plus** closed-loop visual, interactive, and performance verification: static scene critique, Three Lights Check material previews, baseline screenshot diffing, autonomous headless WebGPU playtesting, and ranked GPU frame profiling.

## Tools (14)

Every answer carries `[aura3d-mcp docs@<ver> | installed @aura3d/engine@<ver>]` and stays under 2,500 tokens. `tools/list` exposes clean MCP snake_case names; `tools/call` also accepts dot-style aliases (`aura.scene.check`, `aura.material.preview`, `aura.screenshot.compare`, `aura.playtest`, `aura.profile`, `aura.assets.resolve`, `aura.assets.generate`, `aura.deploy.check`).

| Tool | Dot Alias | Purpose |
| --- | --- | --- |
| `get_symbol` | — | Exact public signature, doc comment, defaults, and example from installed `@aura3d/*` `.d.ts` exports. |
| `search_docs` | — | BM25 search over `llms.txt`, quickstart, recipes, API signatures, three.js translation table, and error codes. |
| `get_recipe` | — | Best working Aura3D scene source for a task plus one-line signatures of its installed engine imports. |
| `scaffold` | — | Creates a project via `create-aura3d` (installed copy or `npx create-aura3d@latest`). |
| `assets_resolve` | `aura.assets.resolve` | Resolves a plain-language asset need via `aura3d assets resolve --json` (dry run by default). |
| `assets_inspect` | — | Inspects a local GLB/glTF via `aura3d assets inspect`. |
| `assets_generate` | `aura.assets.generate` | Wraps `aura3d assets generate <prompt> --name <name> --json` (dry run by default so agents preview cost first). |
| `check_deploy` | `aura.deploy.check` | Runs `aura3d check-deploy --dist <dir>` and returns `{ ok, failures, warnings }`. |
| `explain_error` | — | Cause and fix for every Aura3D error/warning code from `docs/agents/error-codes.md`. |
| `scene_check` | `aura.scene.check` | Static & look-lint critic before opening Chrome (Three.js leaks, invented URLs, blowout/dark-scene risk, missing `dispose()`, manifest drift, silent-noop traps). |
| `material_preview` | `aura.material.preview` | **Three Lights Check** (`afternoon-sun`, `backlight`, `dusk`) in headless Chrome WebGPU with pure-Node PNG luminance, clipping, dynamic-range, and clearcoat glare critique. |
| `screenshot_compare` | `aura.screenshot.compare` | Captures 1 or 3 viewpoints from a URL or `dist/` and diffs against baseline PNG(s) with RMSE, MAE, `% changed pixels`, luminance delta, and clipping regression checks. |
| `playtest` | `aura.playtest` | Boots a URL or `dist/` in headless Chrome WebGPU, replays scripted/default inputs, checks console/page/HTTP errors, before/after pixel diff (`deadControls`, `softLock`), `__AURA3D_GAME__` / `__auraShowcase`, and Web Audio state (`silentAudio`). |
| `profile_scene` | `aura.profile` | Collects 60+ rAF frame deltas (`p50Ms`, `p95Ms`, `p99Ms`, `fps`), reads Aura3D diagnostics, and returns a ranked hotspot list sorted by `estimatedSavingsMs`. |

Resources: `aura3d://llms.txt`, `aura3d://docs/threejs-to-aura3d`, `aura3d://docs/api-signatures`, `aura3d://docs/error-codes`.

## Install snippets

### Claude Code

```sh
claude mcp add aura3d -- npx -y @aura3d/mcp
```

Or `.mcp.json`:

```json
{ "mcpServers": { "aura3d": { "command": "npx", "args": ["-y", "@aura3d/mcp"] } } }
```

### Codex

```toml
[mcp_servers.aura3d]
command = "npx"
args = ["-y", "@aura3d/mcp", "--project", "/path/to/your/project"]
```

### Cursor

```json
{
  "mcpServers": {
    "aura3d": {
      "command": "npx",
      "args": ["-y", "@aura3d/mcp", "--project", "${workspaceFolder}"]
    }
  }
}
```

### Via `@aura3d/cli`

```sh
aura3d mcp --project .
aura3d materials preview carPaint --out .aura3d/material-preview/carpaint --json
```
