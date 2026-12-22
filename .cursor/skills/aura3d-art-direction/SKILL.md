---
name: aura3d-art-direction
description: "Sets the visual target and runs the look-dev loop for any Aura3D scene or game: genre look recipe, reference frames, look preset, capture, rubric judgement and iteration. Use when starting or finishing any scene, game, product viewer or template, or when a screenshot looks flat, dark, empty, floaty or placeholder-like."
when-to-use: Before the first build of any visual route and whenever a capture reads flat, dark, empty or placeholder-like; owns the look-dev loop.
compatibility: [real-gpu, remote-render]
related-skills: [aura3d-scene-authoring, aura3d-materials-environments, aura3d-evidence-review]
---

Start with [threejs-to-aura3d.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md) when the author knows
three.js, and [recipes 8 to 15](https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md) when no model is admitted: each
lists the look and light values it used and has a retained real-GPU frame.

## Look target

1. Find the genre row in `references/look-recipes.md` (platformer, racing, fighting, arena shooter, sports/table, product, character, outdoor, interior, night city, space, underwater, cinematic).
2. Pick 1-3 reference frames from `references/reference-frames.md`.
3. Write a 3-line look brief: time of day, palette, mood. Keep it next to the route file.

## Establish the contract

- Every scene gets a look. The look is the environment, key/rim light, fog, background and grade as one preset.
- Every app gets default AO, contact-hardening sun shadows, SSR (glossy scenes), bloom and a filmic grade under every look that does not author them; do not stack them by hand. For a flat or too-dark frame, check `app.diagnostics().visualDefaults` first; baked-AO GLBs may need `effects: { ambientOcclusion: false }`.
- Typed catalog assets for hero subjects (`model(assets.x)`), never a primitive hero.
- `looks.appOptions(id)` spreads renderer options: `quality: "auto"` and the production profile. No renderer overrides.
- Run `npx @aura3d/cli@latest --help` / `<cmd> --help` before invoking commands; read `src/aura-assets.ts` for typed asset names.

## Procedure

1. `scene().add(looks.preset("<id from the recipe row>"))` first, then typed assets, then gameplay/props.
2. `createAuraApp(el, { scene, ...looks.appOptions("<id>") })`.
3. Camera from the recipe row (rig + fov + subject frame %). For a still subject hit the frame % with `.camera(camera.auto({ subject: "<name>", fill: 0.6 }))`, never a hand-placed camera; gameplay uses the genre rig. The camera state is applied to the camera, not to evidence objects.
4. Ground contact: full-strength key shadow (the look's key, or `lights.key({ target })` when lighting by hand) on a ground plane, plus a contact detail at the subject's feet. A shadow edge that reads too hard: widen its penumbra with the key's `shadow: { softness: 2 }` (shadow-map texels; default 1, `0` is hard). A shadow whose softness shifts as the camera reframes an arena: pin the map to the arena with `shadow: { fit: { center, extent } }`.
5. HUD lives in DOM/CSS, never in the 3D scene. No debug overlay in shipped frames. HUD words that name a colour or shape describe the graded frame, not the authored hex ("amber gate" must look amber).
6. Silhouette and contrast: the hero separates from the set by value. A dark hero on a dark set gets a rim or back light or a lighter accent; judge a back-view frame at gameplay distance.
7. Painted game sky: `sky.gradient({ horizon, mid, zenith, haze, sun: { glow } })` (stylised profile: bands, sharpenable horizon, haze veil, sun glow and painted disc). For clouds, stars, aurora or planets use `sky.stylised`, `sky.hillaire`, `sky.aurora` or `sky.nebula` before writing a custom dome; non-photoreal looks: `looks.preset("moebius-ink" | "anime-cel" | ...)` and `looks.stylized(...)`.
8. Glossy generated models (cars, products): the delivered PBR maps are not a look. Paint is dielectric (metalness about 0) with a clearcoat (`material.clearcoatPaint`; never lower specular to hide sheen); body, glass, chrome and tyres each get their own material; normal maps stay lossless PNG (never `assets slim --allow-glossy` a glossy or mirror surface; check with `assets inspect --pbr`); lower `normalScale` on reconstructed meshes; judge reflections on a real GPU under the look.
9. Transparent canvas (a scene over the page or a poster cut-out): `output: { alphaMode: "premultiplied", inputAlphaMode: "premultiplied" }` with no backdrop and a `material.shadow` catcher; never key a matte out of a coloured render.

## The 15 looks

| Look | Mood | Palette key |
| --- | --- | --- |
| `outdoor-day` | clean midday, saturated | greens, sky blue, warm wood |
| `golden-hour` | warm dusk drama | amber key, teal shadow |
| `overcast` | soft even exposure | muted greys, gentle fill |
| `polar-night` | cold moonlit stillness | ice blue, long shadows |
| `alpine-snow` | high-altitude glare | white field, hard rim |
| `product-studio` | neutral softbox stage | grey stage, brand accent |
| `interior-neutral` | plain interior light | warm walls, clean fill |
| `interior-warm` | cozy pools of light | wood, amber pools |
| `interior-industrial` | warehouse cool | concrete, metal, skylight shafts |
| `night-city` | neon streets | sodium pools, neon, wet reflections |
| `neon-arcade` | saturated game glow | cyan/magenta emissive |
| `arena-fight` | spotlit ring | dark crowd, hard key |
| `space` | void + single sun | graphite, hard key, rim |
| `underwater` | teal volume | caustics, biolume |
| `character-showcase` | portrait studio | 3/4 key, rim, soft stage |

## Look-dev loop

Run until every rubric category scores >= 7, or 6 rounds, or 2 rounds with no gain:

1. Capture opening, mid and action frames at desktop and mobile. In the Aura3D repository and on AuraOne machines (no GitHub Actions, no local Playwright) run the route's screenshot spec on the remote runner: `RUN_ID=look-1 SPECS="tests/browser/<route-look>.spec.ts" tools/remote-acr/run.sh`, then read the PNGs from `tests/reports/remote-acr/look-1/artifacts/`. In your own project: `aura3d look capture --route / --shots opening,mid,action --viewports desktop,mobile --runner gh-actions|local` (`gh-actions` is the CLI default and needs the template's `aura3d-lookdev` workflow plus `gh`; `local` needs Playwright installed). Use only the path your environment allows.
2. Judge: open each PNG and fill `look-judgement.json` against `references/quality-bar.md`; validate with `aura3d look judge --validate look-judgement.json`. Read `aura3d look lint` plus `app.diagnostics().look`.
3. Change the single highest-leverage thing: lint codes first, then the lowest category. One change per round.
4. Repeat. Record remaining gaps with their lint code or engine limitation — never paint over a gap with fake geometry.
5. Before calling a look done, compare it against its matched control take: `aura3d look control --recipe <id>` (episodes: `pnpm scene render --control`) captures the same shots with the recipe's `control.overrides`, everything else locked, and writes `compare.json`. Feed its pairs to `compare_takes` and answer its judge prompt: what does the look add, and does it survive motion?

Hard checklist (all must hold before claiming done):

- IBL on (environment HDRI or biome present)
- Key shadow at full strength, contact darkening at feet
- DPR >= min(devicePixelRatio, tier cap)
- Background is sky/environment, not a void (or a declared exception)
- Fog or atmosphere for depth where the genre row lists one
- Grade through the look's post preset
- Subject fills its genre frame % (see `references/look-recipes.md`)
- No pure-primary primitives as the subject
- Characters animated through the animation controller
- Hero silhouette reads in a back-view frame (rim, back light or lighter accent)
- HUD colour words match the graded frame
- Glossy surfaces: dielectric paint with clearcoat, split materials, PNG normal maps, real-GPU reflections
- HUD in DOM, not in-world
- No debug overlay
- `aura3d look lint` clean of error-severity codes

## Stop and report

- Stop after the loop exits (>= 7 everywhere, 6 rounds, or 2 flat rounds) and report the final `look-judgement.json` summary with remaining lint codes.
- Label `prototype` when the loop could not run (no capture runner available): say which step failed.
- A self-judgement is not a pass of the quality bar; only a panel round passes it. Report medians and the weakest category.

## Default-look facts

No environment authored means the plain look (PBR Neutral output and a neutral environment), a fallback rather than an art direction; `effects.vignette()` darkens mean luma about 6% to 18% (bloom does not darken); exposure runs brighter than three.js for the same intensities. Judge the captured frame with the same post settings, and read the full list in `docs/agents/art-direction.md` section 3.

## References

- `references/look-recipes.md` — the 13 genre rows (look, camera, key, palette, atmosphere, post, VFX, assets, reference frames)
- `references/quality-bar.md` — the 12-category rubric with observable anchors and the hard lint checks
- `references/reference-frames.md` — named three.js r185 examples plus what you should see in each
- `references/failure-gallery.md` — the failure patterns and the fix that removes each
- `../aura3d-core/references/boundaries.md` — the boundary list (read once, do not restate)
- [Rendering guide](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/README.md) — every look id, material, light, sky and effect
- [Framing and shots](references/framing-and-shots.md)
