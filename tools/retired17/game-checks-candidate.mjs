#!/usr/bin/env node
// Pre-admission game checks for the retired-17 rebuilds.
// tools/game-checks/run.mjs only accepts games already "live" in docs/workflows/game-inventory.json, so a
// candidate cannot be checked before catalog admission. This runs the SAME GAME_CHECKS, unmodified, against a
// candidate record built from the route folder. Catalog/inventory-dependent checks (app-catalog, page-parity,
// screens-*) report truthfully that the game is not admitted yet; those clear only through real admission.
//
//   node tools/retired17/game-checks-candidate.mjs <slug> [more...] | --all [--only id,id] [--json]
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GAME_CHECKS, gameSources, loadInventory, loadTerms, resetGitCache } from "../game-checks/lib/index.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROUTES = {
  "turbo-drift-circuit": "showcase-turbo-drift-circuit",
  "aura-clash-arena": "aura-clash-showcase",
  "neon-corridor-strike": "showcase-neon-corridor-strike",
  "blockfall-reactor": "showcase-blockfall-reactor",
  "skyline-runner": "showcase-skyline-runner",
  "neon-swarm": "showcase-neon-swarm",
  "aurora-lander": "showcase-aurora-lander",
  "gravity-post": "showcase-gravity-post",
  "courier-rush": "showcase-courier-rush",
  "pulse-tunnel": "showcase-pulse-tunnel",
  "mech-hangar": "showcase-mech-hangar",
  "vault-breakers": "showcase-vault-breakers",
  "bank-shot": "showcase-bank-shot",
  "patrol-wing": "showcase-patrol-wing",
  "gallery-shift": "showcase-gallery-shift",
  "deep-recovery": "showcase-deep-recovery",
  "rooftop-buckets": "showcase-rooftop-buckets",
};

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--only");
const slugs = flag("--all") ? Object.keys(ROUTES) : positional;
if (!slugs.length) { console.log("usage: game-checks-candidate.mjs <slug...>|--all [--only ids] [--json]"); process.exit(2); }
const unknown = slugs.filter((s) => !ROUTES[s]);
if (unknown.length) { console.error(`not a retired-17 slug: ${unknown.join(", ")}`); process.exit(2); }
const only = value("--only")?.split(",").filter(Boolean);

const inventory = loadInventory(root);
const terms = loadTerms(root);
resetGitCache();
const findings = [];
for (const slug of slugs) {
  const live = inventory.games.find((g) => g.slug === slug || g.appFolder === ROUTES[slug]);
  const game = live ?? {
    slug, appFolder: ROUTES[slug], title: slug, url: `/apps/${ROUTES[slug]}/`, kind: "game",
    status: "candidate", evidenceFolder: `evidence/${slug}`,
    screens: existsSync(join(root, "evidence", slug, "screens/final")) ? { set: "final", dir: `evidence/${slug}/screens/final`, card: null, frameCount: 0 } : null,
  };
  const src = gameSources(root, game);
  for (const [id, fn] of Object.entries(GAME_CHECKS)) {
    if (only && !only.includes(id)) continue;
    try { findings.push(...fn({ game, src, terms, root, inventory }).map((f) => ({ ...f, game: f.game ?? slug }))); }
    catch (e) { findings.push({ game: slug, check: id, severity: "error", file: "-", message: `check threw: ${e.message}` }); }
  }
}
const errors = findings.filter((f) => f.severity === "error").length;
const warnings = findings.filter((f) => f.severity === "warn").length;
if (flag("--json")) console.log(JSON.stringify({ games: slugs, errors, warnings, findings }, null, 2));
else {
  for (const slug of slugs) {
    const list = findings.filter((f) => f.game === slug);
    console.log(`\n${slug}: ${list.filter((f) => f.severity === "error").length} errors, ${list.filter((f) => f.severity === "warn").length} warnings`);
    for (const f of list) console.log(`  [${f.severity}] ${f.check} ${f.file ?? ""}${f.line ? `:${f.line}` : ""} ${f.message}`);
  }
  console.log(`\n${slugs.length} candidate game(s): ${errors} errors, ${warnings} warnings`);
}
process.exit(errors > 0 ? 1 : 0);
