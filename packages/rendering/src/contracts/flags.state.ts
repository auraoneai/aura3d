/**
 * §5.3 — flag states and defaults. Custodian-owned (PRD 15 / G5).
 *
 * Owner decision 2026-10-11 (#839): no checkpoint wait. A flag moves to
 * `default-on` in its own PR as soon as its GPU (L4) screenshots render
 * correctly, score above flags-off, and the `all` run stays green; the PR
 * carries the before/after pair. `default-on` is honoured by resolveQrFlags:
 * the flag is on unless a source sets it explicitly (`none`, `-x`, `=0`).
 */

import type { QrFlagName } from "./core";

export type QrFlagState = "dev" | "standalone-accepted" | "integrated-accepted" | "default-on" | "removed";

export const QR_FLAG_STATES: Readonly<Partial<Record<QrFlagName, QrFlagState>>> = {
  // Promoted 2026-10-11 (owner rule): GPU L4 promote run 38172695387 on
  // 1102f10ae, PASS, mean LPIPS vs three.js 0.0750 -> 0.0573, 0 regressed beyond noise.
  A3D_QR_CORE: "default-on",
  // Promoted 2026-10-11 (owner rule): GPU L4 promote run 38159877336 on
  // 8b38273f, PASS, mean LPIPS vs three.js 0.1972 -> 0.1785, 0 regressed.
  A3D_QR_LIGHTING: "default-on",
  // Promoted 2026-10-11 (owner rule): GPU L4 promote run 38210220126 on
  // 154cb93f5, PASS, mean LPIPS vs three.js 0.0444 -> 0.0441, 0 regressed.
  A3D_QR_POST: "default-on",
  // Promoted 2026-10-11 (owner rule): GPU L4 promote run 38197365077 on
  // e0701cccd, PASS, mean LPIPS vs three.js 0.1684 -> 0.1630 over 30 scenes, 0 regressed.
  A3D_QR_MATERIALS: "default-on",
  // Promoted 2026-10-11 (owner rule): GPU L4 promote run 38198433913 on
  // b596b4a81, PASS, mean LPIPS vs three.js 0.1684 -> 0.1111 over 24 scenes, 0 regressed.
  A3D_QR_ASSETS: "default-on",
  // Promoted 2026-10-12 (owner rule): GPU L4 promote run 38210437847 on
  // 86dad98c8, PASS, mean LPIPS vs three.js 0.0506 -> 0.0502 over 21 scenes, 0 regressed.
  A3D_QR_ANIMATION: "default-on",
  // Promoted 2026-10-12 (owner rule): GPU L4 promote run 38226517198 on
  // 17c57cf5d, PASS, mean LPIPS vs three.js 0.1158 -> 0.0950 over 34 scenes, 0 regressed.
  A3D_QR_VFX: "default-on",
  A3D_QR_CAMERA: "default-on",
  A3D_QR_GAME: "dev",
  // Promoted 2026-12-21 (owner rule: a node a scene carries is never ignored
  // for want of a flag; audit rows 10/11). Like WORLD_WATER, every world
  // handler and pass selects only scenes that carry world nodes (terrain,
  // grass, scatter, biome, time-of-day, wind, environments.outdoor/room/space/
  // underwater), so world-free scenes are unchanged; the sub-flags TERRAIN,
  // BIOME and WIND follow the lane (DEFAULT_ON_SUB_FLAGS) and stay kill
  // switches (`-world`, `-world.biome`, `A3D_QR_WORLD_TERRAIN=0`).
  A3D_QR_WORLD: "default-on",
  A3D_QR_TIERS: "dev",
  A3D_QR_WEBGPU: "dev",
  // Promoted 2026-12-21 (owner rule; audit row 34): looks.preset expands to
  // the v1 look node (lowered to the same v0 children at flatten, plus the C-36
  // look handler, look diagnostics and the look backdrop as the scene
  // background) whenever its contracts are provided. Selects only scenes with
  // a look or a prompt plan. Revert = set back to "dev".
  A3D_QR_LOOKS: "default-on",
  // Promoted 2026-10-13 (owner rule): GPU L4 promote run 38455588100 on
  // 0b97a9305, PASS, mean LPIPS vs three.js 0.0368 -> 0.0367 over 19 scenes, 0 regressed.
  A3D_QR_COMPILER: "default-on",
  A3D_QR_STRICT: "dev",
  // GU47 WP-7 (lane E-G) sub-flag promotions, one commit each so a flip can be
  // reverted alone. Flag-on is a no-op for scenes without the feature
  // (tests/unit/gu47/eg/flag-promotion-noop.test.ts); the phase-2 64-target
  // before/after luma + LPIPS table (evidence/game-upgrades-47/flag-promotion/)
  // decides whether each stays: revert the flip if a target that does not use
  // the feature moves more than 2 mean luma. A promoted sub-flag stays off when
  // a source turned its lane flag off (`none`, `-vfx`, ...).
  A3D_QR_VFX_SKY: "default-on",
  A3D_QR_VFX_FOG: "default-on",
  // Promoted alone before the WORLD lane; prd10.waterOnly still draws water
  // when a source turns the lane off but keeps the sub-flag (`-world,world.water`).
  A3D_QR_WORLD_WATER: "default-on",
  // Selects only after a temporal frame prepared velocity (TAA / motion blur).
  A3D_QR_POST_VELOCITY_MRT: "default-on",
  // The prd06.deform depth variant selects skinned items only.
  A3D_QR_ANIMATION_SKINNED_SHADOWS: "default-on",
  // GU47 E-G addition: gates the label-selected prd10.wind deform and the
  // instance-wind contributor (registered on the first `instances.*({ wind })`),
  // so `instances.model({ wind })` sways without the WORLD lane.
  A3D_QR_WORLD_WIND: "default-on",
  // WP-05 (GOV-1): enables the zero-remount dynamic thermal QualityGovernor in
  // production while keeping A3D_QR_TIERS (telemetry/batching/restore) dev-gated.
  A3D_QR_TIERS_GOVERNOR: "default-on",
  // 6.0 (owner rule: content a scene carries is never ignored for want of a flag). Each of these selects only items
  // that carry the content, so a scene without it is unchanged: physical transmission/volume/dispersion for any
  // material with `transmission > 0` (material.pbr, material.glass, glTF KHR_materials_transmission / _volume), not only
  // `material.studioGlass`; runtime decals (`app.effects.decal()`, preset "decal" layers), which were dropped with no
  // fallback; and glTF MSFT_lod chains (LOD0 only before). Opt out: `?a3d-qr=-materials.transmission`,
  // `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` (likewise for the other two).
  A3D_QR_MATERIALS_TRANSMISSION: "default-on",
  A3D_QR_VFX_DECALS: "default-on",
  A3D_QR_ASSETS_LOD: "default-on",
  // threejs-parity lanes (docs/workflows/threejs-parity-gaps.md §5.0). Each new
  // node kind/material/texture/runtime surface compiles to a
  // "not yet implemented (A3D_PARITY_*)" validate error until its lane lands
  // and the flag promotes per the §7.3 integration checkpoint.
  // R-17 (2026-10-22, tests/unit/parity/default-flags.test.ts): only BATCHING
  // (nodes/batched.ts) and LINES (compiler/lines.ts) gate code, and only the new
  // batched/line/points/sprite node kinds, so they cannot change any existing
  // scene. Both promoted default-on on the strength of remote ACR run
  // r17-20261022T204448Z (all 11 parity-*.spec.ts, 16/16). The L4 LPIPS gate
  // needs GitHub Actions + a self-hosted GPU runner, which machine policy
  // prohibits, so it is waived ONLY for flags that gate nothing but new opt-in
  // node kinds (PRD §7.3). SHADING, GEOMETRY, TEXTURES and RUNTIME are read
  // nowhere (inert) and stay "dev". Revert = set either back to "dev".
  A3D_PARITY_SHADING: "dev",
  A3D_PARITY_GEOMETRY: "dev",
  A3D_PARITY_TEXTURES: "dev",
  A3D_PARITY_BATCHING: "default-on",
  A3D_PARITY_LINES: "default-on",
  A3D_PARITY_RUNTIME: "dev"
};

/** §5.4 — flags removed after two consecutive default-on checkpoints. */
export const REMOVED_QR_FLAGS: readonly QrFlagName[] = [];
