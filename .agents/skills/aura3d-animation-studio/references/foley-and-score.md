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

## SFX ids and suggested gains

| Visual action | SFX | Gain |
| --- | --- | --- |
| Card or paper entrance | `paper_flip`, `whoosh` | 0.65–0.80 |
| Highlighter sweep | `marker` | 0.75–0.90 |
| Badge, pin, counter landing | `pop`, `chime` | 0.60–0.75 |
| Stamp, verdict, big reveal | `stamp`, `sub_drop`, `impact_thud` | 0.75–0.85 |
| Terminal typing | `keystroke` | 0.45–0.60 |
| Map lock, telemetry | `radar_ping`, `data_tick` | 0.55–0.70 |
| Tension before a reveal | `riser`, `swell_reverse` | 0.65–0.75 |
| Shutter, photo, polaroid | `shutter` | 0.55–0.70 |
| Glitch transition | `glitch` | 0.50–0.65 |
| UI click | `click` | 0.45–0.60 |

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
