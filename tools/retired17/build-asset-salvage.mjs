#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const FIVE_SIX_PARENT = "f3a70525359285b08b92fface23c93500d7035b6^";
const lanes = [
  { game: "turbo-drift-circuit", ref: "origin/claude/live-fix-b2-turbo", historicalPath: "apps/showcase-turbo-drift-circuit", prefixes: ["turbo", "showcaseCleanSportsCar", "showcaseReadableKartCircuit"] },
  { game: "aura-clash-arena", ref: FIVE_SIX_PARENT, fallbackRef: "origin/claude/live-fix-pilot-auraclash", historicalPath: "apps/aura-clash-showcase", prefixes: ["auraClash", "clashFighter", "fighter"] },
  { game: "neon-corridor-strike", ref: "origin/claude/live-fix-b1-neon", historicalPath: "examples/neon-corridor-strike", prefixes: ["neon", "corridor", "warden", "pulseRifle"] },
  { game: "blockfall-reactor", ref: FIVE_SIX_PARENT, fallbackRef: "origin/claude/live-fix-pilot-blockfall", historicalPath: "apps/showcase-blockfall-reactor", prefixes: ["blockfall"] },
  { game: "skyline-runner", ref: "origin/claude/live-fix-b3-skyline", historicalPath: "apps/showcase-skyline-runner", prefixes: ["skyline", "showcaseKenneyVerdantPlatformerWorld"] },
  { game: "neon-swarm", ref: "origin/claude/live-fix-b7-swarm", historicalPath: "apps/showcase-neon-swarm", prefixes: ["neonSwarm", "swarm"] },
  { game: "aurora-lander", ref: FIVE_SIX_PARENT, fallbackRef: "origin/claude/live-fix-b8-aurora", historicalPath: "apps/showcase-aurora-lander", prefixes: ["aurora"] },
  { game: "gravity-post", ref: "origin/claude/live-fix-b7-gravity", historicalPath: "apps/showcase-gravity-post", prefixes: ["gravity"] },
  { game: "courier-rush", ref: "origin/claude/live-fix-b2-courier", historicalPath: "apps/showcase-courier-rush", prefixes: ["courier", "deliveryCar", "showcaseCityVehicle"] },
  { game: "pulse-tunnel", ref: "origin/claude/live-fix-b8-pulse", historicalPath: "apps/showcase-pulse-tunnel", prefixes: ["pulse"] },
  { game: "mech-hangar", ref: "origin/claude/live-fix-b3-mech", historicalPath: "apps/showcase-mech-hangar", prefixes: ["mech"] },
  { game: "vault-breakers", ref: FIVE_SIX_PARENT, fallbackRef: "origin/claude/live-fix-b4-vault", historicalPath: "apps/showcase-vault-breakers", prefixes: ["vault"] },
  { game: "bank-shot", ref: FIVE_SIX_PARENT, fallbackRef: "origin/claude/live-fix-b4-bankshot", historicalPath: "apps/showcase-bank-shot", prefixes: ["bankShot"] },
  { game: "patrol-wing", ref: "origin/claude/live-fix-b5-patrol", historicalPath: "apps/showcase-patrol-wing", prefixes: ["patrol"] },
  { game: "gallery-shift", ref: "origin/claude/live-fix-b5-gallery", historicalPath: "apps/showcase-gallery-shift", prefixes: ["gallery"] },
  { game: "deep-recovery", ref: "origin/claude/live-fix-b7-deep", historicalPath: "apps/showcase-deep-recovery", prefixes: ["deep"] },
  { game: "rooftop-buckets", ref: "origin/claude/live-fix-b6-rooftop", historicalPath: "apps/showcase-rooftop-buckets", prefixes: ["rooftop"] }
];

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options });
}
function resolveRef(ref) {
  return git(["rev-parse", ref]).trim();
}
function exists(ref, file) {
  try {
    execFileSync("git", ["cat-file", "-e", `${ref}:${file}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
function show(ref, file) {
  return git(["show", `${ref}:${file}`]);
}
function listFiles(ref, root) {
  try {
    const out = git(["ls-tree", "-r", "--name-only", ref, "--", root]);
    return out.trim() ? out.trim().split("\n") : [];
  } catch {
    return [];
  }
}
function isLfsPointer(ref, file) {
  try {
    const out = execFileSync("sh", ["-c", `git show ${JSON.stringify(`${ref}:${file}`)} 2>/dev/null | head -c 64`], { encoding: "utf8" });
    return out.startsWith("version https://git-lfs.github.com/spec/v1");
  } catch {
    return false;
  }
}
function inferRole(id, file, type) {
  const s = `${id} ${file}`.toLowerCase();
  if (type === "audio" || /\.(wav|ogg|mp3)$/.test(s)) return "audio";
  if (/fighter|runner|athlete|shooter|defender|guard|thief|pilot|courier|diver|astronaut|mechanic|warden|technician|worker|sentry/.test(s)) return "character";
  if (/car|vehicle|van|bike|ship|craft|lander|plane|drone|sub|skiff|capsule|mech/.test(s)) return "vehicle";
  if (/track|circuit/.test(s)) return "track";
  if (/world|arena|museum|court|city|hangar|tunnel|corridor|station|terrain|wreck/.test(s)) return "world";
  if (/weapon|rifle|cue/.test(s)) return "weapon";
  return "prop";
}
function decide(asset) {
  const text = `${asset.assetKey} ${asset.file} ${asset.license} ${asset.author ?? ""}`.toLowerCase();
  const role = asset.role;
  if (asset.lfsPointer && asset.sourceCommit.startsWith("f3a")) {
    // LFS pointers are recoverable, but they are not reusable until git-lfs materializes the binary.
    return { decision: "reject", reason: "historical object is an unresolved Git LFS pointer in the source commit" };
  }
  if (/meshy/.test(text)) {
    return { decision: "regenerate", reason: "Meshy provenance is rejected for this rebuild; regenerate the role with fal.ai Idol" };
  }
  if (/nasa-media-usage/.test(text)) {
    return { decision: "regenerate", reason: "third-party planetary media is not needed as a hero asset; replace with an original fal/procedural set piece" };
  }
  if (role === "audio") {
    return asset.license ? { decision: "reuse", reason: "licensed route audio can be reused after hash and playback validation" } : { decision: "reject", reason: "audio provenance is incomplete" };
  }
  if (role === "character") {
    return { decision: "regenerate", reason: "lifelike rigged characters require fresh Idol candidates and HY-Motion clips under the rebuild contract" };
  }
  if (role === "vehicle" || role === "weapon") {
    return { decision: "regenerate", reason: "hero vehicles/weapons require Idol candidate fan-out; historical mesh remains a proportions reference" };
  }
  if (/blockfall|vaultbreakers|bankshot|mech|displaycase|pedestal|court|rim|backboard|table|ball\d*/.test(text)) {
    return asset.license ? { decision: "reuse", reason: "precision procedural/table geometry is a suitable reusable collision-visible asset after inspection" } : { decision: "reject", reason: "procedural asset lacks durable license evidence" };
  }
  if (role === "world" || role === "track" || role === "environment") {
    return asset.license ? { decision: "reuse", reason: "world/track geometry and provenance survive for salvage; validate scale, orientation, and readability before use" } : { decision: "reject", reason: "world/track asset lacks durable license evidence" };
  }
  return asset.license ? { decision: "reuse", reason: "licensed prop can be reused if inspection and in-look review pass" } : { decision: "reject", reason: "missing license or provenance evidence" };
}
function parseManifest(game, ref, historicalPath, sourceCommit) {
  const file = `${historicalPath}/aura.assets.json`;
  if (!exists(ref, file)) return [];
  let parsed;
  try {
    parsed = JSON.parse(show(ref, file));
  } catch {
    return [];
  }
  const rows = Array.isArray(parsed.assets) ? parsed.assets : [];
  return rows.map((row) => {
    const assetFile = row.outputPath ?? row.source ?? row.url ?? "";
    const resolvedFile = assetFile.startsWith("/") ? assetFile.slice(1) : assetFile.startsWith(historicalPath) ? assetFile : `${historicalPath}/${assetFile}`;
    const role = row.role && row.role !== "unknown" ? row.role : inferRole(row.id ?? "", resolvedFile, row.type);
    const base = {
      game,
      historicalPath,
      sourceCommit,
      assetKey: row.id ?? path.basename(resolvedFile).replace(/\.[^.]+$/, ""),
      file: resolvedFile,
      license: row.license ?? row.provenance?.license ?? "unknown",
      author: row.author ?? row.provenance?.author,
      role,
      hash: row.hash ?? undefined,
      lfsPointer: /\.(glb|wav|ogg|mp3)$/.test(resolvedFile) ? isLfsPointer(ref, resolvedFile) : false
    };
    return { ...base, ...decide(base) };
  });
}
function parseLooseFiles(game, ref, historicalPath, sourceCommit, prefixes) {
  const files = listFiles(ref, historicalPath).filter((file) => /\.(glb|wav|ogg|mp3)$/.test(file));
  return files.map((file) => {
    const id = path.basename(file).replace(/\.[^.]+$/, "").replace(/\.[0-9a-f]{8}$/i, "");
    const role = inferRole(id, file, "model");
    const base = {
      game,
      historicalPath,
      sourceCommit,
      assetKey: id,
      file,
      license: "unknown",
      role,
      lfsPointer: isLfsPointer(ref, file)
    };
    return { ...base, ...decide(base) };
  }).filter((row) => prefixes.some((prefix) => row.assetKey.toLowerCase().includes(prefix.toLowerCase()) || row.file.includes(historicalPath)));
}
function parseRootCatalog(game, historicalPath, prefixes) {
  const root = JSON.parse(execFileSync("node", ["-e", "process.stdout.write(require('fs').readFileSync('aura.assets.json','utf8'))"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));
  const rows = Object.values(root.assets ?? root);
  return rows
    .filter((row) => (row.source ?? "").includes(historicalPath) || prefixes.some((prefix) => (row.id ?? "").toLowerCase().startsWith(prefix.toLowerCase())))
    .map((row) => {
      const base = {
        game,
        historicalPath,
        sourceCommit: "current-root-catalog",
        assetKey: row.id,
        file: row.outputPath ?? row.source ?? row.url,
        license: row.provenance?.license ?? row.license ?? "unknown",
        author: row.provenance?.author ?? row.author,
        role: row.role && row.role !== "unknown" ? row.role : inferRole(row.id ?? "", row.outputPath ?? "", row.type),
        hash: row.hash,
        lfsPointer: false
      };
      return { ...base, ...decide(base) };
    });
}

const records = [];
const refs = {};
for (const lane of lanes) {
  const commit = resolveRef(lane.ref);
  refs[lane.game] = { ref: lane.ref, commit, historicalPath: lane.historicalPath };
  const manifestRows = parseManifest(lane.game, lane.ref, lane.historicalPath, commit);
  const looseRows = parseLooseFiles(lane.game, lane.ref, lane.historicalPath, commit, lane.prefixes)
    .filter((loose) => !manifestRows.some((row) => row.file === loose.file || row.assetKey === loose.assetKey));
  const rootRows = parseRootCatalog(lane.game, lane.historicalPath, lane.prefixes)
    .filter((root) => !manifestRows.some((row) => row.assetKey === root.assetKey) && !looseRows.some((row) => row.assetKey === root.assetKey));
  records.push(...manifestRows, ...looseRows, ...rootRows);
}

const deduped = [];
const seen = new Set();
for (const row of records) {
  const key = `${row.game}\0${row.assetKey}\0${row.file}`;
  if (seen.has(key)) continue;
  seen.add(key);
  deduped.push(row);
}

const summary = {};
for (const lane of lanes) {
  const rows = deduped.filter((row) => row.game === lane.game);
  summary[lane.game] = {
    total: rows.length,
    reuse: rows.filter((row) => row.decision === "reuse").length,
    regenerate: rows.filter((row) => row.decision === "regenerate").length,
    procedural: rows.filter((row) => row.decision === "procedural").length,
    reject: rows.filter((row) => row.decision === "reject").length
  };
}

const output = {
  schema: "retired-17-asset-salvage/1.0",
  generatedAt: new Date().toISOString(),
  frozenDenominator: 17,
  sourceRefs: refs,
  summary,
  records: deduped
};
const outFile = "tests/reports/retired-17-rebuild/asset-salvage.json";
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify({ outFile, games: lanes.length, records: deduped.length, summary }, null, 2));
