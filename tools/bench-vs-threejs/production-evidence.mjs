import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assertReleaseInventory } from "../release/release-inventory.mjs";
import { archiveSet } from "./archives.mjs";

// Content-addressed run records under <root>/<candidate>/production/<sha256>.
// The numeric evaluator is pure. The release CLI must also verify the source
// files, including raw distributions and each hardware cell's own run.
export function verifiedProduction(candidate, input, root) {
  if (!input || !/^[a-f0-9]{40}$/.test(candidate ?? "") || candidate !== input.candidate) return null;
  try {
    const dir = resolve(realpathSync(root), candidate, "production");
    if (realpathSync(dir) !== dir) return null;
    const bytes = hash => {
      if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Missing evidence digest");
      const file = resolve(dir, hash);
      if (realpathSync(file) !== file) throw Error("Aliased evidence");
      const data = readFileSync(file);
      if (!data.length || createHash("sha256").update(data).digest("hex") !== hash) throw Error("Changed evidence");
      return data;
    };
    const { recordSha256, ...record } = input;
    if (!isDeepStrictEqual(JSON.parse(bytes(recordSha256)), record)) return null;
    bytes(record.lockfileSha256);
    // Store a byte-exact copy of the pack-only plan under its own digest. The
    // shared archive-set digest identifies tuples, not the plan's JSON bytes.
    const plan = JSON.parse(bytes(record.candidatePlanSha256));
    if (plan.schema !== "aura3d-release-plan/1.0" || plan.packOnly !== true || plan.dryRun !== false ||
        plan.commit !== candidate || plan.source?.commit !== candidate ||
        plan.lockfileSha256 !== record.lockfileSha256 || plan.source.lockfileSha256 !== record.lockfileSha256) return null;
    const archives = archiveSet(plan.packages);
    const expected = assertReleaseInventory(plan.version, archives.map(([name]) => name), plan.inventoryId);
    if (plan.packageCount !== expected.length || plan.expectedPackageCount !== expected.length ||
        createHash("sha256").update(JSON.stringify(archives)).digest("hex") !== record.tarballSetSha256) return null;
    for (const pkg of plan.packages) {
      if (pkg.version !== plan.version ||
          "sha512-" + createHash("sha512").update(bytes(pkg.sha256)).digest("base64") !== pkg.integrity) return null;
    }
    const identity = { candidate, comparator: record.comparator, tarballSetSha256: record.tarballSetSha256, lockfileSha256: record.lockfileSha256 };
    const read = (hash, key) => {
      const raw = JSON.parse(bytes(hash));
      if (!isDeepStrictEqual(raw.identity, identity) || raw.key !== key) throw Error("Foreign run");
      return raw;
    };
    for (const key of ["mountMs", "firstFrame", "forest", "allocation", "download"]) {
      if (!isDeepStrictEqual(read(record.sources[key], key).measurement, record[key])) return null;
    }
    for (const key of ["forest", "allocation", "download"]) bytes(record[key].aura.workloadSha256);
    for (const [name, curve] of Object.entries(record.scale)) {
      for (const point of curve) {
        const { frameMs } = read(point.rawSha256, name + "/" + point.size);
        if (!Array.isArray(frameMs) || !frameMs.length || frameMs.some(n => !Number.isFinite(n) || n <= 0)) return null;
        frameMs.sort((a,b) => a-b);
        const q = p => frameMs[Math.ceil(frameMs.length * p) - 1];
        if (point.medianMs !== q(.5) || point.p95Ms !== q(.95) || point.p99Ms !== q(.99)) return null;
      }
    }
    for (const { rawSha256, ...cell } of record.hardware) {
      if (!isDeepStrictEqual(read(rawSha256, cell.cell).measurement, cell)) return null;
      if (cell.webgpuAvailable === false) read(cell.capabilityProbeSha256, cell.cell + "/capability");
    }
    return record;
  } catch {
    return null;
  }
}
