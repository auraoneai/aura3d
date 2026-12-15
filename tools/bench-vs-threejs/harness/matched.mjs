import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { armOrder, tallyMatched } from "./tally.mjs";
import { captureDigest, encodeRadiance } from "../visual/capture.mjs";
import { checkFrame, manifestSha256, validatePlan } from "../visual/validate.mjs";

const manifest = JSON.parse(readFileSync(new URL("../visual/manifest.json", import.meta.url)));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fields = ["id", "cell", "backend", "browser", "device", "quality", "recipe", "loop", "seed", "viewport"];
const bound = ["fixtureSha256", "assetsSha256", "workloadSha256"];

export function* schedule(seq) {
  const [w, h, dpr] = manifest.viewports[seq.viewport];
  const base = { ...Object.fromEntries(fields.map((field) => [field, seq[field]])),
    width: w * dpr, height: h * dpr, dpr, resize: seq.resize };
  for (const arm of armOrder(seq.seed, 0)) yield { ...base, arm, mode: "visual" };
  if (seq.recipe !== "matched") return;
  for (const cache of ["cold", "warm"]) for (let pair = 0; pair < manifest.pairs; pair++) {
    for (const arm of armOrder(seq.seed, pair)) {
      yield { ...base, arm, mode: "timing", cache, pair, warmup: manifest.warmup, measure: manifest.measure,
        network: { mbit: 20, rttMs: 40, loss: 0 } };
    }
  }
}

// launch(job) starts a fresh isolated device session hosting matched-arm.mjs.
// The host returns {identity, capture(index), measure(), dispose()}. Identity
// must be observed in the loaded graph, never copied from the reference plan.
// No reference paths, expected camera, hashes or opposite-arm code go to it.
export async function capturePlan({ candidate, plan, root, launch, partial = false }) {
  const sequences = validatePlan(candidate, plan, partial);
  const batch = randomUUID();
  const directory = join(root, batch);
  mkdirSync(directory);
  const append = (name, row) => appendFileSync(join(directory, name + ".jsonl"), JSON.stringify(row) + "\n");
  const failures = [];
  writeFileSync(join(directory, "plan.json"), JSON.stringify(plan), { flag: "wx" });
  for (const seq of sequences.values()) {
    const loads = { cold: [], warm: [] };
    const jobs = [...schedule(seq)];
    for (const job of jobs) {
      const runId = randomUUID();
      let session;
      try {
        session = await launch({ ...job, runId });
        const actual = session.identity;
        if (!actual || actual.candidate !== candidate || actual.comparator !== manifest.comparator ||
            actual.manifestSha256 !== manifestSha256 || actual.lockfileSha256 !== plan.lockfileSha256 ||
            actual.tarballSetSha256 !== plan.tarballSetSha256 || actual.arm !== job.arm ||
            actual.graphSha256 !== seq.graphSha256[job.arm] ||
            [...fields, ...bound].some((field) => actual[field] !== seq[field])) throw new Error("device identity mismatch");
        const identity = { ...actual, ...job, runId };
        if (job.mode === "timing") {
          const row = { ...await session.measure(), ...identity };
          append("loads", row);
          const runs = loads[job.cache];
          runs.push(row);
          if (job.pair === 4 && runs.length === 10 && tallyMatched(seq, runs, job.cache, candidate).rerun) {
            for (let pair = 5; pair < 10; pair++) for (const arm of armOrder(seq.seed, pair)) {
              jobs.push({ ...job, arm, pair });
            }
          }
          continue;
        }
        mkdirSync(join(directory, runId));
        for (let index = 0; index < manifest.frames; index++) {
          const { display, radiance, ids, camera, ...sample } = await session.capture(index);
          const store = (suffix, bytes) => {
            const path = join(batch, runId, index + suffix);
            writeFileSync(join(root, path), bytes, { flag: "wx" });
            return { path, sha256: digest(bytes) };
          };
          const [w, h] = seq.loop === "reset" && index >= 180 ? seq.resize : [job.width, job.height];
          const png = Buffer.from(display);
          captureDigest(png);
          if (!(ids instanceof Uint32Array) || ids.length !== w * h || !camera) throw new Error("invalid attachments");
          const record = { ...sample, ...identity, camera, cameraSha256: digest(JSON.stringify(camera)),
            display: store(".png", png), radiance: store(".exr", encodeRadiance(radiance, w, h)),
            ids: store(".ids", Buffer.from(ids.buffer, ids.byteOffset, ids.byteLength)) };
          append("frames", record);
          checkFrame(record, seq, candidate, index);
          if (job.id === "B05") {
            const { measureWaterline, sampleFrame } = await import("../visual/fixtures/B05/fixture.mjs");
            const state = sampleFrame(index, { ...job, resizeWidth: seq.resize?.[0], resizeHeight: seq.resize?.[1] });
            const edge = measureWaterline(state, { index, width: w, height: h, ids, radiance, origin: "top-left" });
            append("waterline", { runId, index, ...edge, ids: record.ids, radiance: record.radiance });
            if (edge.heightErrorCm > 1) throw new Error("B05 waterline exceeds 1 cm at frame " + index);
          }
        }
      } catch (error) {
        const failure = { ...job, runId, candidate, failed: true, reason: String(error) };
        failures.push(failure);
        append("failures", failure);
      } finally {
        if (session) await session.dispose();
      }
    }
    if (seq.recipe === "matched") for (const cache of ["cold", "warm"]) {
      try {
        const result = tallyMatched(seq, loads[cache], cache, candidate);
        append("paired", { ...result, runIds: loads[cache].map((r) => r.runId) });
        if (!result.ok) throw new Error("paired performance threshold missed");
      } catch (error) {
        const failure = { id: seq.id, cell: seq.cell, candidate, cache, failed: true, reason: String(error) };
        failures.push(failure);
        append("failures", failure);
      }
    }
  }
  // Collection alone cannot qualify a run. validate.mjs must read and score
  // the files relative to the original frozen plan directory.
  return { directory, failures, collected: !failures.length };
}
