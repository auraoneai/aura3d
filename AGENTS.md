<!-- AURAONE-POLICY-POINTER:START -->
# AuraOne AI Coding Agent Policy (repository pointer)

Read the canonical policy first if it is not already loaded: `/Users/gurbakshchahal/.config/agent-policy/AI_AGENT_POLICY.md`. Load files listed in `/Users/gurbakshchahal/.config/agent-policy/reference/INDEX.md` (e.g., `gitlab-ci-cost-and-lifecycle.md`) only when its §2 triggers them.

No manual human gates (canonical policy §1): never add or enforce human/owner approval gates, founder/owner signature or password requirements, `CODEOWNERS`, PR review gates or confirmation rituals, and don't stall on "not the owner" or "waiting on you". AI agents take full ownership and decide, commit, push, merge, publish (`npm`/PyPI/GitHub) and deploy across all clouds autonomously.

Precedence: Gurbaksh's live instructions → canonical policy → repo instructions.
<!-- AURAONE-POLICY-POINTER:END -->

# Aura3D repository

This repo builds the `@aura3d/*` packages, the `create-aura3d` templates, the showcase games and the marketing site.

- **Commands:** `pnpm exec vitest run <file>` for the tests you touched, `pnpm typecheck`, `pnpm lint`. Run browsers, Playwright and builds remotely; `tools/remote-acr/run.sh` runs Playwright specs (set `SPECS`, usage in its header).
- **Writing scenes:** reference models as `model(assets.<name>)` after `aura3d assets resolve`; never invent asset paths. Start from [llms.txt](llms.txt) and [agent-quickstart.md](docs/agents/agent-quickstart.md); [docs/agents/README.md](docs/agents/README.md) maps the rest, including [recipes.md](docs/agents/recipes.md). [llms-full.txt](llms-full.txt) is the full reference.
- **Games:** read [new-game-checklist.md](docs/agents/new-game-checklist.md) and [lessons-learned.md](docs/agents/lessons-learned.md) first; check with `node tools/game-checks/run.mjs <slug>`.
- **Converting or reverse-engineering a browser game** (including Crayon `about:srcdoc` games): [game-conversion-playbook.md](docs/workflows/game-conversion-playbook.md) is the working procedure; [game-portfolio-consolidation.md](docs/workflows/game-portfolio-consolidation.md) has the roster and capture doctrine.
- **Public claims:** [claims-and-boundaries.md](docs/agents/claims-and-boundaries.md).

## Shipping

Read [shipping-and-deploy.md](docs/agents/shipping-and-deploy.md) before deploying or releasing.

- **Site-only lane:** games, `apps/`, `examples/`, `marketing/`, docs and verified engine fixes ship directly to Cloudflare Pages (`aura3d.auraone.ai`, `veer.auraone.ai`; never Vercel) after real-GPU checks, with no ACR pass or version bump. Needless full ACR reruns cost most of 2026-11-08/09.
- **npm releases:** full ACR passes are only for batched npm releases. When shipping a release, AI agents bump the version and publish without asking; they never mint a version for a small change, which waits for the next release.
- **Release isolation:** never edit `release/*` or prune locked `aura3d-cand*`/`aura3d-site*` worktrees; they are locked while a pass is using them.
- **Status updates:** a short numbered list with one ETA.

## Generated files

Edit the source, then regenerate; the shipping doc lists which script follows which edit.

- **Skills:** edit `packages/aura3d-cli/skills/` (spec in its `AUTHORING.md`), run `pnpm skills:sync`, then `pnpm check:skills`. The copies in `.agents/`, `.claude/`, `.cursor/` and `packages/create-aura3d/` are overwritten.
- **Showcase wrapper pages:** `node tools/showcase-port-pages/sync.mjs`.
- **After app or example edits:** `node tools/agent-examples/refresh-catalog-digests.mjs`, then `node tools/site/seo-meta-pass.mjs --check`.
