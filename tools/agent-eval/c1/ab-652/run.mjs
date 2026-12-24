#!/usr/bin/env node
// E1 A/B runner (SPEC.md): both arms at the same time, one replicate after another, with a list-price stop line.
//   node tools/agent-eval/c1/ab-652/run.mjs [--prefix e1-652-rr] [--reps 1,2,3] [--tasks 101,102,104,106,109] [--cap 108] [--concurrency 5]
// Environment for the agents' box: PRISM_KEY_FILE, AGENT_EVAL_AURA_VERSION=6.5.1, AGENT_EVAL_BASE_ROOT, AGENT_EVAL_WORK.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "../../../..");
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const reps = opt("--reps", "1,2,3").split(",").map(Number);
const tasks = opt("--tasks", "101,102,104,106,109");
const cap = Number(opt("--cap", 108));
const prefix = opt("--prefix", "e1-652");
// Spend that no run.json holds: runs stopped by hand, an upper bound.
const already = Number(opt("--already-spent", 0));
const evidence = resolve(REPO, process.env.AGENT_EVAL_EVIDENCE ?? "evidence/agent-eval-c1");

export const ARMS = {
  [`${prefix}-base`]: { AGENT_EVAL_RENDER_DESC: "summary" },
  [`${prefix}-sigshot`]: { AGENT_EVAL_RENDER_SHOT: "1", AGENT_EVAL_SIGNATURES: join(HERE, "signatures.md") }
};

// The probes are part of the spec: refuse to spend money against a file that is not the frozen one.
const frozen = readFileSync(join(HERE, "PROBE.sha256"), "utf8").trim().split(/\s+/)[0];
if (createHash("sha256").update(readFileSync(join(HERE, "../probes.mjs"))).digest("hex") !== frozen) throw new Error("probes.mjs differs from PROBE.sha256");

/** List-price dollars of every run recorded so far for this A/B, valid or not. */
export function spent() {
  let usd = already;
  for (const batch of existsSync(evidence) ? readdirSync(evidence).filter((b) => b.startsWith("e1-652")) : []) {
    const runs = join(evidence, batch, "runs");
    for (const id of existsSync(runs) ? readdirSync(runs) : []) {
      const file = join(runs, id, "run.json");
      if (existsSync(file)) usd += JSON.parse(readFileSync(file, "utf8")).cost?.listUsd ?? 0;
    }
  }
  return usd;
}

const batch = (name, env, idx) => new Promise((done) => {
  const child = spawn(process.execPath, [join(HERE, "../run-c1.mjs"), "--arm", "aura", "--task", tasks, "--runs", "3", "--idx", String(idx), "--batch", name, "--concurrency", opt("--concurrency", "5"), "--docs-ref", opt("--docs-ref", "v6.5.1"), "--docs-root", opt("--docs-root", "/tmp/agents/docs")], { stdio: "inherit", env: { ...process.env, ...env } });
  child.on("exit", done);
});

let worst = 0;
for (const idx of reps) {
  const before = spent();
  if (before + worst > cap) {
    console.log(`[e1] stop before replicate ${idx}: $${before.toFixed(2)} spent, a replicate has cost up to $${worst.toFixed(2)}, stop line $${cap}`);
    process.exit(3);
  }
  const codes = await Promise.all(Object.entries(ARMS).map(([name, env]) => batch(name, env, idx)));
  const after = spent();
  worst = Math.max(worst, after - before);
  console.log(`[e1] replicate ${idx} done (exit ${codes.join(",")}): $${(after - before).toFixed(2)}, total $${after.toFixed(2)}`);
}
