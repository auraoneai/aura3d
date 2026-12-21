# Procedural Foley and score (ExplainerMotion)

All sound below is synthesized in TypeScript at 48 kHz stereo from a seed. It
costs $0, needs no samples, and counts as rights-clean in QC
(`musicProvenance.source: "procedural"`). Prism Eleven Music stays the default
broadcast bed; the procedural bed is the free fallback and the previs default.

```sh
pnpm scene bed --procedural docu_drone        # set audioMaster.proceduralBed
pnpm scene foley auto                          # place cues from cuts/overlays/3D beats
pnpm scene foley add --t 4.2 --sfx stamp --gain 0.8 --punch
pnpm scene foley list
pnpm scene mix                                 # speech + bed + Foley bus, -14 LUFS
```

## SFX ids and default gains

Gains are linear and relative to unity-gain speech. These are the defaults
(`SFX_DEFAULT_GAIN`) used when an event has no `gain`; `foley add --gain` overrides them
(0..1). Each clip is normalized to -1 dBFS before the gain is applied.

| Visual action | SFX | Default gain |
| --- | --- | --- |
| Card or paper entrance | `paper_flip`, `whoosh` | 0.26, 0.34 |
| Highlighter sweep | `marker` | 0.20 |
| Badge, pin, counter landing | `pop`, `chime`, `data_tick` | 0.42, 0.30, 0.22 |
| Stamp, verdict, big reveal | `stamp`, `sub_drop`, `impact_thud` | 0.42, 0.48, 0.45 |
| Terminal typing | `keystroke` | 0.32 |
| Map lock, telemetry | `radar_ping` | 0.28 |
| Tension before a reveal | `riser`, `swell_reverse` | 0.32, 0.30 |
| Shutter, photo, polaroid | `shutter` | 0.25 |
| Glitch transition | `glitch` | 0.20 |
| UI click | `click` | 0.35 |

## Score beds

| Bed | Mood |
| --- | --- |
| `editorial_pulse` | warm rhythmic pluck, news and essay |
| `minimal_pad` | contemplative fifths, math and engineering |
| `cyber_grid` | crisp synth pulse, software and networks |
| `docu_drone` | investigative tension, dossiers and maps |
| `bento_warm` | bright product chords, launches |
| `finance_drive` | propulsive minor-seventh pulse, money and races |
| `cosmic_drift` | slow shimmering pads, space and science |
| `archive_strings` | bowed low strings, history and dioramas |

Beds are low-passed at 4 kHz with a gentle dip across 200 Hz–4 kHz so they sit
under narration. The mixer ducks the bed on speech (120 ms / 280 ms look-ahead)
and ducks the Foley bus by 4 dB under speech.
