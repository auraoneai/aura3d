# Animation episode production workflow

The path from a prompt to a rendered episode with the `animation-studio`
template. It is not an image-to-video pipeline: the template turns a sentence
into a validated `EpisodeDocument` and plays that document through a generic
Aura3D renderer.

The 3D render (`episode:render-3d`) is silent. Narration, music beds, the mix,
broadcast QC, thumbnails and the YouTube upload are separate `broadcast:*` and
`editorial:*` steps documented in [`docs/animation-studio/README.md`](../animation-studio/README.md).
Lip-sync timing stays on the document for AuraVoice.

## 1. Scaffold

```bash
npx create-aura3d@latest my-studio --template animation-studio
cd my-studio
pnpm install
```

The template scripts (`packages/create-aura3d/templates/animation-studio/package.json`):

| Script | What it runs |
| --- | --- |
| `scene` | `tsx scripts/animation-scene.ts`, the Scene-Tool CLI |
| `episode:generate` | `tsx scripts/generate-scene.ts` |
| `episode:render-3d` | `tsx scripts/render-live.ts`, the headless live-3D render |
| `scene:preview` | preview server |
| `scene:determinism` | document-hash to render-hash check |
| `studio` / `studio:build` | the web NLE in `studio/` |
| `editorial:compose` / `editorial:studio` | Remotion editorial compositing |
| `broadcast:audio`, `broadcast:mix`, `broadcast:qc`, `broadcast:thumbnail`, `broadcast:publish` | narration and music, mastering, broadcast QC, thumbnail, upload |
| `dev` / `build` / `preview` / `typecheck` | Vite route |

`aura3d animation render` runs `scene render`. `aura3d animation
plan|preview|package|review|verify` exit 2 and name the Scene-Tool verb that
replaces them; use `aura3d animation scene <verb>` (the `scene` script).

## 2. Author a working document

The Scene-Tool CLI is the director surface. Every command edits
`dist/scene/working.document.json`.

```bash
# Skeleton: set + shots + timeline, empty cast
pnpm scene new --prompt "two office workers arguing about a deadline"

# Or a complete first draft (cast + dialogue + per-beat actions)
pnpm scene new --prompt "a chef teaches a child to bake" --full

pnpm scene cast add --id worker-1 --query "office worker in a shirt"
pnpm scene dialogue --line l0 --speaker worker-1 --text "We are not shipping on Friday." --start 0.4
pnpm scene block --character worker-1 --shot shot-1 --to -1,0 --clip talk
pnpm scene camera --shot shot-1 --preset close-up
pnpm scene validate
```

Core commands in `scripts/animation-scene.ts`: `new`, `show`, `block`,
`camera`, `gesture`, `dress`, `clear-props`, `set`, `set-look`, `cast`, `scale`,
`shot`, `prop`, `dialogue`, `retime`, `undo`, `validate`, `render`; the
editorial and broadcast verbs (`compose`, `mix`, `qc`, `thumbnail`, `publish`,
and more) are listed by `pnpm scene help`.

Full command reference: [`docs/animation-studio/guide.md`](../animation-studio/guide.md).

## 3. Optional typed-asset intake

The studio's default cast is the curated procedural humanoid library. To bring
your own rigged GLB:

```bash
npx @aura3d/cli@latest assets add ./assets/hero.glb --name hero
npx @aura3d/cli@latest assets validate --asset hero --require-license
npx @aura3d/cli@latest assets validate-animation --asset hero --require-rig
```

Resolve/search profiles that exist on `@aura3d/cli` are
`animation-character`, `animation-prop`, `animation-set`, and
`animation-environment`. Import the generated `assets.*` keys. Do not pass
string ids or raw `.glb` URLs.

## 4. Render

```bash
# Fast previz
pnpm scene render

# Final silent WebM (1080p / 24fps when AURA_QUALITY=final)
AURA_QUALITY=final pnpm episode:render-3d
```

`episode:render-3d` writes `dist/episodes/live-3d/episode-3d.webm`. The file is
silent by design. Caption / viseme / dialogue timing stays on the document for
AuraVoice; see [`docs/api/auravoice-bridge.md`](../api/auravoice-bridge.md).

## 5. Review what the gates actually measure

Quality is measured on the rendered episode, not on a checklist:

- body motion (not lip-flap-only)
- mouth cycling during dialogue
- caption windows matching speech duration
- prompt-specific set (no moon-garden fallback unless opted in)
- determinism (`document-hash` → `render-hash`)

See [`docs/animation-studio/quality-and-limitations.md`](../animation-studio/quality-and-limitations.md).

Rejected as animation evidence: a still image with subtitles, CSS pan/zoom on
one plate, or a `sourceOnly: true` render plan presented as publish-ready
video.

## Related

- Studio product docs: [`docs/animation-studio/README.md`](../animation-studio/README.md)
- Web NLE: [`docs/animation-studio/studio-app.md`](../animation-studio/studio-app.md)
- Prompt-animation playback APIs (`compilePromptEpisodePlan`,
  `createShotPlaybackPlan`, `installShotPlayback`) live on `@aura3d/engine` and
  are used by the `animation-channel`, `prompt-animation-channel`, and
  `episode-builder` templates — not by the `animation-studio` Scene-Tool lane.
  See [`docs/api/prompt-animation.md`](../api/prompt-animation.md).
