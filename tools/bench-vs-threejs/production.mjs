import limits from "./production-targets.json" with { type: "json" };
import { classifyRenderer, THREE_R187_VERSION } from "./shared/arms.mjs";
import { ALL_SCENES } from "./harness/tally.mjs";

const count = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => Number.isFinite(n) && n > 0;
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const known = value => typeof value === "string" && value.trim() && !/^(unknown|unavailable|none)$/i.test(value.trim());
const equivalent = pair => digest(pair?.aura?.workloadSha256) && pair.aura.workloadSha256 === pair.three?.workloadSha256;

export function productionTargets(candidate, data) {
  const targets = [];
  const bound = /^[a-f0-9]{40}$/.test(candidate ?? "") && data?.candidate === candidate &&
    data?.comparator === THREE_R187_VERSION && digest(data?.lockfileSha256) && digest(data?.tarballSetSha256);
  function check(id, title, target, measured, passes) {
    const missing = !bound || measured == null;
    targets.push({ id, title, target, measured: missing ? null : JSON.stringify(measured),
      status: missing ? "NO-DATA" : passes(measured) ? "PASS" : "FAIL",
      detail: !bound ? "missing or stale production identity" : "", basis: "6.1 production" });
  }
  check("mount", "Mount to first frame", "<= 500 ms", data?.mountMs, n => positive(n) && n <= limits.mountMs);
  check("resources", "Plain first frame allocations", JSON.stringify(limits.firstFrame), data?.firstFrame,
    row => Object.entries(limits.firstFrame).every(([key, max]) => count(row[key]) && row[key] <= max));
  check("forest", "Matched forest submission", "<= 8 draws", data?.forest,
    pair => equivalent(pair) && count(pair.aura.draws) && pair.aura.draws > 0 && pair.aura.draws <= limits.forestDraws &&
      pair.pixelsMatched === true && pair.aura.triangles === pair.three.triangles && positive(pair.aura.triangles));
  check("allocation", "Static allocation churn", "<= 2x comparator", data?.allocation,
    pair => equivalent(pair) && pair.metric === limits.allocation.metric && count(pair.aura.bytes) && count(pair.three.bytes) &&
      pair.aura.bytes <= limits.allocation.ratio * Math.max(limits.allocation.floorBytes, pair.three.bytes));
  check("download", "Compressed cube JS and WASM", "<= 2x comparator", data?.download,
    pair => equivalent(pair) && ["aura", "three"].every(key => count(pair[key].wasm) && count(pair[key].js) && pair[key].js > 0) &&
      pair.aura.wasm === 0 && pair.aura.js <= limits.minimalCodeRatio * (pair.three.js + pair.three.wasm));
  check("scale", "Measured workload curves", JSON.stringify(limits.scale), data?.scale,
    curves => Object.entries(limits.scale).every(([name, max]) => {
      const curve = curves[name];
      return Array.isArray(curve) && curve.length >= 2 && curve.at(-1).size >= max &&
        curve.every((point, i) => count(point?.size) && point.size > (curve[i-1]?.size ?? 0) &&
          positive(point.medianMs) && positive(point.p95Ms) && positive(point.p99Ms) &&
          point.medianMs <= point.p95Ms && point.p95Ms <= point.p99Ms && digest(point.rawSha256));
    }));
  check("devices", "Supported physical devices", limits.hardware.join(", "), data?.hardware,
    rows => Array.isArray(rows) && rows.length === limits.hardware.length && limits.hardware.every(cell => {
      const row = rows.find(r => r?.cell === cell);
      if (!row || row.candidate !== candidate || row.physical !== true ||
          ![row.renderer, row.os, row.driver, row.browser, row.thermalState].every(known) ||
          classifyRenderer(row.renderer) !== "gpu" || !digest(row.rawSha256)) return false;
      if (cell === "xr-headset") return row.session === "immersive-vr" && row.trackedEyes === 2 && row.passed === true;
      const passed = backend => ALL_SCENES.every(scene => row[backend]?.[scene] === "pass");
      return passed("webgl2") && (row.webgpuAvailable === true ? passed("webgpu") :
        row.webgpuAvailable === false && known(row.reason) && digest(row.capabilityProbeSha256));
    }));
  return targets;
}
