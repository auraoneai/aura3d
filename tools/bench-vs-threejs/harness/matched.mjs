import { captureVariants, composeCapture } from "./isolated-captures.mjs";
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
      const sessions = [];
      try {
        const variants = captureVariants(job);
        const session = await launch({ ...variants[0], runId });
        sessions.push(session);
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
        for (const variant of variants.slice(1)) {
          const control = await launch({ ...variant, runId: randomUUID() });
          sessions.push(control);
          if (control === session || !control.identity ||
              Object.keys(actual).some(key => control.identity[key] !== actual[key])) {
            throw new Error("mismatched visual control identity");
          }
        }
        const measurements = [];
        mkdirSync(join(directory, runId));
        for (let index = 0; index < manifest.frames; index++) {
          const frames = [];
          for (const stream of sessions) frames.push(await stream.capture(index));
          const store = (suffix, bytes) => {
            const path = join(batch, runId, index + suffix);
            writeFileSync(join(root, path), bytes, { flag: "wx" });
            return { path, sha256: digest(bytes) };
          };
          const [w, h] = seq.loop === "reset" && index >= 180 ? seq.resize : [job.width, job.height];
          const controls = [];
          if (frames.length > 1) {
            for (const [i, raw] of frames.entries()) {
              const prefix = ".pass" + i;
              const overlays = {};
              if (raw.overlays) for (const key of ["visiblePng", "textHiddenPng", "safeEdgePng"]) {
                overlays[key] = store(prefix + "." + key + ".png", raw.overlays[key]);
              }
              const control = { runId, index, variant: variants[i], overlays, camera: raw.camera,
                mobileControl: raw.mobileControl, waterObservation: raw.waterObservation, timeUs: raw.timeUs,
                display: store(prefix + ".png", raw.display),
                ids: store(prefix + ".ids", Buffer.from(raw.ids.buffer, raw.ids.byteOffset, raw.ids.byteLength)),
                radiance: store(prefix + ".exr", encodeRadiance(raw.radiance, w, h)) };
              controls.push(control);
              append("controls", control);
            }
          }
          const { display, radiance, ids, normals, camera, ...sample } = frames.length === 1
            ? frames[0] : await composeCapture(job, frames, index, w, h);
          const png = Buffer.from(display);
          captureDigest(png);
          if (!(ids instanceof Uint32Array) || ids.length !== w * h || !camera) throw new Error("invalid attachments");
          const normalFile = job.id === "B06" ? storeNormals(normals, w, h, store) : {};
          const record = { ...sample, ...identity, ...normalFile, ...(controls.length && { controls }), camera, cameraSha256: digest(JSON.stringify(camera)),
            display: store(".png", png), radiance: store(".exr", encodeRadiance(radiance, w, h)),
            ids: store(".ids", Buffer.from(ids.buffer, ids.byteOffset, ids.byteLength)) };
          append("frames", record);
          checkFrame(record, seq, candidate, index);
          if (job.id === "B05") {
            measurements.push(sample.isolation);
            if (sample.isolation.heightErrorCm > 1) throw new Error("B05 waterline exceeds 1 cm at frame " + index);
          }
        }
        if (job.id === "B05") {
          const { assertWaterSequence } = await import("../visual/fixtures/B05/fixture.mjs");
          assertWaterSequence(measurements);
        }
      } catch (error) {
        const failure = { ...job, runId, candidate, failed: true, reason: String(error) };
        failures.push(failure);
        append("failures", failure);
      } finally {
        const retired = await Promise.allSettled(sessions.map(async stream => stream.dispose()));
        for (const result of retired) if (result.status === "rejected") {
          const failure = { ...job, runId, candidate, failed: true, reason: String(result.reason) };
          failures.push(failure);
          append("failures", failure);
        }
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

export function storeNormals(normals, width, height, store) {
  if (!(normals instanceof Float32Array) || normals.length !== width * height * 3) {
    throw new Error("missing B06 signed XYZ normal plane");
  }
  for (const value of normals) {
    if (!Number.isFinite(value) || Math.abs(value) > 1.001) throw new Error("invalid B06 normal component");
  }
  return { normals: store(".normals", Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength)) };
}
