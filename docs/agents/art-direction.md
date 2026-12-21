# Art Direction for Aura3D Agents


Every scene an agent ships has a look: environment, key light, shadow, background, fog and grade. This doc owns the values; the `aura3d-art-direction` skill owns the process. Fast path: pick the genre row, apply the preset, run the loop below until the checklist holds.

## 1. Apply a look

A look preset supplies, as one unit: image-based environment light and reflections (IBL), a key light with full-strength shadows, a background (sky, backdrop or declared void), fog tuned to the palette, an output grade (`output.preset`), and DPR and quality caps (`looks.appOptions`).

```ts
import { createAuraApp, looks, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", {
  scene: scene().add(looks.preset("product-studio")).add(model(assets.product)),
  ...looks.appOptions("product-studio")
});
```

Do not override renderer options on top of `looks.appOptions` and do not hand-set tone mapping; a manual quality override also invalidates any performance measurement.

## 2. Genre recipe rows

Pick the row, then read the full table in `packages/aura3d-cli/skills/aura3d-art-direction/references/look-recipes.md`.

| Genre | Look | Camera | Post grade | Signature accent |
| --- | --- | --- | --- | --- |
| platformer | `outdoor-day` | `follow` (side-on) fov 50 | `daylight-outdoor` | coin gold on saturated greens |
| racing | `golden-hour` | `chase` fov 60 | `cinematic-film` | headlight amber on warm asphalt |
| fighting | `arena-fight` | `follow` (side-on) fov 45 | `arena-fight` | spotlight rim on dark arena |
| arena shooter | `space` | `orthographic` (top-down) | `space` | laser magenta on graphite |
| sports/table | `interior-industrial` | broadcast high angle | `product-studio` | felt/turf green, line white |
| product viewer | `product-studio` | `orbit` fov 40 | `product-studio` | brand color on plinth |
| character showcase | `character-showcase` | `orbit` fov 35 | `product-studio` | cloth accent, catchlights |
| outdoor environment | `outdoor-day` | `follow` fov 55 | `daylight-outdoor` | greens + horizon fog |
| interior | `interior-warm` | `perspective` fov 50 | `product-studio` | warm pools on wood |
| night city | `night-city` | `follow` street level | `neon-night` | neon signage, wet reflections |
| space | `space` | `orbit` fov 50 | `space` | single hard key, rim |
| underwater | `underwater` | `follow` fov 55 | `underwater` | caustic shafts, biolume |
| cinematic | `golden-hour` | `dolly` fov 45 | `cinematic-film` | teal shadow vs amber key |

Look ids (`looks.list()` returns the first group): `outdoor-day`, `golden-hour`, `overcast`, `night-city`, `polar-night`, `alpine-snow`, `interior-warm`, `interior-neutral`, `interior-industrial`, `space`, `underwater`, `product-studio`, `character-showcase`, `arena-fight`, `neon-arcade`, `portrait`, `cinematic`, `illustrated`; aliases `studio`, `interior`, `daylight`; `plain`; NPR ids `moebius-ink`, `engraving-hatch`, `comic-halftone`, `sumi-e-wash`, `anime-cel`, `ps1-retro`, `oil-impasto-strokes`; optical daylight ids `after-rain-white`, `after-rain-haar`, `after-rain-silver`, `after-rain-firth`, `after-rain-gilt`, `after-rain-loch`, `sunfall-cinema`. The full table with descriptions is in [the rendering guide](../rendering/README.md#look-presets). `output.preset` ids: `product-studio`, `daylight-outdoor`, `neon-night`, `space`, `underwater`, `arena-fight`, `cinematic-film`.

## 3. Default-look facts (read before judging a frame)

Software-GL measurements unless stated, not GPU.

- **No environment authored.** A lit scene without a look, environment or output setting renders through the plain look (`plainLook`, default on): PBR Neutral output and a code-generated `environments.neutral()` probe, so metals are not black. That is a fallback, not an art direction: author a look or an environment.
- **Vignette darkens the frame.** The vignette multiplies linear light inside the tone-map stage; `effects.vignette({ intensity: 0.16, smoothness: 0.65 })` costs about 6% to 18% of mean luma depending on the scene (software WebGL2, `evidence/post-graph-migration/`). Bloom does not (under 1% mean luma). Lower `intensity` or raise `smoothness` (above 1 keeps the centre clean) if the frame is too dark, and judge frames with the same post settings.
- **Exposure differs from three.js.** The same nominal light intensities give a brighter picture than three.js (skinned character mean luma 192 against 144 in the benchmark). Do not copy three.js intensities; judge the captured frame.
- **Default quality.** The production profile renders into 4x multisampled RGBA16F targets. It costs several times a plain frame on software GL; it is not a bug.
- **`look/ambient-kills-ibl`, `look/ambient-flattens`, `look/ambient-without-env`** fire when an ambient light flattens the IBL. Remove the ambient light instead of silencing the lint.

## 4. The 12-item hard checklist

Before any screenshot counts as evidence:

1. IBL on (environment light present, not a void).
2. Key shadow at full strength, contact shadow under the subject.
3. DPR at least `min(devicePixelRatio, tier cap)` via `looks.appOptions`.
4. Background is a sky or backdrop, or explicitly declared; never a bare void.
5. Fog or atmosphere for depth on outdoor and interior scenes.
6. Grade comes from the look's `output.preset`, with no hand tone mapping.
7. Subject occupies 15% to 70% of frame height by genre.
8. No pure-primary primitives as the subject.
9. Characters are animated (idle at minimum).
10. HUD lives in DOM, not in-world geometry.
11. No debug overlay in shipped frames.
12. `aura3d look lint` has no error-severity codes.

`look lint` codes (20): `look/no-ibl`, `look/no-lights`, `look/solid-void`, `look/ambient-kills-ibl`, `look/ambient-flattens`, `look/ambient-without-env`, `look/weak-shadow`, `look/low-dpr`, `look/double-aa`, `look/debug-overlay`, `look/overlay-default`, `look/primitive-subject`, `look/fake-effect-names`, `look/multiple-looks`, `look/expansion-mismatch`, `look/flat-palette`, `look/renderer-override`, `look/lean-import`, `look/evidence-constant`, `look/capture-branch`. Run `aura3d look lint --json` for the live list and severities.

## 5. The look-dev loop

Each round: capture, judge, change one thing.

```bash
aura3d look lint --json                      # static lint, run first
aura3d look rubric --genre racing            # prints the rubric for a genre
aura3d look judge --validate look-judgement.json [--judge self|prism]
```

1. **Capture** the route at `opening`, `mid`, `action` for desktop and mobile.
   - **Aura3D repository and AuraOne machines (no GitHub Actions, no local Playwright):** run your route's screenshot spec on the remote runner and read the PNGs from the artifacts folder:

     ```bash
     RUN_ID=look-1 SPECS="tests/browser/<your-route-look>.spec.ts" tools/remote-acr/run.sh
     # PNGs: tests/reports/remote-acr/look-1/artifacts/
     ```

   - **Your own project:** `aura3d look capture --route / --shots opening,mid,action --viewports desktop,mobile`. The default `--runner remote` never starts a browser on your machine: it writes `capture-request.json` and prints the remote-run steps, or runs your configured runner (`--remote-cmd` or `AURA3D_REMOTE_RUNNER`), and `--from <reports-dir>` collects a finished remote run. `--runner local` (explicit opt-in, warns) and the legacy `--runner gh-actions` (warns) remain, and neither is allowed on AuraOne machines.
2. **Judge** each PNG against the 12-category rubric (`aura3d-art-direction/references/quality-bar.md`); write `look-judgement.json` and validate it.
3. **Change the single highest-leverage thing:** lint codes first, then the lowest rubric category.
4. **Repeat** until every category reads 7 or more, 6 rounds are spent, or two rounds gain nothing. Record remaining gaps with their lint code or engine limitation; never paint over a gap with fake geometry.

A self-judgement is not a pass of the quality bar; only a panel round passes it. Report medians and the weakest category. If capture could not run, the result is `prototype` and the report names which step failed.

## 6. Failure patterns

`aura3d-art-direction/references/failure-gallery.md` lists nine canonical failures (void background, flat shading, ambient soup, floating subject, primitive soup, fake-effect primitives, debug HUD, renderer overrides, capture-only lighting) with the lint code each trips and the fix that removes it.

## 7. Claims

A look claim without a captured frame is `prototype`. Labels are in [claims-and-boundaries.md](claims-and-boundaries.md); the quality ladder (L0 to L4: text only, primitive sketch, asset-backed draft, realtime cinematic scene, production handoff) and the evidence workflow are in the `aura3d-evidence-review` skill; the release bar is [showcase quality gates](../project/showcase/quality-gates.md). Only L3 or better is public product proof.

## 8. Helpers for scenes without a look preset (opt-in)

Scenes that call `looks.preset(...)` are unchanged. For a scene that does not (a hero cube, a procedural figure, a large instanced field), three opt-in helpers fix the weak defaults seen in the cold-start trial:

- `looks.heroStage({ target, radius, background })` adds studio IBL, a warm key, cool fill and back rim sized to the subject, and a floor that fades into `background` (set it equal to `scene({ background })`) so no floor edge shows. `floor: false` keeps only the lighting. `environmentIntensity`, `keyColor`, `fillColor`, `rimColor` retune it. Use it instead of `environments.neutral` when a metal or gloss material reads flat grey.
- `looks.heroRig(...)` is the three lights alone.
- `looks.fogForExtent({ extent, haze, mode, color })` sizes scene fog by distance: opacity `haze` (default 0.35) at `extent` world units. Use the distance to the far edge you want to see (a forest orbit camera at 135 units over a 62 unit forest wants `extent: 260`). A fixed density that looks right at 5 units washes out a scene viewed from 15 to 130.

`model(asset)` still fits a model's longest side to 1.55 world units unless you pass an explicit scale; size cameras, floors and `heroStage({ radius })` from that, not from the source file's units.

Proof for these helpers, with per-scene captures and the one-frame blind-judge results, is in `evidence/look-defaults-511/`.

## 9. Art direction record for games in this repository

Every live game in this repository ships `art/direction.ts` and a unit test that audits it. `node tools/game-checks/run.mjs <slug>` fails the game (`art-direction`, error) if either is missing or out of date. The audit helpers ship in `@aura3d/engine/game/art`; the `art/direction.ts` record and the `game-checks` gate apply to games in this repository.

- **The file.** Put it at `apps/<appFolder>/art/direction.ts` (`apps/<appFolder>/src/art/direction.ts` also works; ports may use `examples/<example>/art/direction.ts`). It default-exports `defineArtDirection({ id, genre, palette: { primary, accent }, lighting, signatureEffect, ... })` from `@aura3d/engine/game/art`. `defineArtDirection` throws `AuraArtDirectionError` listing every violation it finds.
- **The test.** Build the authored scene, take a snapshot with `snapshotForAudit(app, assetManifestLike(manifest))` (or write a literal `ArtDirectionSnapshot`), audit it and record the result:

  ```ts
  import { auditArtDirection } from "@aura3d/engine/game/art";
  import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";

  const violations = auditArtDirection(direction, snapshot);
  writeArtDirectionAudit("apps/<appFolder>/art/direction.ts", { direction, snapshot, violations });
  expect(violations).toEqual([]);
  ```

  `tests/unit/heatsink/art-direction.test.ts` is a complete example.
- **The record.** `writeArtDirectionAudit` writes `art/direction.audit.json` (schema `aura3d.art-direction-audit/1`) next to `direction.ts`. It stores the sha256 of `direction.ts`, so it goes stale when the source changes; it has no timestamp and is rewritten only when its content changes. Commit both files and rerun the test after every edit to `direction.ts`.
- **What the check rejects:** a missing, invalid or stale record, a non-empty `violations` array, or an empty `id`, `signatureEffect` or `palette.primary`. Audit rules include `ambient-light`, `missing-environment`, `no-shadowed-key`, `too-many-practicals`, `asset-under-min-triangles`, `asset-unlit-card`, `asset-texture-override`, `asset-not-in-contract`, `draws-over-tier-budget`, `emissive-fill` and `capture-branch`.

Point and spot practicals can cast shadows within the renderer's budget. Pass the active `shadowTier` and any explicit `lighting.maxShadowedLights` value as audit options when qualifying a specific route. Without a tier, the audit uses the renderer's ceiling. The tile atlas uses six faces for each shadowed point light and one face for each spot. With the block atlas the audit counts one slot per light and reports any allocation drops captured in the snapshot. Stealth and underwater salvage with a spot key have an art limit of three shadow casters.

Snapshots include `localShadowGpuMs` when the device reports a measured timer-query result. For the current backends, record the device cost with a controlled shadows-on and shadows-off comparison.
- **Each game owns its look (`look-identity`, error).** The check compares the records of all live games and fails a game whose primary HDRI (only `lighting.environment.background: "hdri"` counts; give a catalogue id or a served `/hdri/<id>_1k.hdr` path) matches another game's by id or file sha256, whose `signatureEffect` text matches another game's after normalisation, or whose `palette.primary` shares 3 hexes with another game's (2 when the smaller palette has only 2).
- **Gotcha.** Import `auditArtDirection` from `@aura3d/engine/game/art`. The `auditArtDirection` exported from the `@aura3d/engine` root is a placeholder that always returns `["PENDING"]`.

### Luma bands per variant

A mean luma hides a broken look (lesson R21 in [lessons-learned.md](lessons-learned.md)). Games in this repository declare region bands per lighting variant instead:

- The capture spec `tests/browser/game-luma-capture.spec.ts` runs on the remote runner only. Decode a run with `node evidence/audit-fix/e5/decode-luma.mjs after=<run.log> --out evidence/game-upgrades-47/<slug>`.
- Check it with `node tools/look-metrics/region-luma.mjs bands <capture> --bands evidence/game-upgrades-47/<slug>/luma-bands.json` (exits 1 on a miss). Other subcommands: `table`, `compare <before> <after>`, `pairs`, `extract`.
- The band file (schema `aura3d.luma-bands/1`) has a `default` band (fallback `darkFrac <= 0.6`, `clipFrac <= 0.05`), `variants` keyed by variant or target name with `[min, max]` bands (`null` is open) on frame metrics (`mean`, `p5`, `p95`, `darkFrac`, `clipFrac`, `hue`, ...) plus `cells` (indexes 0 to 8 or `top`/`middle`/`bottom`/`left`/`center`/`right`) and `crops`, and `exceptions` (a variant name and a written reason).
- Only `settle-<s>s` shots with s >= 20 count. A blank frame, or one taken while textures were still uploading, is always a miss.
- Named crops come from the game: `window.__AURA_QA__ = { crops }` or a `crops` extra on `installQaHooks`, each `{ name, x, y, w, h }` normalised 0..1 to the main canvas, at most 16. The value may be a function so a crop can follow a moving subject.
- The `luma-band` game-check reads `luma-after.json` and `luma-bands.json` from that folder; it currently warns rather than fails.
