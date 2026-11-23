# Ramayan

A four-act third-person mythic bow-action and golden eagle sky-flight adventure built natively on Aura3D.

- **Act I — Sunlit Valley:** Speak with the elder sage beneath the banyan, clear three raider hearths to unlock Rope, Gale, and Ember spirit arrows, and burn the northern thorns.
- **Act II — Shadow Wood:** Face the Ash-Club Fiend across sweeping slams, ember barrages, and stagger windows.
- **Act III — Sunset Crag:** Scale mountain ledges and zip across chasms with Rope Arrows to reach the Eagle Perch.
- **Act IV — Sky-Flight:** Soar beneath the Golden Sun-Eagle through canyon rings, unleash Sky Assault, and free five canyon camps.

Route: `/apps/showcase-ramayan/` (live at <https://aura3d.auraone.ai/apps/showcase-ramayan/>).
`?autoplay=1` (aliases `?autostart=1`, `?autopilot=1`) skips the title screen and lets the autopilot play through the journey.
Primary characters, wildlife, trees, shrines, bows, and props are fal.ai Idol Max image-to-3D GLBs (`speridlabs/idol/max`; specs in `tools/idol/specs/emberbow.json`, `ramayan-v2.json`, and `ramayan-world.json`) admitted locally in `aura.assets.json` (`src/aura-assets.ts`), paired with `fal-ai/hunyuan-motion` skeletal clips (`src/art/motion.generated.ts`) and looping `fal-ai/lyria2` orchestral act tracks (`public/ramayan-media/`).

## Controls

- **W A S D / Arrow keys** — move or steer flight
- **Mouse / Two-finger swipe / `,` `.` / `[` `]`** — 360° aim and camera turn
- **Left Click / J** — draw and loose arrow (`Space + J` or `Space + C` triggers aerial slow-motion archery)
- **Right Click / C** — zoom aim / aerial shot
- **Q** — 360° bow-staff strike (Sky Assault in Act IV)
- **Tab** — 360° enemy lock-on
- **E** — dodge roll (Speed Burst in Act IV) · **Space** — jump / beat wings
- **F** — interact / silent takedown · **R / 1–4** — switch arrow type · **Esc / P** — pause · **M** — mute

## Development

```bash
pnpm --dir apps/showcase-ramayan dev        # 127.0.0.1:5210
pnpm --dir apps/showcase-ramayan typecheck
pnpm --dir apps/showcase-ramayan build
pnpm --dir apps/showcase-ramayan evidence:route-health
```

QA hooks: `window.__AURA_EMBERBOW__` (`?autoplay=1&act=valley|forest|crag|flight` supported).

## Evidence

`evidence/ramayan/README.md` pins the claim label and capture method; final real-GPU screenshots live in `evidence/ramayan/screens/final/`. Catalog verification: `playable`.
