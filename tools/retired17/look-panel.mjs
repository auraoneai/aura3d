#!/usr/bin/env node
// §8.1 item 1 panel round for one retired-17 game, from the final frames written by final-evidence-capture.mjs.
// Rubric: packages/aura3d-cli/skills/aura3d-art-direction/references/quality-bar.md (12 categories, 0-10 in 0.5 steps).
//
// This tool never scores a frame. It (a) assembles the round, (b) runs `aura3d look lint` from the route dir,
// (c) optionally asks the external Prism judge (`aura3d look judge --judge prism`, a paid model call, opt-in only) for
// seats you name, (d) writes a look-judgement skeleton for every other seat (human/external scorers fill them), and
// (e) in --validate mode checks each finished seat with `aura3d look judge --validate` and computes the panel verdict:
// median of the per-category medians >= 8 and no category median < 7, with no `look lint` error.
//
//   node tools/retired17/look-panel.mjs --game blockfall-reactor [--frames <dir>] [--out <dir>] [--seats 3] [--round 1]
//   node tools/retired17/look-panel.mjs --game blockfall-reactor --prism-seats 1     # seat-1 judged by Prism (paid)
//   node tools/retired17/look-panel.mjs --game blockfall-reactor --validate           # validate finished seats + verdict
//
// --frames defaults to evidence/<game>/screens/final; --out defaults to <frames>/look-panel.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const config = JSON.parse(readFileSync(join(repoRoot, "tools/retired17/final-evidence-signatures.json"), "utf8"));
const id = opt("game");
if (!id || !config.games[id]) { console.error(`usage: --game <${Object.keys(config.games).join("|")}> [--frames dir] [--out dir] [--seats 3] [--prism-seats n] [--validate]`); process.exit(2); }
const game = config.games[id];
const routeDir = join(repoRoot, game.app);
const framesDir = resolve(opt("frames", join(repoRoot, "evidence", id, "screens", "final")));
const outDir = resolve(opt("out", join(framesDir, "look-panel")));
const round = Number(opt("round", 1));
const seats = Number(opt("seats", 3));
const prismSeats = Number(opt("prism-seats", 0));
if (!(seats >= 1) || !(prismSeats >= 0) || prismSeats > seats) { console.error("--seats >= 1 and 0 <= --prism-seats <= --seats"); process.exit(2); }

const CATEGORIES = ["lighting", "shadows", "ibl_reflections", "environment_world", "atmospheric_effects", "material_quality", "modeling_assets", "composition", "camera", "postprocessing", "animation_quality", "ui_hud"];
const RUBRIC = "packages/aura3d-cli/skills/aura3d-art-direction/references/quality-bar.md";
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

/** `aura3d look ...` from the route dir via the repo CLI source (same path the PRD names). */
function cli(args, { capture = true } = {}) {
  const r = spawnSync("npx", ["tsx", "--tsconfig", join(repoRoot, "tsconfig.base.json"), join(repoRoot, "packages/aura3d-cli/src/cli.ts"), "look", ...args], { cwd: routeDir, encoding: "utf8", maxBuffer: 1 << 26, timeout: 600000, stdio: capture ? "pipe" : "inherit" });
  const clean = (s) => (s ?? "").split("\n").filter((l) => !/npm notice|DEP0205|trace-deprecation/.test(l)).join("\n").trim();
  return { status: r.status, stdout: clean(r.stdout), stderr: clean(r.stderr) };
}

// ---- (a) the round's shots: the §8.2.12 named frames, at most 4 (the Prism provider limit; one shot set for every seat) ----
const PREFERRED = ["1280-03-action.jpg", "1280-01-title.jpg", "1280-04-mid.jpg", "1280-05-results.jpg"];
if (!existsSync(framesDir)) { console.error(`frames dir not found: ${framesDir} (run final-evidence-capture.mjs first)`); process.exit(2); }
const available = readdirSync(framesDir);
const shotsFiles = PREFERRED.filter((n) => available.includes(n)).map((n) => join(framesDir, n));
const extra = available.filter((n) => /^(1280|390)-.*\.jpe?g$/i.test(n)).map((n) => join(framesDir, n)).filter((p) => !shotsFiles.includes(p));
if (shotsFiles.length === 0) { console.error(`no named 1280-0N-*.jpg frames in ${framesDir}`); process.exit(2); }
const shotPath = (p) => (p.startsWith(`${repoRoot}/`) ? relative(routeDir, p) : p);
const shots = shotsFiles.map((p) => ({ path: shotPath(p), sha256: sha(p) }));
const evidencePath = join(framesDir, "final-evidence.json");
const evidence = existsSync(evidencePath) ? JSON.parse(readFileSync(evidencePath, "utf8")) : null;
mkdirSync(outDir, { recursive: true });

// ---- (b) look lint ----
const lintRun = cli(["lint", "--json"]);
let lint;
try { lint = JSON.parse(lintRun.stdout); } catch { lint = { ok: false, parseError: true, exit: lintRun.status, stderr: lintRun.stderr.slice(-2000) }; }
const lintErrors = (lint.findings ?? []).filter((f) => f.severity === "error");

const seatFile = (n) => join(outDir, `seat-${n}.look-judgement.json`);
const skeleton = (n) => ({
  schema: "aura3d.look-judgement/1",
  round,
  shots,
  references: [],
  scores: {},
  observations: [],
  nextChange: { category: "", change: "", api: "" },
  judge: "",
  panel: {
    game: id, seat: n, scorer: "", scorerKind: "", rubric: RUBRIC, signatureFrame: shots[0].path,
    instructions: [
      `Score each of the 12 categories (${CATEGORIES.join(", ")}) 0-10 in 0.5 steps against ${RUBRIC}; omit a category the frames cannot show.`,
      "Every score below 7 needs an observations entry { category, seen } naming what is on screen.",
      "Fill nextChange {category, change, api} for the weakest category.",
      'Set panel.scorer to your name/id and panel.scorerKind to "human" or "external-model". Set judge to "self" for a non-Prism scorer (the CLI schema only knows "self" | "prism"); panel.scorer is what identifies you.',
      "The capturing/building agent must not fill a seat: a self-judgement does not count as a panel round (PRD §8.1)."
    ],
    extraFramesForContext: extra.map(shotPath)
  }
});

if (!flag("validate")) {
  // ---- (c)+(d) seats ----
  const seatRows = [];
  for (let n = 1; n <= seats; n++) {
    const file = seatFile(n);
    if (existsSync(file)) { seatRows.push({ seat: n, file, status: "exists (kept)" }); continue; }
    if (n <= prismSeats) {
      const r = cli(["judge", "--judge", "prism", "--shots", shotsFiles.join(","), "--round", String(round), "--item", `${id}-seat-${n}`, "--subject", `${game.displayName ?? id} (retired-17 rebuild, §6.1 signature: ${game.signature.event})`, "--out", file, "--json"]);
      if (r.status === 0 && existsSync(file)) {
        const j = JSON.parse(readFileSync(file, "utf8"));
        j.panel = { game: id, seat: n, scorer: "prism:claude-opus-5.5", scorerKind: "external-model", rubric: RUBRIC };
        writeFileSync(file, `${JSON.stringify(j, null, 2)}\n`);
        seatRows.push({ seat: n, file, status: "prism judged" });
      } else seatRows.push({ seat: n, file: null, status: `prism unavailable (exit ${r.status}): ${(r.stderr || r.stdout).slice(-300)}` });
      continue;
    }
    writeFileSync(file, `${JSON.stringify(skeleton(n), null, 2)}\n`);
    seatRows.push({ seat: n, file, status: "skeleton for a panel scorer" });
  }
  const roundDoc = {
    schema: "aura3d-retired17-look-panel-round/1", game: id, round, createdAt: new Date().toISOString(), rubric: RUBRIC, categories: CATEGORIES,
    passRule: "per-category median across valid seats; panel median (median of category medians) >= 8, no category median < 7, look lint has no error findings (PRD §8.1.1)",
    frames: shots, framesDir, renderer: evidence?.renderer ?? null, realGpu: evidence?.realGpu ?? null, signature: evidence?.signature ?? null,
    lint: { ok: lint.ok === true && lintErrors.length === 0, errors: lintErrors, warnings: (lint.findings ?? []).filter((f) => f.severity !== "error"), raw: lint.parseError ? lint : undefined },
    judgeAvailable: { command: "aura3d look judge --judge prism", note: "external model judge (Prism, paid); used only for seats named by --prism-seats" },
    seats: seatRows
  };
  writeFileSync(join(outDir, "panel-round.json"), `${JSON.stringify(roundDoc, null, 2)}\n`);
  console.log(JSON.stringify({ outDir, frames: shots.map((s) => s.path), lint: roundDoc.lint.ok ? "clean" : `${lintErrors.length} error(s): ${lintErrors.map((f) => `${f.rule} ${f.file}:${f.line}`).join("; ")}`, seats: seatRows.map((s) => `${s.seat}: ${s.status}`) }, null, 1));
  process.exit(0);
}

// ---- (e) validate finished seats + panel verdict ----
const rows = [], scorers = new Set();
for (let n = 1; n <= seats; n++) {
  const file = seatFile(n);
  const row = { seat: n, file, valid: false, problems: [] };
  rows.push(row);
  if (!existsSync(file)) { row.problems.push("missing"); continue; }
  const j = JSON.parse(readFileSync(file, "utf8"));
  const v = cli(["judge", "--validate", file, "--json"]);
  if (v.status !== 0) row.problems.push(...(v.stderr || v.stdout).split("\n").filter(Boolean));
  const scorer = j.panel?.scorer?.trim();
  if (!scorer) row.problems.push("panel.scorer is empty (unattributed seats do not count)");
  else if (/^(self|agent|evidence-tool|lead|picasso)$/i.test(scorer)) row.problems.push(`panel.scorer "${scorer}" is a self-judgement`);
  else if (scorers.has(scorer)) row.problems.push(`duplicate scorer "${scorer}"`);
  else scorers.add(scorer);
  const shotSet = new Set((j.shots ?? []).map((s) => s.sha256));
  if (!shots.every((s) => shotSet.has(s.sha256))) row.problems.push("seat judged a different frame set (sha256 mismatch with the current round)");
  row.scorer = scorer ?? null;
  row.scores = j.scores ?? {};
  row.valid = row.problems.length === 0;
}
const valid = rows.filter((r) => r.valid);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const categoryMedians = Object.fromEntries(CATEGORIES.map((c) => [c, median(valid.map((r) => r.scores[c]).filter((x) => typeof x === "number"))]));
const scored = Object.values(categoryMedians).filter((x) => x !== null);
const panelMedian = median(scored);
const failures = [];
if (valid.length < 2) failures.push(`only ${valid.length} valid seat(s); a panel needs at least 2 independent scorers`);
if (panelMedian === null || panelMedian < 8) failures.push(`panel median ${panelMedian} < 8`);
for (const [c, m] of Object.entries(categoryMedians)) if (m !== null && m < 7) failures.push(`${c} median ${m} < 7`);
const unscored = CATEGORIES.filter((c) => categoryMedians[c] === null);
if (lintErrors.length) failures.push(`look lint: ${lintErrors.length} error(s) (${lintErrors.map((f) => f.rule).join(", ")})`);
const verdict = { schema: "aura3d-retired17-look-panel-verdict/1", game: id, round, validatedAt: new Date().toISOString(), seats: rows, validSeats: valid.length, categoryMedians, unscoredCategories: unscored, panelMedian, lint: { errors: lintErrors }, pass: failures.length === 0, failures };
writeFileSync(join(outDir, "panel-verdict.json"), `${JSON.stringify(verdict, null, 2)}\n`);
console.log(JSON.stringify({ pass: verdict.pass, validSeats: valid.length, panelMedian, failures, seats: rows.map((r) => ({ seat: r.seat, valid: r.valid, problems: r.problems.slice(0, 4) })) }, null, 1));
process.exit(verdict.pass ? 0 : 1);
