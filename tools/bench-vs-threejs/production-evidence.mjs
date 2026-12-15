import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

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
    const packages = JSON.parse(bytes(record.tarballSetSha256));
    if (packages.candidate !== candidate || !Array.isArray(packages.tarballs) || !packages.tarballs.length) return null;
    for (const hash of packages.tarballs) bytes(hash);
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
