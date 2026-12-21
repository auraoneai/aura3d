# Explainer director doctrine (ExplainerMotion)

Use with `pnpm scene storyboard`, `pnpm scene lint` and the style packs in
[style-packs.md](style-packs.md). Every rule below is checked by the pacing
linter (`RL001`–`RL012`); the linter advises and never blocks QC.

## Before blocking a shot

1. **Physical consequence brief.** Write one sentence per beat: "The viewer sees
   *[object]* do *[action]* in *[place]*, revealing *[idea]*." If the only
   answer is a card or a panel, pick a 3D explainer beat (`explain3d add`) or a
   map/chart overlay instead.
2. **Two-second no-text test.** Mute captions and overlays in your head. If the
   light, scale and motion no longer carry the tension, redesign the beat.
3. **Light like an author.** Choose the style pack's set and post pass; don't
   default every episode to dark-blue UI. `rules.darkUiAllowed=false` packs warn
   on dark callout walls (`RL008`).
4. **Type budget.** At most one primary phrase or number plus one short
   supporting line per beat (`RL003`). Monument type (`monument-type`) or quiet
   labels (`label-leaders`), not eyebrow tags.

## Five pacing rules

| Rule | Measured by |
| --- | --- |
| Open on a paradox, scale shock or interrupt, never a title slide | `RL001`, `RL002` |
| Camera moves to reveal scale or relationship, then holds | shot `camera` + pack `camera.grammar` |
| Build progressively in narration order; no dumps at one timestamp | `RL004` |
| Hold 0.8–1.2 s after each punchline (stamp, counter, metric) | `RL005` |
| Native 16:9 and 9:16 framing; text inside safe zones | `RL012`, `scene readcheck` |

## Opening hook formulas (`storyboard` picks one for beat 0)

| Formula | Visual recipe |
| --- | --- |
| price-paradox | `compare-split` sticker price vs real cost, then `stamp` the gap |
| divergence-gap | `line-chart` two series from one baseline year that split |
| myth-redaction | `strike` the conventional claim, write the real driver above |
| scale-shock | `scale-stack` or `counter` with a camera push past the frame |
| chokepoint-zoom | `globe-arcs` or `map-route` zooming into one narrow node |
| meta-interrupt | a dull `title` that breaks into the 3D set on the first cut |

## Concept → visual

| Concept in the line | Overlay kind | 3D explainer beat |
| --- | --- | --- |
| cause → effect, pipeline | `flow` | `chain-reaction` |
| A vs B, before/after | `compare-split`, `bar-chart` | `data-columns` |
| growth or crash over time | `line-chart`, `bar-race` | `data-columns` |
| money, market | `counter`, `receipt`, `donut` | `scale-stack` |
| geography, supply route | `map-route`, `map-pin` | `globe-arcs`, `terrain-route` |
| layers, inside a thing | `iso-stack` | `cutaway`, `exploded-view` |
| software, CLI | `window-terminal` | — |
| size comparison | `counter` | `scale-stack` |
| dates, history | `timeline`, `date-stamp` | `terrain-route` |
| quote, testimony | `quote`, `polaroid` | — |
| evidence board | `red-yarn`, `polaroid`, `stamp` | `label-leaders` |

## Sound

Every visual punch gets one Foley cue (`foley auto` maps triggers from the pack).
Keep cues ≥ 0.25 s apart and ≤ 1 per 0.6 s (`RL009`); see
[foley-and-score.md](foley-and-score.md).
