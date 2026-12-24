#!/usr/bin/env node
// E1 A/B result table: applies the rule in SPEC.md. node table.mjs [--prefix e1-652|e1-652-rr] ; AGENT_EVAL_EVIDENCE as for the runner.
// Writes <evidence>/<prefix>-result.json and prints markdown.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadTasks } from "../run-c1.mjs";

const REPO = resolve(import.meta.dirname, "../../../..");
const root = resolve(REPO, process.env.AGENT_EVAL_EVIDENCE ?? "evidence/agent-eval-c1");
const prefix = process.argv.includes("--prefix") ? process.argv[process.argv.indexOf("--prefix") + 1] : "e1-652";
const A = `${prefix}-base`, B = `${prefix}-sigshot`;
const json = (f, d = null) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);
const tasks = Object.fromEntries(loadTasks().tasks.map((t) => [t.id, t]));
const med = (v) => { const s = v.filter((x) => typeof x === "number").sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
const judge = json(join(root, B, `c1-judge-ab-${A}.json`));

const rows = [A, B].flatMap((batch) => {
  const score = json(join(root, batch, "c1-score.json"), {});
  return readdirSync(join(root, batch, "runs")).map((id) => {
    const r = json(join(root, batch, "runs", id, "run.json"));
    const t = tasks[r.task], ph = score[id]?.phases ?? {};
    const all = (p) => (p ? p.total > 0 && p.passed === p.total : false);
    const transcript = json(join(root, batch, "runs", id, "transcript.json"), []);
    const count = (f) => transcript.reduce((n, m) => n + (m.role === "assistant" && Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_use" && f(b)).length : 0), 0);
    return {
      batch, id, task: r.task, idx: r.idx, invalid: r.invalid, end: `${r.endReason}/${r.followUpEndReason}`, turns: r.usage?.turns, input: r.usage?.input, cacheRead: r.usage?.cacheRead, output: r.usage?.output, usd: r.cost?.listUsd, wallSec: Math.round((r.wallMs ?? 0) / 1000),
      rendered: Boolean(ph.main?.build?.ok && ph.main?.ready), errors: ph.main?.pageErrors?.length ?? null,
      main: ph.main?.probes?.[t.probe] ?? null, follow: ph.followup?.probes?.[t.followUp.probe] ?? null, again: ph.followup?.probes?.[t.probe] ?? null,
      mainAll: all(ph.main?.probes?.[t.probe]), followAll: all(ph.followup?.probes?.[t.followUp.probe]), visual: judge?.meanScores?.[id] ?? null,
      renders: count((b) => b.name === "aura3d" && b.input?.command === "render"), shots: count((b) => b.name === "aura3d" && b.input?.command === "render" && (b.input?.args ?? []).some((a) => /^--(screenshot|image)$/.test(a))),
      lookups: count((b) => b.name === "search" || b.name === "read_file" || (b.name === "aura3d" && b.input?.command === "info"))
    };
  });
}).filter((r) => !r.invalid);
const of = (b, t) => rows.filter((r) => r.batch === b && (t === "all" || r.task === t)).sort((x, y) => x.task - y.task || x.idx - y.idx);
const ids = [...new Set(rows.map((r) => r.task))].sort((a, b) => a - b);
const k = (v) => (v == null ? "-" : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : `${Math.round(v / 1e3)}K`);
const f = (v, d = 2) => (v == null ? "-" : v.toFixed(d));
const lower = [];
console.log("| task | arm | turns | input tokens | list $ | main / follow-up all-pass | rubric | renders | lookups |\n|---|---|---|---|---|---|---|---|---|");
for (const t of [...ids, "all"]) {
  const [a, b] = [of(A, t), of(B, t)];
  if (t !== "all" && med(b.map((r) => r.turns)) < med(a.map((r) => r.turns)) && med(b.map((r) => r.input)) < med(a.map((r) => r.input))) lower.push(t);
  for (const [name, x] of [["baseline", a], ["test", b]]) {
    const list = (g, h) => (t === "all" ? `**${h(med(x.map(g)))}**` : `${x.map((r) => h(g(r))).join(", ")} (**${h(med(x.map(g)))}**)`);
    console.log(`| ${t === "all" ? "all" : `${t} ${tasks[t].slug}`} | ${name} | ${list((r) => r.turns, String)} | ${list((r) => r.input, k)} | ${f(x.reduce((s, r) => s + r.usd, 0))} | ${x.filter((r) => r.mainAll).length}/${x.length}, ${x.filter((r) => r.followAll).length}/${x.length} | ${f(x.some((r) => r.visual != null) ? x.reduce((s, r) => s + (r.visual ?? 0), 0) / x.filter((r) => r.visual != null).length : null)} | ${med(x.map((r) => r.renders))} (${x.reduce((s, r) => s + r.shots, 0)} asked for a PNG) | ${med(x.map((r) => r.lookups))} |`);
  }
}
const [a, b] = [of(A, "all"), of(B, "all")];
const n = (x, g) => x.filter(g).length;
const wins = (w) => (judge?.pairs ?? []).filter((p) => p.winner === w).length;
const pairs = wins("A") + wins("B") + wins("tie");
const mean = (x) => { const v = x.map((r) => r.visual).filter((s) => s != null); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null; };
const rule = {
  efficiency: { lowerOn: lower, of: ids.length, pass: lower.length >= 3 },
  functional: { main: [n(a, (r) => r.mainAll), n(b, (r) => r.mainAll)], followUp: [n(a, (r) => r.followAll), n(b, (r) => r.followAll)], pass: n(b, (r) => r.mainAll) >= n(a, (r) => r.mainAll) && n(b, (r) => r.followAll) >= n(a, (r) => r.followAll) },
  visual: judge ? { testWins: wins("B"), baselineWins: wins("A"), ties: wins("tie"), winRate: (wins("B") + wins("tie") / 2) / pairs, meanRubric: [mean(a), mean(b)], pass: (wins("B") + wins("tie") / 2) / pairs >= 0.5 && mean(b) >= mean(a) } : null
};
rule.ship = Boolean(rule.efficiency.pass && rule.functional.pass && rule.visual?.pass);
console.log(`\n${JSON.stringify(rule, null, 1)}`);
writeFileSync(join(root, `${prefix}-result.json`), JSON.stringify({ rule, judgeCost: judge?.judgeCost ?? null, rows }, null, 1));
