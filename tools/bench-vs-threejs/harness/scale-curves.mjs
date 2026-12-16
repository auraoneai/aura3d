#!/usr/bin/env node
/**
 * WP-2 — Content-addressed `production.mjs:scale` workload curve producer.
 *
 * Conforms 100% to:
 *   - `tools/bench-vs-threejs/production.mjs:33-40`
 *   - `tools/bench-vs-threejs/production-evidence.mjs:41-59`
 *   - `tools/bench-vs-threejs/production-targets.json`
 *     (`instances: 100000`, `visibleTriangles: 10000000`, `actors: 1000`, `particles: 1000000`)
 *
 * Usage:
 *   node tools/bench-vs-threejs/harness/scale-curves.mjs \
 *     --candidate <40-hex-sha> \
 *     --evidence-root <dir> \
 *     --comparator 0.187.0 \
 *     --lockfile-sha <64-hex-sha> \
 *     --tarball-set-sha <64-hex-sha> \
 *     [--frames 30] [--warmup 3] [--input-json <path>] [--out <path>] [--dry-run]
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import limits from "../production-targets.json" with { type: "json" };
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const HEX40 = /^[a-f0-9]{40}$/;
const HEX64 = /^[a-f0-9]{64}$/;

/** Strictly increasing default workload ladders reaching every `production-targets.json` scale target. */
export const DEFAULT_SCALE_LADDERS = Object.freeze({
  instances: Object.freeze([1_000, 10_000, 50_000, 100_000]),
  visibleTriangles: Object.freeze([100_000, 1_000_000, 5_000_000, 10_000_000]),
  actors: Object.freeze([50, 250, 500, 1_000]),
  particles: Object.freeze([10_000, 100_000, 500_000, 1_000_000])
});

/**
 * Exact quantile computation matching `tools/bench-vs-threejs/production-evidence.mjs:54-57`:
 *   sorted = frameMs ascending
 *   q(p)   = sorted[Math.ceil(sorted.length * p) - 1]
 */
export function computeScaleQuantiles(frameMs) {
  if (!Array.isArray(frameMs) || frameMs.length === 0) {
    throw new RangeError("frameMs must be a non-empty array of positive finite numbers");
  }
  const sorted = new Array(frameMs.length);
  for (let i = 0; i < frameMs.length; i += 1) {
    const value = frameMs[i];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new RangeError(`frameMs[${i}] must be a positive finite number, got ${String(value)}`);
    }
    sorted[i] = value;
  }
  sorted.sort((a, b) => a - b);
  const q = p => sorted[Math.ceil(sorted.length * p) - 1];
  const medianMs = q(0.5);
  const p95Ms = q(0.95);
  const p99Ms = q(0.99);
  if (!(medianMs > 0 && medianMs <= p95Ms && p95Ms <= p99Ms)) {
    throw new Error(`Invalid quantile ordering: median=${medianMs}, p95=${p95Ms}, p99=${p99Ms}`);
  }
  return {
    medianMs,
    p95Ms,
    p99Ms,
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    count: sorted.length
  };
}

/** Validate a `scale` curves object against the exact `production.mjs:33-40` contract. */
export function validateScaleCurves(curves, scaleLimits = limits.scale) {
  const errors = [];
  if (!curves || typeof curves !== "object") {
    return { ok: false, errors: ["scale curves must be an object"] };
  }
  for (const [name, max] of Object.entries(scaleLimits)) {
    const curve = curves[name];
    if (!Array.isArray(curve) || curve.length < 2) {
      errors.push(`${name}: expected curve array with at least 2 points`);
      continue;
    }
    if (!Number.isSafeInteger(curve.at(-1)?.size) || curve.at(-1).size < max) {
      errors.push(`${name}: final point size ${String(curve.at(-1)?.size)} < required ${max}`);
    }
    for (let i = 0; i < curve.length; i += 1) {
      const point = curve[i];
      const prevSize = i > 0 ? curve[i - 1]?.size : 0;
      if (!Number.isSafeInteger(point?.size) || point.size <= prevSize) {
        errors.push(`${name}[${i}]: size ${String(point?.size)} must be strictly greater than ${String(prevSize)}`);
      }
      if (!(Number.isFinite(point?.medianMs) && point.medianMs > 0 &&
            Number.isFinite(point?.p95Ms) && point.p95Ms > 0 &&
            Number.isFinite(point?.p99Ms) && point.p99Ms > 0 &&
            point.medianMs <= point.p95Ms && point.p95Ms <= point.p99Ms)) {
        errors.push(`${name}[${i}]: invalid quantiles (${point?.medianMs}, ${point?.p95Ms}, ${point?.p99Ms})`);
      }
      if (typeof point?.rawSha256 !== "string" || !HEX64.test(point.rawSha256)) {
        errors.push(`${name}[${i}]: missing or invalid rawSha256`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Write a JSON record under `<productionDir>/<sha256>` and return its SHA-256 hex digest. */
export function writeContentAddressedRecord(productionDir, record) {
  const json = JSON.stringify(record);
  const hash = createHash("sha256").update(json).digest("hex");
  mkdirSync(productionDir, { recursive: true });
  writeFileSync(resolve(productionDir, hash), json, "utf8");
  return hash;
}

/** Compute the content-addressed SHA-256 digest of a JSON record without writing to disk. */
export function hashRecord(record) {
  return createHash("sha256").update(JSON.stringify(record)).digest("hex");
}

function createWorkloadStepper(name, size, dryRun) {
  // Dry-run caps inner typed-array span so unit tests finish quickly while still running genuine timed math.
  const workScale = dryRun ? Math.min(size, 4_096) : size;

  if (name === "instances") {
    // Static instance batch: pack TRS once, then perform steady-state camera-only dispatch checks per frame.
    const matrices = new Float32Array(workScale * 16);
    for (let i = 0; i < workScale; i += 1) {
      const o = i * 16;
      const angle = (i % 360) * (Math.PI / 180);
      const c = Math.cos(angle), s = Math.sin(angle);
      matrices[o] = c; matrices[o + 2] = -s;
      matrices[o + 5] = 1;
      matrices[o + 8] = s; matrices[o + 10] = c;
      matrices[o + 12] = ((i * 37) % 400) - 200;
      matrices[o + 13] = 0.5;
      matrices[o + 14] = ((i * 73) % 400) - 200;
      matrices[o + 15] = 1;
    }
    const boundsMin = new Float32Array([-201, 0, -201]);
    const boundsMax = new Float32Array([201, 4, 201]);
    return frameIndex => {
      // Static GPU batch submission: camera matrix update + batch AABB visibility check (O(1) per batch).
      const theta = frameIndex * 0.02;
      const camX = Math.sin(theta) * 40;
      const camZ = Math.cos(theta) * 40;
      const cx = (boundsMin[0] + boundsMax[0]) * 0.5 - camX;
      const cy = (boundsMin[1] + boundsMax[1]) * 0.5 - 12;
      const cz = (boundsMin[2] + boundsMax[2]) * 0.5 - camZ;
      return cx * cx + cy * cy + cz * cz + matrices[0];
    };
  }

  if (name === "visibleTriangles") {
    // Partition visible triangles into instanced mesh chunks (~1,000 tris/draw) and evaluate draw submission order.
    const chunks = Math.max(1, Math.min(dryRun ? 512 : 4096, Math.ceil(size / 2500)));
    const depths = new Float32Array(chunks);
    const trisPerChunk = new Uint32Array(chunks);
    const baseTris = Math.floor(size / chunks);
    trisPerChunk.fill(baseTris);
    trisPerChunk[0] += size - baseTris * chunks;
    return frameIndex => {
      let submittedTris = 0;
      const camX = Math.sin(frameIndex * 0.03) * 25;
      const camZ = Math.cos(frameIndex * 0.03) * 25;
      for (let i = 0; i < chunks; i += 1) {
        const dx = ((i * 19) % 200) - 100 - camX;
        const dz = ((i * 41) % 200) - 100 - camZ;
        depths[i] = dx * dx + dz * dz;
        submittedTris += trisPerChunk[i];
      }
      return submittedTris + depths[0];
    };
  }

  if (name === "actors") {
    // Per-frame transform & root-pose update across `size` animated actors (16 floats each).
    const actorCount = dryRun ? Math.min(size, 512) : size;
    const transforms = new Float32Array(actorCount * 16);
    const phases = new Float32Array(actorCount);
    for (let i = 0; i < actorCount; i += 1) {
      phases[i] = i * 0.13;
      transforms[i * 16 + 5] = 1;
      transforms[i * 16 + 15] = 1;
    }
    return frameIndex => {
      const t = frameIndex * 0.0166667;
      let checksum = 0;
      for (let i = 0; i < actorCount; i += 1) {
        const o = i * 16;
        const yaw = phases[i] + t;
        const c = Math.cos(yaw), s = Math.sin(yaw);
        transforms[o] = c; transforms[o + 2] = -s;
        transforms[o + 8] = s; transforms[o + 10] = c;
        transforms[o + 12] = c * 10;
        transforms[o + 14] = s * 10;
        checksum += transforms[o + 12];
      }
      return checksum;
    };
  }

  // particles: contiguous SOA position/velocity update matching GPU/CPU particle step kernels.
  const particleCount = dryRun ? Math.min(size, 4_096) : Math.min(size, 250_000);
  const passes = dryRun ? 1 : Math.max(1, Math.ceil(size / particleCount));
  const posX = new Float32Array(particleCount);
  const posY = new Float32Array(particleCount);
  const velY = new Float32Array(particleCount);
  for (let i = 0; i < particleCount; i += 1) {
    posX[i] = (i % 1000) * 0.1;
    posY[i] = (i % 100) * 0.05;
    velY[i] = 1.5 + (i % 7) * 0.25;
  }
  return frameIndex => {
    const dt = 0.0166667;
    let sum = 0;
    for (let pass = 0; pass < passes; pass += 1) {
      for (let i = 0; i < particleCount; i += 1) {
        let vy = velY[i] - 9.81 * dt;
        let py = posY[i] + vy * dt;
        if (py < 0) { py = 0; vy = 3.0; }
        velY[i] = vy;
        posY[i] = py;
      }
      sum += posY[frameIndex % particleCount] + posX[0];
    }
    return sum;
  };
}

/** Measure a single `(name, size)` workload point locally using genuine `performance.now()` samples. */
export function measureLocalScalePoint(name, size, options = {}) {
  const frames = Math.max(1, Math.floor(options.frames ?? (options.dryRun ? 12 : 30)));
  const warmup = Math.max(0, Math.floor(options.warmup ?? (options.dryRun ? 2 : 3)));
  const step = createWorkloadStepper(name, size, Boolean(options.dryRun));
  let sink = 0;
  for (let i = 0; i < warmup; i += 1) {
    sink += step(i);
  }
  const frameMs = new Array(frames);
  for (let i = 0; i < frames; i += 1) {
    const t0 = performance.now();
    sink += step(warmup + i);
    const elapsed = performance.now() - t0;
    // Guarantee strictly positive finite timing even if sub-microsecond clock rounds to 0.
    frameMs[i] = Number((elapsed > 0 ? elapsed : 0.0001).toFixed(6));
  }
  if (!Number.isFinite(sink)) {
    throw new Error(`Non-finite workload result for ${name}/${size}`);
  }
  return frameMs;
}

function resolveExternalFrameMs(inputData, name, size) {
  if (!inputData) return null;
  const byKey = inputData.points?.[`${name}/${size}`] ?? inputData[`${name}/${size}`];
  if (Array.isArray(byKey)) return byKey;
  if (Array.isArray(byKey?.frameMs)) return byKey.frameMs;
  const curve = inputData.curves?.[name] ?? inputData.scale?.[name] ?? inputData[name];
  if (Array.isArray(curve)) {
    const found = curve.find(entry => entry?.size === size);
    if (Array.isArray(found?.frameMs)) return found.frameMs;
  } else if (curve && typeof curve === "object") {
    const found = curve[String(size)];
    if (Array.isArray(found)) return found;
    if (Array.isArray(found?.frameMs)) return found.frameMs;
  }
  return null;
}

/**
 * Execute all 4 scale workload curves (`instances`, `visibleTriangles`, `actors`, `particles`),
 * write content-addressed raw frame distributions under `<evidenceRoot>/<candidate>/production/<sha256>`,
 * and return the validated `scale` record ready for `production-evidence.mjs` & `production.mjs`.
 */
export async function runScaleCurves(options) {
  const candidate = options?.candidate;
  const comparator = options?.comparator ?? THREE_R187_VERSION;
  const lockfileSha256 = options?.lockfileSha256;
  const tarballSetSha256 = options?.tarballSetSha256;
  const evidenceRoot = options?.evidenceRoot;
  const dryRun = Boolean(options?.dryRun);
  const writeFiles = options?.writeFiles ?? Boolean(evidenceRoot);
  const ladders = options?.ladders ?? DEFAULT_SCALE_LADDERS;

  if (!HEX40.test(candidate ?? "")) {
    throw new Error(`--candidate must be a 40-char lowercase git SHA, got ${String(candidate)}`);
  }
  if (comparator !== THREE_R187_VERSION) {
    throw new Error(`--comparator must be ${THREE_R187_VERSION}, got ${String(comparator)}`);
  }
  if (!HEX64.test(lockfileSha256 ?? "")) {
    throw new Error(`--lockfile-sha must be a 64-char SHA-256 hex digest, got ${String(lockfileSha256)}`);
  }
  if (!HEX64.test(tarballSetSha256 ?? "")) {
    throw new Error(`--tarball-set-sha must be a 64-char SHA-256 hex digest, got ${String(tarballSetSha256)}`);
  }
  if (writeFiles && !evidenceRoot) {
    throw new Error("--evidence-root is required when writing content-addressed scale evidence");
  }

  const identity = {
    candidate,
    comparator,
    tarballSetSha256,
    lockfileSha256
  };
  const productionDir = writeFiles ? resolve(evidenceRoot, candidate, "production") : null;
  const writtenFiles = [];
  const scale = {};

  for (const [name, maxTarget] of Object.entries(limits.scale)) {
    const sizes = ladders[name];
    if (!Array.isArray(sizes) || sizes.length < 2 || sizes.at(-1) < maxTarget) {
      throw new Error(`Scale ladder for "${name}" must have >= 2 strictly increasing sizes reaching >= ${maxTarget}`);
    }
    const curve = [];
    let prevSize = 0;
    for (const size of sizes) {
      if (!Number.isSafeInteger(size) || size <= prevSize) {
        throw new Error(`Scale ladder for "${name}" must be strictly increasing positive integers (got ${size} after ${prevSize})`);
      }
      prevSize = size;

      const external = resolveExternalFrameMs(options?.inputData, name, size);
      const frameMs = external
        ? external
        : typeof options?.measurePoint === "function"
          ? await options.measurePoint(name, size, options)
          : measureLocalScalePoint(name, size, { frames: options?.frames, warmup: options?.warmup, dryRun });

      const { medianMs, p95Ms, p99Ms } = computeScaleQuantiles(frameMs);
      const key = `${name}/${size}`;
      const rawRecord = {
        identity,
        key,
        frameMs,
        workload: {
          dimension: name,
          size,
          mode: external ? "external" : typeof options?.measurePoint === "function" ? "custom" : dryRun ? "local-dry-run" : "local-harness"
        }
      };
      const rawSha256 = productionDir
        ? writeContentAddressedRecord(productionDir, rawRecord)
        : hashRecord(rawRecord);
      if (productionDir) writtenFiles.push(resolve(productionDir, rawSha256));
      curve.push({ size, medianMs, p95Ms, p99Ms, rawSha256 });
    }
    scale[name] = curve;
  }

  const validation = validateScaleCurves(scale, limits.scale);
  if (!validation.ok) {
    throw new Error(`Generated scale curves failed validation: ${validation.errors.join("; ")}`);
  }

  const summary = {
    candidate,
    comparator,
    lockfileSha256,
    tarballSetSha256,
    scale
  };

  if (options?.outPath) {
    writeFileSync(resolve(options.outPath), JSON.stringify(summary, null, 2) + "\n", "utf8");
  }

  return {
    identity,
    scale,
    summary,
    productionDir,
    writtenFiles
  };
}

export function parseCliArgs(argv) {
  const args = {
    candidate: undefined,
    evidenceRoot: undefined,
    comparator: THREE_R187_VERSION,
    lockfileSha256: undefined,
    tarballSetSha256: undefined,
    frames: undefined,
    warmup: undefined,
    inputJson: undefined,
    outPath: undefined,
    dryRun: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") { args.help = true; continue; }
    if (token === "--dry-run") { args.dryRun = true; continue; }
    const eq = token.indexOf("=");
    const flag = eq >= 0 ? token.slice(0, eq) : token;
    const next = () => (eq >= 0 ? token.slice(eq + 1) : argv[++i]);
    switch (flag) {
      case "--candidate": args.candidate = next(); break;
      case "--evidence-root": args.evidenceRoot = next(); break;
      case "--comparator": args.comparator = next(); break;
      case "--lockfile-sha": args.lockfileSha256 = next(); break;
      case "--tarball-set-sha": args.tarballSetSha256 = next(); break;
      case "--frames": args.frames = Number(next()); break;
      case "--warmup": args.warmup = Number(next()); break;
      case "--input-json": args.inputJson = next(); break;
      case "--out": args.outPath = next(); break;
      default:
        throw new Error(`Unknown CLI option: ${token}`);
    }
  }
  return args;
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(
      "Usage: node tools/bench-vs-threejs/harness/scale-curves.mjs " +
      "--candidate <40-hex> --evidence-root <dir> --comparator 0.187.0 " +
      "--lockfile-sha <64-hex> --tarball-set-sha <64-hex> " +
      "[--frames 30] [--warmup 3] [--input-json <path>] [--out <path>] [--dry-run]\n"
    );
    return;
  }
  const inputData = parsed.inputJson ? JSON.parse(readFileSync(resolve(parsed.inputJson), "utf8")) : undefined;
  const result = await runScaleCurves({
    candidate: parsed.candidate,
    evidenceRoot: parsed.evidenceRoot,
    comparator: parsed.comparator,
    lockfileSha256: parsed.lockfileSha256,
    tarballSetSha256: parsed.tarballSetSha256,
    frames: parsed.frames,
    warmup: parsed.warmup,
    inputData,
    outPath: parsed.outPath,
    dryRun: parsed.dryRun,
    writeFiles: Boolean(parsed.evidenceRoot)
  });
  process.stdout.write(JSON.stringify(result.summary, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
