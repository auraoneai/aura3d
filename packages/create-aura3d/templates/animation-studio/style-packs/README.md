# Style Packs

A Style Pack is one JSON file (`style-packs/<id>.json`) that bundles the look, camera grammar,
editorial, audio and pacing defaults for an explainer. The schema is `aura3d.style-pack/1.0`,
typed as `StylePack` in [`../src/style-pack.ts`](../src/style-pack.ts).

```bash
pnpm scene style list [--category data] [--json]
pnpm scene style show editorial-relief-map
pnpm scene style apply editorial-relief-map [--keep-set] [--keep-editorial] [--keep-audio]
pnpm scene style validate --all
```

`style apply` writes only `set.enhancement641`, `set.clearColor`, the editorial style fields
(`composition`, `captionPreset`, `transitionStyle`, `palette`, `typography`, `beatPunch`,
`accentColor`), `audioMaster.proceduralBed`, `audioMaster.foley.auto` and `stylePackId`. Cast,
shots, dialogue, blocking and set dressing are never changed. The edit goes onto the normal
50-step undo history, and applying the same pack twice changes nothing.

## Fields

| Field | Rule |
| :--- | :--- |
| `id` | kebab-case and equal to the filename |
| `category` | `product`, `shorts`, `science`, `documentary`, `history`, `data`, `engineering`, `storybook` |
| `supports` | non-empty subset of `16:9`, `9:16`; the first entry is the default aspect for new editorial specs |
| `palette` | `#RRGGBB` colours; `ink` on `paper` must reach WCAG contrast 4.5 or more |
| `typography` | font tokens (`display-grotesk`, `editorial-serif`, `serif-italic`, `mono`, `rounded`, `condensed-impact`, `handwritten`) and `typeBudgetPerBeat` 1–3 |
| `set` | `templateId` from the 10 built-in 6.6.0 sets and a `lookPostPass`; `cosmicPreset` only with `cosmic-stage`, `dioramaArchetype` only with `history-diorama` |
| `camera` | `grammar` plus shot-length bands in seconds for Shorts and long-form (used by `storyboard` and `lint` RL006) |
| `editorial` | 16:9 and 9:16 compositions, caption preset, transition, ordered `preferredOverlays`, `beatPunch` |
| `explainer3d` | ordered 3D explainer kinds the storyboard may place |
| `audio` | procedural `ScoreBedId` and a `foleyMap` of trigger → `{ sfx, gain }` (gain 0–1) |
| `shotGrammar` | one row per beat (`hook`, `setup`, `build`, `reveal`, `payoff`, `cta`); `hook` and `payoff` are required |
| `rules` | `darkUiAllowed`, `holdAfterPunchSec`, `maxOnscreenTextItems` (read by `lint`) |
| `thumbnail` | 1–3 layout ids and an accent colour |

## Naming and attribution policy

Packs ship in a public SDK, so names describe the look, not who made a similar one.

- Use descriptive, original names (`noir-dossier`, `data-skyline`).
- Do not name, imitate or reference YouTube channels, creators or studios.
- `style validate` rejects any string, anywhere in the pack, that matches
  `/@[A-Za-z0-9_]{3,}|inspired by|subscribers/i` (handles, "inspired by" credits, subscriber counts).
- Do not copy imagery into a pack. Cutaway stills come from `scripts/fetch-cutaways.ts`, which
  filters for public-domain and CC licences and records provenance.

## Adding a pack

1. Copy the closest existing pack to `style-packs/<new-id>.json` and change `id` to match.
2. Fill every field, including all six `shotGrammar` beats.
3. Run `pnpm scene style validate <new-id>` and the unit test
   `pnpm vitest run packages/create-aura3d/templates/animation-studio/tests/style-packs.test.ts`.
