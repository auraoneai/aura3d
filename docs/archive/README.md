# Archive

Historical documents: shipped-version PRDs and plans, per-release upgrade logs, status reports, superseded guides, old comparisons and audit snapshots. Everything here is **historical and not current guidance**. It describes Aura3D as it was when each file was written, and may name APIs, packages, templates and numbers that no longer exist. For current documentation start at [`docs/index.md`](../index.md).

Archived docs are excluded from `llms.txt` and `llms-full.txt`, from the docs home, and from the doc-surface gate (`tools/docs/check-doc-surface.mjs` skips `docs/archive/**`). Do not link to them from current docs except to point at history.

Layout: a file keeps its path relative to `docs/` (for example `docs/upgrade-5.0.0/README.md` is now `docs/archive/upgrade-5.0.0/README.md`). Files from the repository root are under `root/`. The `docs/` subfolder holds the first archive pass, from 2026-10-24.

## Archived 2026-12-21 (documentation refresh, root and pruning lane)

- `upgrade-4.5.0/`, `upgrade-4.6.0/`, `upgrade-5.0.0/`: per-game upgrade checklists for those releases.
- `root/Aura3DPRD-6.1.3.md`, `root/Aura3DPRD-6.1.4.md`: PRDs for shipped releases. `Aura3DPRD-6.1.md` stays at the root because `tools/bench-vs-threejs/visual/requirements.mjs` reads its frozen obligation rows.
- `prds/`: the 5.0 native-capability execution prompt, code-complete record, source-sample audits, the 30-games visual PRD, the iOS conversion PRD and the retired-17 rebuild prompt. The roadmap, acceptance, scope, ledger, provenance record and math/shader API contracts stay in `docs/prds/` because tests and release tools read them.
- `comparisons/`: the Babylon.js, Theatre.js, Threlte, TresJS, troika and Unity/Unreal comparison pages, and the three.js r187 per-step game notes (`updates/*-games.md`). The working matrix, its update CSVs and the whole `plan/` folder stay in `docs/comparisons/threejs-r187-parity/`, because tools read hash-pinned plan files that link the rest of the folder.
- `project/`: 3.0.0 release notes, the 4.2.0 runbook, frozen-benchmark and superiority-evidence workflows, competitive positioning, the E6-00 spatial assessment, the 2.0 public-surface diff, an old getting-started page and the three.js r185 parity inventory, status and claim boundary.
- `audit/`: the 2026-10-24 docs audit manifest and its scripts.
- `seo/audit-2026-12-09/`: the first SEO audit (the 2026-12-16 audit in `docs/seo/` supersedes it).
- `design/marketing-site-update.md`: the 2026-10-27 marketing site proposal (section 11.4 still names the stale-content rules that `tools/site/stale-rules.mjs` enforces).
- `agents/skills-examples/`: the 4.0 worked-example logs for `aura3d-threejs-migration` and `aura3d-materials-environments`, which ran against removed packages.

## Archived 2026-12-21 (documentation refresh, other lanes)

Superseded by current guides:

- `migration/4.2.0.md`, `migration/ecs-scripting-compatibility.md`, `migration/games-update-threejs-parity.md`, `migration/UPGRADING-AURA3D-GAMES-TO-5.9.0.md`
- `api/engine-api-gaps-5-1.md`, `api/contracts/public-api-contract.md` (no longer generated; `pnpm check:public-api` writes `tests/reports/public-api-contract.json`)
- `architecture/lean-device.diff`

## Archived 2026-10-24 (first pass)

Historical planning, status and process documents moved out of the active tree. Files still read by tests or generators were left in place. The 2.0 and 4.x guides were archived because every release before 4.3.5 is deprecated on npm.

- `.workbuddy-ai/memory/2026-10-17.md`
- `.workbuddy-ai/memory/2026-10-18.md`
- `docs/architecture/lean-device-diff.md`
- `docs/workflows/crayon-reverse-engineering-thread-record.md`
- `aura3d-verification-matrix.md`
- `docs/architecture/2.0-removals.md`
- `docs/architecture/2.0-platform.md`
- `docs/project/aura3d-400-release-notes.md`
- `docs/project/aura3d-402-release-notes.md`
- `docs/migration-4.0.md`
- `docs/migration/2.0.md`
- `docs/migration/4.0-to-4.1.md`
- `docs/migration/navigation-recast-2.0.md`
- `docs/migration/physics-rapier-2.0.md`
- `docs/whats-new-4.1.md`
