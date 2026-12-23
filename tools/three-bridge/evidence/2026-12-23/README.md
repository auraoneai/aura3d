# B1 recheck on 6.5.2 (2026-12-23)

Real GPU (Apple M6, headless Chrome, ANGLE Metal), 960x540. Left of each pair in `pairs.jpg`: three.js; right: the
emitted Aura3D scene with the native edits recorded in each `<name>.scene.ts` (car repainted blue, cone added, bumper
hidden; windmill lantern added, barrel and crate moved, flag hidden).

- All five recipes import with the current CLI; every regeneration reports `ids: N kept, 0 added, 0 removed` and keeps
  `<name>.scene.ts` (a line appended to `windmill.scene.ts` survived a re-import with new params).
- Found and fixed: the paired page no longer built (`@aura3d/physics-rapier/runtime` had no alias); the 6.x opt-out
  visual defaults (AO, bloom, grade with vignette) darkened every bridged scene, and the stylized car drew a black page
  because the page paused before its first drawn frame. Generated scenes now turn those four defaults off, and the page
  waits for a drawn frame.
