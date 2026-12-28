# ExplainerMotion — explainer videos in the Animation Studio

ExplainerMotion adds explainer-video tooling to the `animation-studio` template: style
packs, a script-to-shots storyboard, data and map overlays, 3D explainer beats, $0
procedural Foley and score, a text-safety QC gate, a thumbnail lab, launch films from a
repository, and localized variants. Every command edits the same
`dist/scene/working.document.json` and is undoable with `pnpm scene undo`.

`aura3d animation scene <verb>` and `pnpm scene <verb>` are the same command.

## End-to-end example

```sh
npx create-aura3d@latest vancouver --template animation-studio && cd vancouver && npm install

pnpm scene new --prompt "Why Vancouver builds up" --full
pnpm scene style apply editorial-relief-map
pnpm scene storyboard --script narration.txt --format long-form
pnpm scene lint                                   # pacing advisories RL001–RL012
pnpm scene readcheck --preflight                  # quick text-safety estimate
pnpm scene validate                               # coherence: PASS

pnpm scene audio-sync --provider elevenlabs --voice <id> --repace
pnpm scene foley auto
AURA_QUALITY=final pnpm scene render --aspect both --export-plates --require-real-gpu
pnpm scene compose --composition DocMaster16x9 --ratio 16:9
pnpm scene readcheck                              # exact boxes, both aspects
pnpm scene mix
pnpm scene qc                                     # 11 gates + advisories
pnpm scene thumbnail lab --at 1.2,4.5,8
pnpm scene publish --privacy unlisted --dry-run
```

## Style packs

A style pack is a JSON file in `style-packs/` that sets the look of a whole episode: set
template and post pass, palette and type, camera grammar and shot lengths, caption preset,
transition, preferred overlays and 3D beats, score bed, Foley trigger map, a six-beat shot
grammar (hook → setup → build → reveal → payoff → CTA), pacing rules and thumbnail layouts.

```sh
pnpm scene style list [--category documentary] [--json]
pnpm scene style show noir-dossier
pnpm scene style apply noir-dossier [--keep-set] [--keep-editorial] [--keep-audio]
pnpm scene style validate --all
```

`apply` never touches cast, shots, dialogue or blocking. Pack names are descriptive and
original; validation rejects channel handles, "inspired by" text and subscriber counts.
The 24 built-in packs are listed in the skill reference
`packages/aura3d-cli/skills/aura3d-animation-studio/references/style-packs.md`.

## Storyboard and pacing lint

```sh
pnpm scene storyboard --script narration.txt [--style <id>] [--format short|long-form] [--llm] [--dry-run]
pnpm scene lint [--strict] [--json]
```

`storyboard` splits the script into beats sized to the format's cut cadence (Shorts
1.8–3.5 s, long-form 4–8 s), classifies each beat (trend, compare, geography, layers,
software, scale, timeline, quote…), and writes shots, overlays with data, 3D explainer beats
and sound events. Beat 0 gets an opening hook formula. `--llm` asks Kiro Prism to classify
the beats and falls back to the built-in rules on any failure. Real timing arrives later from
`audio-sync` and `repace`.

`lint` reports the pacing rules from
[explainer-director.md](../../packages/aura3d-cli/skills/aura3d-animation-studio/references/explainer-director.md).
Advisories never fail QC; `--strict` exits 1 on any warning for CI use.

## Explainer overlays

```sh
pnpm scene overlay add --kind line-chart --id growth --start 3 --end 7 \
  --headline "Rents since 2005" --data '{"type":"series","labels":["2005","2015","2025"],"values":[900,1500,2600],"unit":"$"}'
```

Kinds: `line-chart`, `bar-chart`, `bar-race`, `donut`, `counter`, `compare-split`,
`map-route`, `map-pin`, `flow`, `iso-stack`, `timeline`, `highlighter`, `stamp`, `strike`,
`quote`, `receipt`, `window-terminal`, `sketch-circle`, `red-yarn`, `polaroid`,
`halftone-panel`. Each kind accepts specific `data.type` payloads (`series`,
`multi-series`, `segments`, `counter`, `geo`, `graph`, `layers`, `events`, `lines`,
`compare`, `image`); `validate` rejects mismatches. Use `--box x,y,w,h` (0..1) and
`--portrait-box` to place an overlay independently in 16:9 and 9:16.

Overlays render in the Remotion editorial layer as frame-pure SVG. World outlines come from
Natural Earth 1:110m (public domain).

## 3D explainer beats

```sh
pnpm scene explain3d add --kind globe-arcs --id route --start 18 --end 24 --params @arcs.json
pnpm scene explain3d list
pnpm scene explain3d remove --id route
```

Kinds: `globe-arcs` (arcs and pins on `world.planet`), `data-columns`
(`charts.dataBars3D`), `cutaway` (moving clipping plane), `exploded-view`, `scale-stack`
(instanced units), `chain-reaction` (physics simulated once, then replayed by time),
`monument-type` (extruded `text3D`), `label-leaders` (labels with leader lines pinned to 3D
points), `terrain-route` (route draped on a DEM). Beats mount in the Broadcast Stage Host and
are a pure function of time, so seeking and shot-sharded `--parallel` renders stay
deterministic. `chain-reaction` needs a physics backend; validation prints the install
command when it is missing. `scene validate` runs the same per-kind checks as the stage host, so
a bad beat fails before a GPU render.

Engine `labels.*` render as DOM overlays, which a canvas capture never contains, so the plate
renderer paints each visible world label (pins, ticks, part labels, callouts) onto the captured
frame at exactly the box readcheck measures. Labels keep below the top 40% of the frame (the
editorial card band) and inside the side safe bands. `storyboard` only pairs `label-leaders`
with compact cards (title, highlighter, counter, quote and similar), never with charts or maps,
and never places free-standing 3D geometry on a `history-diorama` tabletop.

## Sound: Foley and procedural score

```sh
pnpm scene bed --procedural docu_drone
pnpm scene foley auto [--replace]
pnpm scene foley add --t 4.2 --sfx stamp --gain 0.8 --punch
pnpm scene foley list | clear | render-bank
pnpm scene audio-sync --procedural-bed docu_drone    # $0 bed instead of Eleven Music
```

16 SFX and 8 score beds are synthesized in TypeScript from a seed (no samples, no Python).

`pnpm scene foley contact [--replace]` adds six contact sounds (footstep, scuff, toe-off, grip
take and release, cloth brush) from `rig-samples.json` and the blocking `contacts`. Material sets
the spectrum and decay; `wet` adds a splash. Contact events may sit 80 ms apart. Lint rule
`RL013` (info) reports a declared contact with no sound within ±60 ms.
See [foley-and-score.md](../../packages/aura3d-cli/skills/aura3d-animation-studio/references/foley-and-score.md).

## Captions, transitions and beat punch

Set `editorial.captionPreset` (`word-highlight`, `cinema-yellow`, `bold-box`,
`karaoke-pop`, `editorial-serif`, `typewriter`, `outline-impact`, `lower-ticker`),
`editorial.transitionStyle` (adds `flash`, `whip-pan`, `paper-tear`, `ink-wipe`, `glitch`,
`iris`, `push-slide`) and `editorial.beatPunch`. A style pack sets all three. `flashSafetyWcag`
checks the finished video against the WCAG 2.3.1 flash limits, including flashes in part of the frame, so run
`pnpm scene qc` after you add flash-style transitions.

## Text safety (`readcheck`)

```sh
pnpm scene readcheck --preflight            # font-table estimate, no browser
pnpm scene readcheck [--aspect both] [--samples 16]
```

See [quality-and-limitations.md](quality-and-limitations.md#broadcast-qc-pnpm-scene-qc--11-gates).

## Thumbnail lab

```sh
pnpm scene thumbnail lab [--hooks @hooks.json | --llm-hooks] [--at 1.2,4.5,8] [--layouts center-hook,split-contrast,corner-stamp] [--vertical]
```

Produces three variants (different frame, layout and hook), a contact sheet at 168, 320
and 1280 px, `hooks.txt` and `evidence.json`. A hook containing a number that does not
appear in the script or overlays is marked `unsupported-claim` and left out of the
recommended set. Each variant is checked for legibility at 168 px, contrast, a clear
bottom-right corner, size under 2 MB, and distinctness from the others.

## Launch film from a repository

```sh
pnpm scene new --from-repo owner/repo [--style launch-day-reel]
pnpm scene new --from-repo https://example.com
pnpm scene new --from-repo ./path/to/project
```

Reads the name, tagline, stars, language, licence, install command and up to five features,
and builds a six-beat launch film (hook, problem, install terminal, features, proof, CTA).
Set `GITHUB_TOKEN` to avoid GitHub rate limits; the token is only sent to `api.github.com`.

URL fetches are HTTPS-only (every redirect hop too), follow at most 3 redirects, time out
after 8 s and stop at 2 MB. Hosts that are, or resolve in DNS to, loopback, private,
link-local or IPv4-mapped private addresses are refused. Local directories are read without
following symlinks out of the directory.

## Localized variants

```sh
pnpm scene localize --lang es,pt-BR,ja [--voice-map @voices.json] [--dry-run]
```

Translates dialogue, overlay and thumbnail text through Kiro Prism while keeping numbers,
units, URLs and names verbatim, and writes `dist/scene/locales/<lang>.document.json`. For CJK
languages it switches `editorial.typography` to CJK-capable fonts, and writes the font stack,
caption character limit and right-to-left flag to a `<lang>.locale.json` sidecar. The editorial
layer reads the document's `locale`: it sets `lang` (correct Han glyphs for zh, ja and ko) and
`dir` on the composition, every font stack falls back to CJK, Arabic and Hebrew system faces, and
right-to-left locales mirror card anchors, normalized boxes and lower thirds. It then prints the
per-locale `audio-sync`, `readcheck`, `render` and `compose` commands (timing differs per
language). A string whose protected tokens are dropped, repeated or invented by the
translator keeps its source text and is reported as a warning.

## Real-GPU acceptance

`scripts/explainer-acceptance.sh` runs two reference episodes end to end on a real GPU host
(Apple Silicon Metal or Linux NVIDIA): `relief` (`editorial-relief-map`, 16:9 DocMaster16x9,
long-form) and `cosmos` (`flat-vector-cosmos`, 9:16 ShortsVertical, Short). Each goes through
new, style, storyboard, Prism narration, Foley, validate, final render, compose, exact readcheck,
mix and the 11-gate QC, and exits 0 only when every gate passes. Both episodes have passed all
11 gates on a real Apple GPU. Other style packs, overlay kinds and 3D beats are unit-tested, so
render and QC your own episode before you publish it.

```sh
PRISM_API_KEY=... bash packages/create-aura3d/templates/animation-studio/scripts/explainer-acceptance.sh [relief|cosmos|all]
```

Evidence lands in `dist/explainer-acceptance/<episode>/` (document, readcheck, QC report, final
MP4, logs). `scene mix` without `--video` muxes onto the latest composed render, so `mix` then
`qc` checks the finished broadcast file.

## Look recipes and control takes

```sh
aura3d looks find "rain soaked neon reflections"   # ranked recipes
aura3d looks show <id> | validate [--all] | apply <id>
aura3d look control --recipe <id> [--take dir]     # same shots, look removed
aura3d look judge --compare <compare.json> [--judge prism]   # look | control sheet + verdict
pnpm scene render --control [--recipe <id>]        # episode look take + control take
```

Every style pack names a look recipe (`lookRecipeId`). A recipe's `control.overrides` remove the
look (post pass, film stock, NPR, material family, shadows, weather, motion blur) while seed,
camera rails, lens, lights, blocking and duration stay fixed. The control take lands in
`dist/episodes/scene-control/` with `compare.json`, so the look is judged against the same shot
without it. `render --control` refuses a recipe that removes nothing the episode shows. The art-direction loop requires that comparison before a look is called done.

## Relative timing

Shots, overlays and sound events can use `start: { with | after: <id>, offsetSec? }` and
`durationSec` instead of absolute seconds. `resolveTimeline` converts them before validate,
render and compose. Camera rails accept named eases (`power2.inOut`, `expo.out`, `back.out`, …),
which map to `timeline.ease` in the engine. `timeline.sequence` builds the same relative tracks
in engine code.

## Narration, shots and card copy stay together

`storyboard` writes one voice line per sentence and records on `line.beats` which words each shot
covers. `audio-sync` then moves the shots onto the recorded words, so every card, 3D beat and
camera move keeps its own sentence, and a counter lands as the narrator says its figure. Cards on
shots too short to read (under 0.8 s) are dropped.

`storyboard --llm` also writes the headline on each card. The reply is checked before use: figures
the script never says are rejected, malformed chart data falls back to the narration, and place
coordinates come from the built-in gazetteer. Use it for anything you intend to publish; without
it, headlines are taken from the narration by rule.

## Prove the hardest beat

```sh
pnpm scene proof [--beat <shotId>] [--aspect 16:9|9:16|both] [--control]
pnpm scene render --quality final --skip-proof      # recorded as proofSkipped
```

`storyboard` marks the hardest shot (`proofBeat: true`): 3D explainer beats, contact windows,
camera speed, overlay density and dialogue overlap all add to its score. `proof` renders that
shot with one second of padding on each side at final quality with audio, and writes
`dist/episodes/proof/proof.json` with a fingerprint of the shots, blocking, explainer3d, set,
editorial and audio master settings. A full final render refuses to start until a proof matches
the current fingerprint; `--skip-proof` lets it through and QC shows a `PROOF_SKIPPED` advisory.

## Rendering: temporal shutter and determinism

- `render-live --subframes auto|N [--shutter 180]` averages subframes across the shutter for
  fast camera moves (auto: one subframe per 8 px of screen motion, up to 16). Labels are burned
  in after accumulation. The plate manifest records `temporalShutter`, including
  `accumulationSpace` (`display` today; linear HDR accumulation needs engine frame capture of
  every draw item).
- A virtual clock is installed in the render page: `Date`, `performance.now`,
  `requestAnimationFrame`, `Math.random` and `crypto.getRandomValues` follow the seek time and a
  seed. `render-live-summary.json` has a `determinism` check that re-renders 3 frames out of
  order and compares dHash (Hamming ≤ 2).
- `pnpm scene lint --pre-render` (PR001–PR007) catches missing asset files, unresolved relative
  times, duplicate ids, empty overlays, missing fonts, sound events past the end and explainer3d
  beats the set cannot host.

## Craft gates: rig integrity and contact

`tools/animation-studio-rig-integrity-gate` fails when a rigid bone's length drifts more than
1.0 % from rest (warning at 0.5 %). `tools/animation-studio-contact-gate` checks each blocking
`contacts` entry: gap within −2 to +3 mm, slip ≤ 5 mm, ground stance drift ≤ 2 mm. Both read
`rig-samples.json` from `render-live` and fail when samples are missing. Both run in the
animation-studio gate suite.

## Slop lint, anti-repeat and the runbook

```sh
pnpm scene slop [--json]                 # floor / reflex / finish tiers
pnpm scene style deal [--count 3] [--avoid 5] [--seed n]
pnpm scene status [--json]               # runbook stages + slideshow risk
```

- Slop lint has 18 rules. Floor rules always block (for example an overlay number that no
  narration line or source metadata states; spelled-out narration numbers count). Reflex rules
  can be waived in `editorial.slopWaivers` with a reason and evidence; more than three waivers
  mark the episode `houseStyle`. Finish rules are advisories.
- `.aura3d/episodes.log.json` records each passing episode's pack, overlays, caption preset,
  transition, thumbnail layout and hook formula. `style deal` proposes packs that avoid the
  recent ones and rejects candidates more than 0.7 similar to the last five episodes;
  `storyboard` varies hook formulas and overlay order from the same log.
- `status` reports the seven runbook stages from their artifacts, and the slideshow-risk check
  flags episodes whose shots are mostly static.

## QC report

`qc-broadcast` writes schema `aura3d.broadcast-qc/1.2` with 11 gates: the nine broadcast gates plus
gate 10 `slopLint` and gate 11 `slideshowRisk` (reported but not blocking in preview). A
non-gating `cost` section summarizes the cost ledger.

## Review, cost and fit-to-slot narration

```sh
pnpm scene review [--pass cold|informed] [--video <mp4>] [--hook] [--fix-loop [--max 3]]
pnpm scene cost [--json]
pnpm scene audio-sync --fit-slots [--allow-over-budget]
```

- `review` hashes the MP4, extracts frames around every shot boundary plus audio windows, and asks
  a Prism model (default `gemini-4-neon`, which hears the audio; override with `--model` or
  `PRISM_REVIEW_MODEL`) for per-axis verdicts and timestamped objections. Prism forwards at most
  8 images per request, so the frames are packed into 8 timestamped contact sheets. The cold pass sees only the
  media; the informed pass adds the brief and the cold report. Reports land in
  `dist/episodes/review/<sha256>.json`, and `review-markers.json` shows the objections as markers
  in Remotion Studio (never in renders). `publish --privacy public` (and scheduled uploads)
  require an approved review for the exact file SHA.
- Every Prism call (TTS, LLM storyboard, thumbnail hooks, localize, review) records an estimate
  and the actual cost in `dist/episodes/cost/ledger.json`. `episodeBudgetUsd` blocks a call
  whose estimate would exceed the remaining budget unless `--allow-over-budget` is passed.
- `--fit-slots` fits each narration take to its slot: a small `atempo` change, then up to two
  Prism rewrites that keep glossary terms, then up to 1.15× speed. Lines that still overrun get
  `RL014` and `repace` extends the shot. `localize` fits every locale the same way.

## Export to an NLE

`pnpm scene export --otio [--out file.otio] [--aspect 16:9|9:16]` writes an OpenTimelineIO
timeline with the plate, narration, Foley, overlays as markers and review markers, for
DaVinci Resolve, Premiere or other NLEs.

## Agent access (MCP)

`@aura3d/mcp` exposes `animation_style_packs_list`, `animation_style_pack_get`,
`animation_explainer_catalog`, `animation_look_recipes_find` and `animation_look_recipe_get`,
plus episode edit tools: `episode_look` (summary), `episode_inspect` (JSON pointer read),
`episode_patch` (RFC 6902 patch, validated, undoable) and `episode_frame` (frame request).
`aura3d skills details` lists skill metadata (`when-to-use`, `compatibility`,
`related-skills`) and `aura3d skills bundle --out <dir> [--pin]` writes a pinned skill bundle.

## Credits

Ideas from `petergpt/cpp-3d-styles` and several Apache-2.0/MIT agent and video tools are credited in `asset-licenses.md`.
Several algorithms (readcheck thresholds, Foley and bed recipes, overlay ideas, thumbnail
checks, repository ingestion) are ported from `doorlessai/explainer-video` (MIT). No source
files, demo scenes or media were copied; see the template's `asset-licenses.md`.
