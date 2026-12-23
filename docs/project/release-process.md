# Release Process

Version: 6.5.1

Current release: Aura3D 6.5.1.

Public claims and release wording are governed by `docs/project/product-studio-claim-registry.md`.

Date: 2026-10-15
Status: release-candidate process

The release process starts by choosing the release track. Package releases,
showcase releases, marketing launches, and benchmark/superiority claims have
different evidence requirements.

## Which path a change takes (owner directive, 2026-11-09)

| Change | Path | Time |
|---|---|---|
| Game, site, SEO, docs, assets | Site-only: merge `main`, real-GPU check, build, preview, prod (AGENTS.md "Shipping rules" 1) | ~30 min |
| Engine fix the owner wants live now | Site-only after a real-GPU check of the affected games; npm gets it in the next batched release (rule 2) | ~30 min |
| npm package release | One batched candidate, packed-a for the API doc, one full ACR pass, gate, publish, promote, site | ~3 h |

Never restart a running ACR pass for a change that belongs to the first two rows. Never push to a `release/*` branch that is under test. Never delete a locked worktree.

## Before the ACR pass

Pack the candidate once and run the packed checks locally. They take about 15 minutes and catch what would otherwise cost
a full pass:

```sh
A3D_RELEASE_PACK_DIR=<new dir> node tools/release/publish-all.mjs --pack-only --out-plan <plan.json>
pnpm verify:api-docs --candidate-plan <plan.json>
export A3D_RELEASE_PLAN=<plan.json>
pnpm exec tsx --tsconfig tsconfig.base.json tools/public-api-contract/index.ts --candidate-plan <plan.json>
pnpm exec tsx --tsconfig tsconfig.base.json tools/native-consumer-matrix/index.ts --phase source --run-id <id>
pnpm exec tsx --tsconfig tsconfig.base.json tools/package-clean-install/index.ts --phase source --run-id <id>
pnpm exec tsx --tsconfig tsconfig.base.json tools/native-runtime-audit/index.ts --phase source
```

- `native-runtime-audit` must end at `scan-complete`. A new candidate needs a true, file-specific review in
  `docs/prds/aura3d-native-provenance-record.json`, or a notice in `tools/third-party-notices/sources.json`.
- `native-consumer-matrix` fails when a command leaves a core dump or a file over 512 MB, and names both.
- Every release also updates the docs its changes affect, not only version numbers: changelog, migration guide, known
  limits, API and concept pages, READMEs, `llms*.txt`, skills and the website pages.

## Process

1. Select a path from the table above.
2. Read `docs/project/status/current-state.md`, `docs/project/status/known-limits.md`, and
   `docs/project/claim-guidelines.md`.
3. Update `README.md`, package/template READMEs, route READMEs, and release
   docs so public copy matches the selected track.
4. Make the code or docs change.
5. Regenerate any generated docs, route-health files, screenshots, reports, or
   package artifacts affected by the change.
6. Run focused tests for the touched packages/routes.
7. Run the selected track's release gates from `docs/project/release/release-checklist.md`.
8. Review public copy against `docs/project/claim-guidelines.md` and `docs/agents/claims-and-boundaries.md`.
9. Record evidence paths, command names, dates, and environment in release notes.
10. Do not widen claims beyond the evidence that passed.

## Package Track Commands

```sh
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm test:browser
pnpm build
pnpm verify:api-docs -- --write
pnpm verify:package-install-smoke:fresh
npm pack --dry-run --json
node tools/release/publish-all.mjs --pack-only
node tools/release/consumer-build-smoke.mjs
```

Site deploys have two asset gates. `pnpm verify:asset-urls` runs at the end of the marketing build (it is part of `marketing/package.json` `build`, so a mismatch fails the build before `wrangler pages deploy` to the Cloudflare Pages project `aura3d`) and checks that every asset URL a live game references exists in `marketing/dist` with the same size. After the deploy run `node tools/verify-asset-urls/index.mjs --base https://aura3d.auraone.ai` to HEAD every referenced URL on production (status, content type, size). 4.3.0 and 4.3.5 shipped four 404ing Teleoperator building models and a black 3D canvas because neither check existed (lessons-learned B9).

`consumer-build-smoke.mjs` is a required gate: it installs the packed tarballs into a temp project outside the
repository and runs a stock `vite build` and `vite dev` for the `mini-game`, `racing-starter`,
`falling-blocks-starter` and `product-viewer` templates plus a config-less `createAuraApp` hello-world, and fails
if a `node:*` import is reachable from the engine browser entry. It runs offline once the npm cache holds `vite`.

Run only the commands relevant to the selected package change for local
iteration. Run the full package gate before publishing.

For the current monorepo package release, use the repository publish helper
instead of ad hoc package commands:

```sh
NPM_CONFIG_USERCONFIG=/path/outside/repo/.npmrc node tools/release/publish-all.mjs --dry-run
NPM_CONFIG_USERCONFIG=/path/outside/repo/.npmrc node tools/release/publish-all.mjs
```

The npm token must live outside the repository. Do not commit `.npmrc` or print
the token in release logs.

## Showcase Track Commands

The exact command names may evolve, but the release run must generate or verify:

- source scan results for unsafe asset/rendering patterns;
- asset validation with durable source/license/provenance;
- route-health JSON for each promoted route;
- desktop and mobile screenshots;
- screenshot subject-readability checks;
- interaction/state checks for non-game routes;
- keyboard gameplay checks for game routes;
- copy review against `docs/project/claim-guidelines.md`.

Nonblank screenshots alone are not release evidence.
Route-primary, deploy, and gameplay proof are also not enough for public game
routes. Public racing and platformer examples require certified game geometry, pair composition, gameplay, automated visual QA, manual review, and deploy evidence. The 30 live games are development showcases (see `docs/project/showcase/apps-classification.md`): each ships site-only after a real-GPU check (`docs/agents/shipping-and-deploy.md`), and none is promoted to a release-gated public route without that full chain. The diagnostic proof routes remain non-public.

## Hosted Demo Deployment

Hosted demo claims require a durable public HTTPS origin and deployment checks.
Localhost, private URLs, reserved origins, and draft artifact URLs cannot be
used as public deployment evidence.

The release notes must record:

- the deployed URL;
- the build command;
- the deploy/check command;
- route/asset HTTP status checks;
- screenshot or route-health evidence generated from the hosted origin.

Use `docs/project/release/deployment-rollback.md` for rollback steps.

## Report Storage

Generated reports under `tests/reports/` are local/CI artifacts and may be
ignored by git. Public release notes must record how reports were regenerated and
where immutable release artifacts are attached or committed.

Checked-in summaries are acceptable only when they are explicitly tied to the
command that produced them and do not overstate the claim.

## Claim Review

Before public release, every claim must answer:

- What path does this claim apply to?
- Is it `proven`, `partial`, `prototype`, `internal`, `planned`, or `blocked`?
- Which command/test/screenshot/report proves it?
- Does the evidence import only public `@aura3d/engine` when the claim targets
  the root API?
- Does `docs/project/status/known-limits.md` list any limitation that narrows the claim?

If any answer is missing, keep the claim internal or prototype-only.
