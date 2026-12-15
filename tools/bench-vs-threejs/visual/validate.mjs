#!/usr/bin/env node
import { calibrationCamera, opticalPass } from "./fixtures/B05/probes.mjs";
// node validate.mjs --candidate SHA --plan visual-plan.json --records frames.jsonl
// The plan (including the independent reference and per-frame camera hashes) must
// be frozen BEFORE capturing either arm. Paths are relative to the plan directory.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, createReadStream } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { captureDigest, decodeRadiance } from "./capture.mjs";
import { fixtureIdentity } from "./fixture-identity.mjs";
import { captureVariants, composeCapture, controlKey } from "../harness/isolated-captures.mjs";
import { tallyMatched } from "../harness/tally.mjs";
import { measureRegions, scoreFrame, scoreGates, scoreSeeds, scoreTemporal } from "./score.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifestBytes = readFileSync(new URL("./manifest.json", import.meta.url));
export const manifestSha256 = hash(manifestBytes);
const manifest = JSON.parse(manifestBytes);
const sha = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const text = (v) => typeof v === "string" && v.trim().length > 0;
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const finite = (v) => Number.isFinite(v) && v >= 0;
const assert = (ok, reason) => { if (!ok) throw new Error(reason); };
const fields = ["id", "cell", "backend", "browser", "device", "quality", "recipe", "loop", "seed"];
const key = (r) => JSON.stringify(fields.map((k) => r[k]));
const sceneFor = (id) => manifest.scenes.find((s) => s.id === id);

function checkLink(link) {
  assert(text(link?.path) && !isAbsolute(link.path) && !link.path.split(/[\\/]/).includes("..") &&
    sha(link.sha256), "unbound artifact");
}

function readBound(root, file) {
  checkLink(file);
  const path = realpathSync(resolve(root, file.path));
  const local = relative(realpathSync(root), path);
  assert(local && !isAbsolute(local) && local !== ".." && !local.startsWith(".." + sep), "artifact outside capture root");
  const bytes = readFileSync(path);
  assert(hash(bytes) === file.sha256, "artifact digest mismatch: " + file.path);
  return bytes;
}

async function decodeDisplay(bytes, width, height) {
  captureDigest(bytes);
  // Do not let a tolerant decoder ignore bad checksums or a substituted PNG size.
  assert(bytes.toString("ascii", 12, 16) === "IHDR" && bytes.readUInt32BE(16) === width &&
    bytes.readUInt32BE(20) === height && bytes[24] === 8 && [2, 6].includes(bytes[25]), "wrong display encoding or dimensions");
  let at = 8;
  while (at < bytes.length) {
    const end = at + 8 + bytes.readUInt32BE(at);
    assert(end + 4 <= bytes.length && crc32(bytes.subarray(at + 4, end)) === bytes.readUInt32BE(end), "corrupt PNG chunk");
    if (bytes.toString("ascii", at + 4, at + 8) === "IEND") assert(end + 4 === bytes.length, "trailing PNG bytes");
    at = end + 4;
  }
  const { data, info } = await sharp(bytes, { failOn: "warning", limitInputPixels: width * height })
    .raw().toBuffer({ resolveWithObject: true });
  if (info.channels === 3) return data;
  assert(info.channels === 4, "wrong channel count");
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    assert(data[i * 4 + 3] === 255, "uncomposited display alpha");
    rgb[3 * i] = data[4 * i];
    rgb[3 * i + 1] = data[4 * i + 1];
    rgb[3 * i + 2] = data[4 * i + 2];
  }
  return rgb;
}

export async function decodeFrame(root, record, width, height, guides = false) {
  const plane = (file, Type, channels) => {
    const bytes = readBound(root, file);
    assert(bytes.length === width * height * channels * Type.BYTES_PER_ELEMENT, "guide byte length");
    return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  return {
    width, height, rgb: await decodeDisplay(readBound(root, record.display), width, height),
    linear: decodeRadiance(readBound(root, record.radiance), width, height),
    ids: plane(record.ids, Uint32Array, 1),
    ...(record.normals && { normals: plane(record.normals, Float32Array, 3) }),
    ...(guides && { motionXY: plane(record.motionXY, Float32Array, 2), visibility: plane(record.visibility, Uint8Array, 1) })
  };
}

// Recompute derived masks from digest-bound control captures. A score or a
// submitted mask on its own cannot establish the origin of changed pixels.
export async function verifyControls(root, record, sample) {
  const { width, height } = sample;
  const variants = captureVariants({ ...record, mode: "visual" });
  if (variants.length === 1) return;
  assert(record.controls?.length === variants.length, "missing isolation controls");
  const inputs = [];
  const controls = {};
  const base = record.display.path.slice(0, -4);
  assert(base.endsWith("/" + record.runId + "/" + record.frame), "unbound control path");
  for (const [i, expected] of variants.entries()) {
    const row = record.controls[i];
    const expectedCameraSha256 = record.id === "B05" && opticalPass(expected.waterIsolation)
      ? hash(JSON.stringify(calibrationCamera())) : record.cameraSha256;
    const path = base + ".pass" + i;
    assert(row.runId === record.runId && row.index === record.frame && row.timeUs === record.timeUs &&
      hash(JSON.stringify(row.camera)) === expectedCameraSha256 &&
      [...fields, "arm", "mode", "coatPass", "absorptionPass", "roomPass", "waterIsolation", "b06ShadowPass", "revealEdge", "mobilePass"]
        .every(k => row.variant[k] === expected[k]) &&
      row.display.path === path + ".png" && row.ids.path === path + ".ids" && row.radiance.path === path + ".exr",
      "substituted isolation input");
    const raw = await decodeFrame(root, row, width, height);
    controls[expected[controlKey(record.id)]] = raw;
    const input = { ...row.variant, frame: row.index, timeUs: row.timeUs, camera: row.camera,
      ids: raw.ids, radiance: raw.linear, display: readBound(root, row.display), mobileControl: row.mobileControl, waterObservation: row.waterObservation };
    if (record.id === "B10" && i === 0) {
      input.overlays = { width, height };
      for (const name of ["visible", "textHidden", "safeEdge"]) {
        const key = name + "Png";
        assert(row.overlays[key].path === path + "." + key + ".png", "substituted overlay");
        const png = readBound(root, row.overlays[key]);
        await decodeDisplay(png, width, height);
        input.overlays[key] = png;
        input.overlays[name] = await sharp(png).ensureAlpha().raw().toBuffer();
      }
    }
    inputs.push(input);
  }
  const replay = await composeCapture(record, inputs, record.frame, width, height);
  assert(hash(replay.display) === record.display.sha256 && record.controls[0].radiance.sha256 === record.radiance.sha256 &&
    sample.ids.every((value, i) => value === replay.ids[i]) &&
    JSON.stringify(record.isolation) === JSON.stringify(replay.isolation), "isolation replay mismatch");
  sample.controls = controls;
  if (record.id === "B05") {
    assert(replay.isolation.heightErrorCm <= 1, "waterline exceeds 1 cm");
    assert(JSON.stringify(replay.water) === JSON.stringify(record.water) &&
      JSON.stringify(replay.waterObservation) === JSON.stringify(record.waterObservation), "water probe replay mismatch");
  }
}

export function validateReference(reference, masks, graphHashes) {
  assert(["analytic", "authored", "converged"].includes(reference?.kind) && sha(reference.generatorSha256) &&
    !graphHashes.includes(reference.generatorSha256), "missing or self-generated reference");
  if (reference.kind !== "converged") return;
  assert(Array.isArray(reference.convergence), "missing reference convergence");
  let stable = 0, previous;
  for (const [i, point] of reference.convergence.entries()) {
    assert(point.samples === 512 * 2 ** i && masks.every((name) => finite(point.means?.[name])), "invalid convergence samples");
    const changed = (name) => Math.abs(point.means[name] - previous[name]) >= 0.005 * Math.max(1e-12, previous[name]);
    stable = previous && !masks.some(changed) ? stable + 1 : 0;
    previous = point.means;
  }
  assert(stable >= 2, "reference has not converged twice for every mask");
}

function extent(seq, frame) {
  const [w, h, dpr] = manifest.viewports[seq.viewport];
  return seq.loop === "reset" && frame >= 180 ? seq.resize : [w * dpr, h * dpr];
}

function validateSequence(seq) {
  const scene = sceneFor(seq.id);
  assert(scene && fields.slice(1, 6).every((field) => text(seq[field])) &&
    ["webgl2", "webgpu"].includes(seq.backend) && manifest.recipes.includes(seq.recipe) &&
    manifest.loops.includes(seq.loop) && count(seq.seed) && Object.hasOwn(manifest.viewports, seq.viewport), "invalid scene, device or variant");
  if (seq.loop === "reset") {
    const initial = extent(seq, 0);
    assert(Array.isArray(seq.resize) && seq.resize.length === 2 && seq.resize.every((n) => count(n) && n > 0) &&
      seq.resize.some((n, i) => initial[i] !== n) && seq.resize[0] * seq.resize[1] <= 16_777_216, "missing or ineffective resize");
  }
  assert([seq.fixtureSha256, seq.assetsSha256, seq.workloadSha256, ...manifest.arms.map((a) => seq.graphSha256?.[a])].every(sha),
    "incomplete fixture or graph identity");
  validateReference(seq.reference, scene.masks, Object.values(seq.graphSha256));
  assert(seq.reference.frames?.length === manifest.frames, "incomplete reference sequence");
  for (const ref of seq.reference.frames) {
    if (seq.id === "B06") checkLink(ref.normals);
    assert(sha(ref.cameraSha256), "missing camera hash");
    for (const plane of ["display", "radiance", "ids", "motionXY", "visibility"]) checkLink(ref[plane]);
  }
}

export function validatePlan(candidate, plan, partial = false) {
  assert(typeof candidate === "string" && /^[a-f0-9]{40}$/.test(candidate) && plan?.candidate === candidate &&
    plan.comparator === manifest.comparator && plan.manifestSha256 === manifestSha256 &&
    sha(plan.lockfileSha256) && sha(plan.tarballSetSha256), "candidate or manifest identity mismatch");
  assert(Array.isArray(plan.sequences) && plan.sequences.length, "empty visual plan");
  const sequences = new Map(), cells = new Map();
  for (const seq of plan.sequences) {
    validateSequence(seq);
    const id = key(seq);
    assert(!sequences.has(id), "duplicate sequence " + id);
    sequences.set(id, seq);
    const cell = JSON.stringify([...fields.slice(0, 6).map((field) => seq[field]), seq.viewport]);
    const family = cells.get(cell) ?? new Map();
    const variants = family.get(seq.seed) ?? new Set();
    variants.add(seq.recipe + "/" + seq.loop);
    family.set(seq.seed, variants);
    cells.set(cell, family);
  }
  if (!partial) {
    for (const scene of manifest.scenes) {
      const scoped = plan.sequences.filter((seq) => seq.id === scene.id);
      const required = scene.id === "B10" ? ["mobile"] : ["desktop", "low"];
      for (const viewport of required) assert(scoped.some((seq) => seq.viewport === viewport), "missing " + scene.id + " " + viewport);
    }
    for (const [cell, family] of cells) {
      const seedCount = JSON.parse(cell)[0] === "B07" ? manifest.seedsForStochastic : 1;
      for (let i = 0; i < seedCount; i++) assert(family.has(manifest.seed + i), "missing seed " + (manifest.seed + i) + " in " + cell);
      for (const variants of family.values()) {
        assert(variants.size === manifest.recipes.length * manifest.loops.length, "missing recipe or loop " + cell);
      }
    }
  }
  return sequences;
}

// The moving agent batch uploads transforms each frame. CPU-side guesses about
// edits or an aggregate from the last frame cannot stand in for GPU submissions.
export function validateScaleTelemetry(t, frame, passes) {
  assert(t?.index === frame && t.unknownWrites === 0 && !t.unknownCommands,
    "missing or incomplete B09 renderer events");
  assert(Array.isArray(t.uploads) && t.uploads.length > 0 && t.uploads.every(span =>
    count(span?.bufferId) && span.bufferId > 0 && count(span.offset) && count(span.bytes) &&
    span.bytes > 0 && count(span.changedBytes) && span.changedBytes > 0 &&
    span.changedBytes <= span.bytes && count(span.offset + span.bytes)), "invalid or unchanged B09 upload");
  assert(count(t.shadowDraws) && t.shadowDraws > 0 &&
    t.shadowDraws <= passes.reduce((n, pass) => n + pass.draws, 0), "unverified B09 shadow draws");
}

export function checkFrame(record, seq, candidate, next) {
  const r = record;
  assert(r.candidate === candidate && r.manifestSha256 === manifestSha256 &&
    fields.every((name) => r[name] === seq[name]) && manifest.arms.includes(r.arm) && text(r.runId), "stale frame or unknown arm");
  assert(r.frame === next && count(next) && next < manifest.frames &&
    r.timeUs === Math.round(next * 1e6 / manifest.hz), "duplicate, missing or mistimed frame");
  const ref = seq.reference.frames[next];
  assert(r.fixtureSha256 === seq.fixtureSha256 && r.assetsSha256 === seq.assetsSha256 &&
    r.workloadSha256 === seq.workloadSha256 && r.graphSha256 === seq.graphSha256[r.arm] &&
    r.cameraSha256 === ref.cameraSha256, "mismatched workload, camera or graph");
  const reset = next === 0 || (seq.loop === "reset" && (next === 120 || next === 180));
  assert(r.historyReset === reset, "incorrect history generation");
  assert(r.exposureEV === 0 && r.renderScale === 1 && r.visible === true && r.fallback === false &&
    Array.isArray(r.errors) && r.errors.length === 0 && r.missingDraws === 0, "fallback, exposure change, render error or missing draw");
  assert(Array.isArray(r.passes) && r.passes.some((p) => p.draws > 0) &&
    r.passes.every((p) => text(p.name) && count(p.draws) && count(p.triangles)), "invalid draw accounting");
  if (r.id === "B09") validateScaleTelemetry(r.telemetry, next, r.passes);
  const timing = r.timing;
  assert(timing && ["frameMs", "taskMs", "compileMs", "gpuMs"].every((k) => finite(timing[k])) &&
    timing.frameMs > 0 && timing.gpuMs > 0 && timing.gpuValid === true &&
    ["heapBytes", "gpuBytes", "transferBytes"].every((k) => count(timing[k])), "missing or invalid frame timing");
  for (const plane of ["display", "radiance", "ids", ...(seq.id === "B06" ? ["normals"] : [])]) {
    checkLink(r[plane]);
    assert(r[plane].path !== ref[plane].path, "candidate shares reference path");
  }
  if (next !== manifest.frames - 1) assert(r.gates === undefined, "premature scene gates");
  return reset;
}

function asResult(r, metric, units, threshold, value, pass, artifacts) {
  return {
    id: r.id, candidate: r.candidate, manifestSha256, comparator: manifest.comparator, cell: r.cell, arm: r.arm,
    runId: r.runId, metric: r.recipe + "/" + r.loop + "/" + r.seed + "/" + r.frame + "/" + metric,
    units, threshold, value, status: pass ? "pass" : "fail", ...(!pass && { reason: "threshold missed" }), artifacts
  };
}

// The timing run is independent from image capture. Validate all five restarted
// pairs before releasing their raw arrays, keeping peak memory bounded.
export async function pairedLoads(sequences, loads, candidate, plan) {
  const expected = new Map([...sequences].filter(([, seq]) => seq.recipe === "matched"));
  const paired = [], seen = new Set();
  let group;
  const batches = new Map([["cold", []], ["warm", []]]);
  const consume = () => {
    if (group === undefined) return;
    const seq = expected.get(group);
    assert(seq, "unregistered or repeated timing sequence");
    const { id, cell, device, backend, browser, quality, loop, seed } = seq;
    for (const [cache, runs] of batches) {
      const report = tallyMatched(seq, runs, cache, candidate);
      assert(!report.rerun, "indeterminate timing comparison needs a second batch");
      paired.push({ id, cell, device, backend, browser, quality, loop, seed, ...report });
      runs.length = 0;
    }
    expected.delete(group);
  };
  for await (const load of loads) {
    const name = key(load);
    if (group !== name) consume();
    group = name;
    if (plan) checkBuild(load, plan);
    assert(text(load.runId) && !seen.has(load.runId), "duplicate timing run ID");
    seen.add(load.runId);
    const runs = batches.get(load.cache);
    assert(runs && runs.length < manifest.pairs * 4, "unknown cache policy or extra timing loads");
    runs.push(load);
  }
  consume();
  assert(!expected.size, "missing paired loads " + expected.keys().next().value);
  return paired;
}

function checkBuild(record, plan) {
  assert(record.manifestSha256 === manifestSha256 && record.comparator === manifest.comparator &&
    record.lockfileSha256 === plan.lockfileSha256 && record.tarballSetSha256 === plan.tarballSetSha256,
    "stale package or comparator identity");
}

// Iterate JSONL in sequence order, retaining a single previous frame. A comparative
// control can miss the absolute bar. Its errors are reported alongside Aura's.
// Keep sequence state local to one arm. A supplied summary can only
// corroborate the decoded measurements, never stand in for them.
export async function openSceneMeasurements(seq, arm) {
  assert(sceneFor(seq.id) && manifest.arms.includes(arm), "unknown fixture or arm");
  const { createGateReader } = await import(/* @vite-ignore */ `./fixtures/${seq.id}/gates.mjs`);
  const [width, height] = extent(seq, 0);
  const reader = createGateReader({ ...seq, arm, width, height });
  let next = 0;
  return {
    async push(input) {
      assert(input.frame === next && next < manifest.frames, "scene frame out of order");
      await reader.push(input);
      next++;
    },
    async finish(submitted) {
      assert(next === manifest.frames, "incomplete scene measurements");
      const measured = await reader.finish();
      assert(submitted === undefined || isDeepStrictEqual(submitted, measured), "scene gates differ from replay");
      return measured;
    }
  };
}

export async function validateRun({ candidate, plan, records, loads, root, partial = false }) {
  const issues = [], results = [], stochastic = [], summaries = new Map();
  let timing = [];
  const fail = (r, reason) => issues.push({
    id: r?.id ?? "WP24", cell: r?.cell, arm: r?.arm, frame: r?.frame, expected: "complete paired visual evidence",
    observed: reason, rerun: "node tools/bench-vs-threejs/visual/validate.mjs --candidate " + candidate +
      " --plan visual-plan.json --records frames.jsonl"
  });
  const seen = new Set(), runs = new Set();
  let active, previous, next, runId, gateReader;
  try {
    const sequences = validatePlan(candidate, plan, partial);
    if (!partial) {
      const fixtures = new Map();
      for (const seq of sequences.values()) {
        if (!fixtures.has(seq.id)) fixtures.set(seq.id, await fixtureIdentity(seq.id, root));
        const frozen = fixtures.get(seq.id);
        assert(frozen.fixtureSha256 === seq.fixtureSha256 && frozen.assetsSha256 === seq.assetsSha256,
          "stale fixture or asset manifest " + seq.id);
      }
    }
    const water = [];
    for await (const r of records) {
      const seq = sequences.get(key(r));
      if (!seq || !manifest.arms.includes(r.arm)) {
        fail(r, "unknown sequence or arm");
        continue;
      }
      const group = key(seq) + "/" + r.arm;
      try {
        if (group !== active) {
          assert(!seen.has(group) && !runs.has(r.runId), "duplicate or interleaved sequence");
          runs.add(r.runId);
          active = group;
          next = 0;
          runId = r.runId;
          previous = undefined;
          if (!partial) {
            gateReader = await openSceneMeasurements(seq, r.arm);
          }
        }
        assert(r.runId === runId, "mixed runs");
        if (!partial) {
          checkBuild(r, plan);
          assert(r.viewport === seq.viewport && r.camera && hash(JSON.stringify(r.camera)) === r.cameraSha256,
            "camera bytes or viewport mismatch");
        }
        const reset = checkFrame(r, seq, candidate, next);
        const [w, h] = extent(seq, r.frame);
        const ref = seq.reference.frames[r.frame];
        const reference = await decodeFrame(root, ref, w, h, true);
        const sample = await decodeFrame(root, r, w, h);
        if (!partial || r.controls) {
          await verifyControls(root, r, sample);
          if (r.id === "B05") {
            if (!next) water.length = 0;
            water.push(r.isolation);
            if (next === manifest.frames - 1) (await import("./fixtures/B05/fixture.mjs")).assertWaterSequence(water);
          }
        }
        if (!partial) {
          if (ref.controls) {
            reference.controls = {};
            for (const name of ["alternate", "clear", "reflection"]) {
              if (ref.controls[name]) reference.controls[name] = await decodeFrame(root, ref.controls[name], w, h);
            }
          }
          await gateReader.push({ frame: r.frame, record: r, sample, reference });
        }
        const scene = sceneFor(r.id);
        const temporal = scoreTemporal(sample, reference, scene.masks.length, reset ? undefined : previous);
        previous = temporal.state;
        const required = r.arm === "aura" && seq.recipe !== "default";
        const report = (metric, units, threshold, value, pass, artifacts) => {
          results.push(asResult(r, metric, units, threshold, value, pass, artifacts));
          if (required && !pass) fail(r, metric + ": " + value + " expected " + threshold);
        };
        report("temporal", "8-bit codes", "<= 3", temporal.p95, temporal.p95 <= 3, [r.display, ref.display, ref.motionXY]);
        report("lateDisocclusions", "pixels", "= 0", temporal.stale, temporal.stale === 0, [r.display, ref.display, ref.visibility]);
        if (manifest.keyframes.includes(r.frame)) {
          if (seq.id === "B07") {
            const groupId = JSON.stringify([key({ ...seq, seed: null }), r.frame, r.arm]);
            const list = summaries.get(groupId) ?? [];
            list.push({ seed: r.seed, sample: measureRegions(sample, scene.masks), reference: measureRegions(reference, scene.masks) });
            summaries.set(groupId, list);
            if (list.length === manifest.seedsForStochastic) {
              const scores = scoreSeeds(list, scene.masks, manifest.seed);
              const { id, cell, arm, loop, recipe, frame } = r;
              stochastic.push({ id, cell, arm, loop, recipe, frame, scores });
              for (const [name, score] of Object.entries(scores)) if (required && !score.pass) fail(r, "stochastic radiance or coverage " + name);
              summaries.delete(groupId);
            }
          }
          const regions = scoreFrame(sample, reference, scene.masks);
          for (const [mask, m] of Object.entries(regions)) {
            for (const [name, units, threshold, pass] of [
              ["ssim", "SSIM", ">= 0.97", m.ssim >= 0.97],
              ["medianDeltaE", "CIEDE2000", "<= 2", m.medianDeltaE <= 2],
              ["p95DeltaE", "CIEDE2000", "<= 5", m.p95DeltaE <= 5],
              ["p95Relative", "fraction", "<= 0.05", m.p95Relative <= 0.05],
              ["maxDark", "linear", "<= 0.005", m.maxDark <= 0.005],
              ["iou", "IoU", ">= 0.99", m.iou >= 0.99]
            ]) report(mask + "/" + name, units, threshold, m[name], pass,
              [r.display, r.ids, r.radiance, ref.display, ref.ids, ref.radiance]);
          }
        }
        if (++next === manifest.frames) {
          const measured = partial ? r.gates : await gateReader.finish(r.gates);
          const gates = scoreGates(scene, measured);
          for (const [name, g] of Object.entries(gates)) report(name, "scene/" + name, g.threshold, g.value, g.pass,
            [r.display, r.ids, r.radiance, ref.display, ref.ids, ref.radiance]);
          seen.add(group);
        }
      } catch (error) {
        fail(r, error.message);
      }
    }
    if (!partial && summaries.size) fail(null, "incomplete stochastic seed group");
    for (const [id, seq] of sequences) for (const arm of manifest.arms) {
      if (!seen.has(id + "/" + arm)) fail({ ...seq, arm }, "missing or incomplete arm");
    }
    if (loads || !partial) {
      timing = await pairedLoads(sequences, loads ?? [], candidate, partial ? undefined : plan);
      for (const cell of timing) if (!cell.ok) fail(cell, "paired timing gate missed " + cell.cache);
    }
  } catch (error) {
    fail(null, error.message);
  }
  const ok = !issues.length && results.length > 0;
  return { ok, qualified: ok && !partial, issues, results, stochastic, timing };
}

async function main() {
  const { values: args } = parseArgs({ options: {
    plan: { type: "string" }, loads: { type: "string" }, records: { type: "string" }, candidate: { type: "string" }
  } });
  if (!args.plan || !args.records || !args.candidate) throw new Error("--candidate, --plan, --records required");
  const root = dirname(resolve(args.plan));
  const plan = JSON.parse(readFileSync(args.plan, "utf8"));
  async function* frames(path) {
    const stream = createReadStream(path);
    const input = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of input) {
      yield JSON.parse(line);
    }
  }
  const report = await validateRun({ candidate: args.candidate, plan, records: frames(args.records), loads: frames(args.loads ?? resolve(dirname(args.records), "loads.jsonl")), root });
  console.log(JSON.stringify(report));
  process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
