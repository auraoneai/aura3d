# Style packs (ExplainerMotion)

A style pack sets the look of a whole episode in one command. Packs live in the
template at `style-packs/<id>.json` (schema `aura3d.style-pack/1.0`); agents can also read
them through the `animation_style_packs_list` / `animation_style_pack_get` MCP tools.

```sh
pnpm scene style list [--category documentary]
pnpm scene style show <id>
pnpm scene style apply <id> [--keep-set] [--keep-editorial] [--keep-audio]
pnpm scene style validate --all
```

`apply` sets the set template, post pass, palette, typography, caption preset,
transition, beat punch, score bed and Foley auto-placement. It never touches cast,
shots, dialogue or blocking. Pack names are descriptive and original; validation
rejects channel handles, "inspired by" text and subscriber counts.

| id | category | set · post | bed | aspects | best for |
| --- | --- | --- | --- | --- | --- |
| `city-scale-compare` | data | `meadow` · `kodak-2383` | `finance_drive` | 16:9, 9:16 | Stacks of real-world units on a sunny meadow make big numbers feel physical. |
| `data-skyline` | data | `studio` · `none` | `finance_drive` | 16:9, 9:16 | 3D column skylines and racing bars that turn datasets into a city. |
| `editorial-relief-map` | documentary | `history-diorama` · `engraving-hatch` | `editorial_pulse` | 16:9, 9:16 | Engraved terrain, inked routes and highlighted places for geography-driven explainers. |
| `flight-radar-replay` | documentary | `cosmic-stage` · `none` | `docu_drone` | 16:9, 9:16 | Globe arcs, radar pings and live counters to replay journeys across the planet. |
| `halftone-editorial` | documentary | `studio` · `engraving-hatch` | `editorial_pulse` | 16:9, 9:16 | Newsprint halftones, marker highlights and strikethrough corrections. |
| `isometric-case-room` | documentary | `office` · `none` | `docu_drone` | 16:9, 9:16 | A locked isometric office where every object is labelled and every process flows. |
| `noir-dossier` | documentary | `broadcast-desk` · `kodak-2383` | `docu_drone` | 16:9, 9:16 | Case-file photographs, red string and rubber stamps for investigative stories. |
| `tungsten-docu-essay` | documentary | `history-diorama` · `tungsten-500t` | `archive_strings` | 16:9, 9:16 | Warm archival dioramas, quotes and dated timelines for reflective essays. |
| `chain-reaction` | engineering | `garage` · `none` | `bento_warm` | 16:9, 9:16 | Baked-physics domino runs in a garage that show how one cause tips the next. |
| `engineering-cutaway` | engineering | `studio` · `none` | `minimal_pad` | 16:9, 9:16 | Clean studio cutaways that slice machines open and label every part. |
| `silicon-descent` | engineering | `studio` · `tungsten-500t` | `cyber_grid` | 16:9, 9:16 | A warm tungsten dive into chips, stacks and layers, from package to transistor. |
| `war-room-campaign` | history | `history-diorama` · `kodak-2383` | `archive_strings` | 16:9, 9:16 | Tactical tabletop maps, advancing routes and dated timelines for military history. |
| `before-after-split` | product | `studio` · `none` | `editorial_pulse` | 16:9, 9:16 | A clean split screen that proves the change with one highlighted detail. |
| `launch-day-reel` | product | `broadcast-desk` · `none` | `bento_warm` | 16:9, 9:16 | Upbeat launch film structure: stars, install, features, proof and call to action. |
| `product-turntable` | product | `studio` · `kodak-2383` | `minimal_pad` | 16:9, 9:16 | A warm studio turntable with crisp part labels for product reveals. |
| `spatial-saas-tour` | product | `broadcast-desk` · `none` | `cyber_grid` | 16:9, 9:16 | Floating app windows, terminals and data flows on a broadcast desk set. |
| `chalkboard-logic` | science | `studio` · `none` | `minimal_pad` | 16:9, 9:16 | Chalk-style circles and flow arrows for stepwise reasoning and proofs. |
| `flat-vector-cosmos` | science | `cosmic-stage` · `moebius-ink` | `cosmic_drift` | 9:16, 16:9 | Bold flat-shaded planets, inked orbits and bright counters for space science. |
| `orbital-network` | science | `cosmic-stage` · `none` | `cyber_grid` | 16:9, 9:16 | A ringed world wrapped in glowing arcs for networks, routes and global flows. |
| `countdown-bar-race` | shorts | `studio` · `none` | `finance_drive` | 9:16, 16:9 | Ranked bars race to the finish while a counter counts the stakes. |
| `kinetic-type-poster` | shorts | `studio` · `none` | `finance_drive` | 9:16, 16:9 | Monumental 3D type and slamming counters for punchy vertical facts. |
| `quiz-countdown` | shorts | `studio` · `none` | `cyber_grid` | 9:16 | Vertical-first trivia with a ticking counter and a stamped answer. |
| `receipt-unroll` | shorts | `studio` · `none` | `editorial_pulse` | 9:16, 16:9 | A paper receipt unrolls line by line until the total gets stamped. |
| `paper-storybook` | storybook | `meadow` · `watercolour` | `bento_warm` | 16:9, 9:16 | Watercolour meadows, hand-drawn circles and gentle quotes for warm stories. |

Pick by the story, not the topic label: a history story told as an investigation fits
`noir-dossier` better than `war-room-campaign`. After applying, run `storyboard`, then
`lint`; the pack's `rules` drive the type budget (RL003), hold after punch (RL005) and
dark-UI warnings (RL008).
