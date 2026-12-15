import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { publicPackageNames } from "../../../tools/release/release-inventory.mjs";
import { verifiedProduction } from "../../../tools/bench-vs-threejs/production-evidence.mjs";
import { productionTargets } from "../../../tools/bench-vs-threejs/production.mjs";
import { THREE_TO_A3D_MAPPINGS } from "../../../packages/aura3d-cli/src/migrate-three/mappings";
import { countCodemodRows, countUnresolvedAuditRows, evaluateGate, formatReport, gateExitCode, parseClaims } from "../../../tools/bench-vs-threejs/gate.mjs";
import { computeTally, networkOf, verdict } from "../../../tools/bench-vs-threejs/harness/tally.mjs";
import { classifyRenderer, equalAaPair, pickAuraArm, assertRealGpu } from "../../../tools/bench-vs-threejs/shared/arms.mjs";

const REPO = resolve(__dirname, "../../..");
const SCENES = ["baseline", "pbr-viewer", "forest", "skinned-character", "game-loop", "shader-water"];
const GPU = "ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)";
const SWIFTSHADER = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)";
const CANDIDATE = "a".repeat(40);
const installed = { gitSha: CANDIDATE, three: "0.187.0" };
const extra = { silentNoOps: 0, gitSha: CANDIDATE };

const stat = (n: number, mean = n) => ({ n: 60, mean, median: n, p95: n, min: n, max: n });

/** One arm's run: every numeric metric equals `v`, a few requests of `bytes` each. */
function run(v: number, extra: Record<string, unknown> = {}): any {
  return {
    build: { bundle: { raw: v, gzip: v, brotli: v, largestChunk: { raw: v, gzip: v }, jsFiles: 1 } },
    requests: Array.from({ length: Math.max(1, Math.round(v / 25)) }, (_, i) => ({ path: `/assets/f${i}.js`, status: 200, bytes: v })),
    ttffMs: { median: v },
    totalMs: stat(v),
    cpuMs: stat(v),
    perFrame: { draws: v, tris: v, programs: v },
    console: [],
    ...extra
  };
}

/** Fixture where every target passes and Aura3D is better in every numeric row. */
function passingFixture(auraKey = "aura-auto", renderer = SWIFTSHADER): { results: any; statics: any } {
  const scenes: any = {};
  for (const s of SCENES) {
    const aura = run(50);
    scenes[s] = { env: { renderer }, installed: { ...installed }, results: { three: run(100), "three-msaa": run(100), [auraKey]: aura } };
  }
  const base = scenes.baseline.results[auraKey];
  scenes.baseline.results.three = run(200);
  base.totalMs = stat(3);
  base.cpuMs = stat(0.4);
  base.ttffMs = { median: 400 };
  base.perFrame = { draws: 1, tris: 12, programs: 2 };
  base.requests = Array.from({ length: 6 }, (_, i) => ({ path: `/assets/f${i}.js`, status: 200, bytes: 10 }));
  scenes["pbr-viewer"].results[auraKey].perFrame = { draws: 20, tris: 50, programs: 50 };
  scenes.forest.results[auraKey].wallMs = 120000;
  scenes.forest.results[auraKey].totalMs = stat(90);
  scenes.baseline.results.three.ttffMs = { median: 900 };
  scenes.baseline.results["three-msaa"].ttffMs = { median: 900 };
  scenes["skinned-character"].correctness = { meanLuma: { three: [150, 150], aura: [155, 155] } };
  for (const s of ["pbr-viewer", "forest", "game-loop", "shader-water"]) scenes[s].correctness = { meanLuma: { three: [100], aura: [100] } };
  const apps: any = {};
  for (const s of SCENES) {
    apps[`${s}/three`] = { scene: { loc: 100, tokens: 1000, distinctModules: 2, distinctSymbols: 10 } };
    apps[`${s}/aura`] = { scene: { loc: 50, tokens: 500, distinctModules: 1, distinctSymbols: 5 } };
  }
  apps["baseline/aura"].scene = { loc: 12, tokens: 200, distinctModules: 1, distinctSymbols: 5 };
  apps["shader-water/aura"].scene = { loc: 70, tokens: 1300, distinctModules: 1, distinctSymbols: 5 };
  apps["shader-water/three"].scene = { loc: 100, tokens: 2000, distinctModules: 2, distinctSymbols: 10 };
  return { results: { env: { renderer }, installed: { ...installed }, scenes }, statics: { apps, gitSha: CANDIDATE } };
}

function productionFixture() {
  const hash = "f".repeat(64);
  const arm = { workloadSha256: hash, triangles: 100, draws: 8, bytes: 256, js: 100, wasm: 0 };
  const pair = { aura: { ...arm }, three: { ...arm } };
  const curve = [100, 10_000_000].map(size => ({size, medianMs: 1, p95Ms: 2, p99Ms: 3, rawSha256: hash}));
  const webgl2 = Object.fromEntries(SCENES.map(scene => [scene, "pass"]));
  return {
    candidate: CANDIDATE, comparator: "0.187.0", lockfileSha256: hash, tarballSetSha256: hash,
    mountMs: 500, firstFrame: { framebuffers: 0, renderbuffers: 0, programs: 1, shaders: 2 },
    forest: { ...pair, pixelsMatched: true }, allocation: { ...pair, metric: "allocated-bytes-including-collected" },
    download: pair, scale: { instances: curve, visibleTriangles: curve, actors: curve, particles: curve },
    hardware: ["apple-silicon", "windows-integrated", "windows-discrete", "android-adreno", "android-mali",
      "iphone-safari", "ipad-safari", "xr-headset"].map(cell => ({
      cell, candidate: CANDIDATE, renderer: GPU, physical: true, rawSha256: hash,
      os: "fixture", driver: "fixture", browser: "fixture", thermalState: "nominal",
      webgpuAvailable: true, webgpu: webgl2, webgl2, trackedEyes: 2, session: "immersive-vr", passed: true
    }))
  };
}

function writeProductionFixture(root: string, mutatePlan?: (plan: any) => void) {
  const dir = join(root, CANDIDATE, "production");
  mkdirSync(dir, { recursive: true });
  const write = (record: unknown) => {
    const json = JSON.stringify(record);
    const hash = createHash("sha256").update(json).digest("hex");
    writeFileSync(join(dir, hash), json);
    return hash;
  };
  const data = JSON.parse(JSON.stringify(productionFixture()));
  data.lockfileSha256 = write({ fixture: "lock" });
  const version = "6.1.0";
  const packages = publicPackageNames(version).map((name: string) => ({
    name, version, sha256: write(name),
    integrity: "sha512-" + createHash("sha512").update(JSON.stringify(name)).digest("base64")
  }));
  const plan = {
    schema: "aura3d-release-plan/1.0", version, packOnly: true, dryRun: false,
    commit: CANDIDATE, lockfileSha256: data.lockfileSha256,
    source: { commit: CANDIDATE, lockfileSha256: data.lockfileSha256 },
    packageCount: packages.length, expectedPackageCount: packages.length, packages
  };
  // Compute the independently sorted digest, then store the plan in reverse order.
  const tuples = packages.map((p: { name: string; version: string; sha256: string }) => [p.name, p.version, p.sha256]);
  data.tarballSetSha256 = createHash("sha256").update(JSON.stringify(tuples)).digest("hex");
  packages.reverse();
  mutatePlan?.(plan);
  data.candidatePlanSha256 = write(plan);
  const identity = { candidate: CANDIDATE, comparator: data.comparator, tarballSetSha256: data.tarballSetSha256, lockfileSha256: data.lockfileSha256 };
  data.sources = {};
  for (const key of ["forest", "allocation", "download"]) {
    data[key].aura.workloadSha256 = data[key].three.workloadSha256 = write({ workload: key });
  }
  for (const key of ["mountMs", "firstFrame", "forest", "allocation", "download"]) {
    data.sources[key] = write({ identity, key, measurement: data[key] });
  }
  for (const name of Object.keys(data.scale)) for (const point of data.scale[name]) {
    const frameMs = [...Array(10).fill(1), ...Array(9).fill(2), 3];
    point.rawSha256 = write({ identity, key: name + "/" + point.size, frameMs });
  }
  for (const cell of data.hardware) {
    delete cell.rawSha256;
    cell.rawSha256 = write({ identity, key: cell.cell, measurement: cell });
  }
  return { ...data, recordSha256: write(data) };
}

it("binds production evidence to the sorted archive set and the exact candidate plan", () => {
  const root = mkdtempSync(join(tmpdir(), "production-archives-"));
  try {
    const valid = writeProductionFixture(root);
    expect(verifiedProduction(CANDIDATE, valid, root)).not.toBeNull();
    const dir = join(root, CANDIDATE, "production");
    const mutations: Array<(plan: any) => void> = [
      plan => { plan.commit = "b".repeat(40); },
      plan => { plan.source.commit = "b".repeat(40); },
      plan => { plan.source.lockfileSha256 = "c".repeat(64); },
      plan => { plan.packOnly = false; },
      plan => { plan.dryRun = true; },
      plan => { plan.packages[0].version = "6.0.0"; },
      plan => { plan.packages[0].integrity = plan.packages[1].integrity; },
      plan => { plan.packages.push(plan.packages[0]); },
      plan => { plan.packages.pop(); },
      plan => {
        // All bytes still exist and match their own hashes, but two package names moved.
        const [a, b] = plan.packages;
        [a.name, b.name] = [b.name, a.name];
      }
    ];
    for (const mutate of mutations) {
      expect(verifiedProduction(CANDIDATE, writeProductionFixture(root, mutate), root)).toBeNull();
    }
    const plan = JSON.parse(readFileSync(join(dir, valid.candidatePlanSha256), "utf8"));
    writeFileSync(join(dir, plan.packages[0].sha256), "corrupted");
    expect(verifiedProduction(CANDIDATE, valid, root)).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("keeps production constraints independent of benchmark claims", () => {
  const data = productionFixture();
  const failed = () => productionTargets(CANDIDATE, data).filter((row: any) => row.status !== "PASS").map((row: any) => row.id);
  expect(failed()).toEqual([]);
  data.hardware[0]!.renderer = SWIFTSHADER;
  data.forest.aura.draws = 9;
  data.firstFrame.framebuffers = 1;
  data.allocation.metric = "live-heap";
  data.mountMs = 501;
  expect(failed()).toEqual(["mount", "resources", "forest", "allocation", "devices"]);
  data.candidate = "0".repeat(40);
  expect(failed()).toHaveLength(7);
});

const auditOk = "| Capability | Label | Code | Evidence |\n|---|---|---|---|\n| `createAuraApp` | shipped | x | y |\n" +
  ["tsl (62 names), compute, WebGPU backend", "xr", "React adapter @aura3d/react", "migrate three codemod"]
    .map(name => `| ${name} | shipped | source | evidence |\n`).join("");
const mappingsOk = 'export const T = [\n { construct: "A", mapping: "exact", note: "" },\n { construct: "B", mapping: "approximate", note: "" },\n];\n';

const evaluate = (fx = passingFixture(), over: Record<string, unknown> = {}) =>
  evaluateGate({ results: fx.results, statics: fx.statics, candidate: CANDIDATE, auditMarkdown: auditOk, mappingsSource: mappingsOk, extra, ...over });
const byId = (report: any, id: string) => report.targets.find((t: any) => t.id === id);

describe("bench gate: 4.1.2 baseline", () => {
  const results = JSON.parse(readFileSync(join(REPO, "evidence/vs-threejs/results.json"), "utf8"));
  const statics = JSON.parse(readFileSync(join(REPO, "evidence/vs-threejs/static-metrics.json"), "utf8"));

  it("reproduces the published tally of RESULTS.md (18 / 76 / 10 / 20 over 124 rows)", () => {
    const { tally, totalRows } = computeTally(results, statics);
    expect(tally).toEqual({ "Aura3D better": 18, "three.js better": 76, tie: 10, unmeasurable: 20 });
    expect(totalRows).toBe(124);
  });

  it("fails T1 and every speed target, and reports the measured 4.1.2 values", () => {
    const report = evaluateGate({
      results,
      statics,
      auditMarkdown: readFileSync(join(REPO, "docs/comparisons/aura3d-capability-audit.md"), "utf8"),
      mappingsSource: readFileSync(join(REPO, "packages/aura3d-cli/src/migrate-three/mappings.ts"), "utf8")
    });
    expect(byId(report, "T1")).toMatchObject({ status: "FAIL", measured: "76 of 124" });
    expect(byId(report, "P1")).toMatchObject({ status: "FAIL", measured: "623.2 ms", basis: "software WebGL2" });
    expect(byId(report, "P2").measured).toBe("3.5 ms");
    expect(byId(report, "P4").measured).toBe("2 / 33");
    expect(byId(report, "P5").measured).toBe("26");
    expect(byId(report, "P6").status).toBe("FAIL");
    expect(byId(report, "P7").status).toBe("NO-DATA");
    expect(byId(report, "Q1").status).toBe("FAIL");
    expect(byId(report, "Q2").status).toBe("FAIL");
    expect(byId(report, "D1").measured).toBe("18 / 278");
    expect(byId(report, "D2").measured).toBe("87 / 1554");
    expect(byId(report, "D3").status).toBe("NO-DATA");
    // The live mapping table moves as the codemod improves; the gate must report its current counts.
    const live = countCodemodRows(readFileSync(join(REPO, "packages/aura3d-cli/src/migrate-three/mappings.ts"), "utf8"));
    // invariant: source must keep `mapping: "…"` rows in migrate-three/mappings.ts — gate M1 reports the live codemod approximate/none/pending split, not the frozen 4.1.2 counts
    expect(byId(report, "M1").measured).toBe(`${live.approximate} / ${live.none} / ${live.pending}`);
    expect(gateExitCode(report.targets).code).toBe(1);
  });

  it("the CLI prints PASS/FAIL per target and exits 1 on the 4.1.2 results", () => {
    const res = spawnSync("node", [join(REPO, "tools/bench-vs-threejs/gate.mjs"), "--results", join(REPO, "evidence/vs-threejs/results.json"), "--static", join(REPO, "evidence/vs-threejs/static-metrics.json")], { encoding: "utf8" });
    expect(res.status).toBe(1);
    expect(res.stdout).toMatch(/FAIL\s+T1 /);
    expect(res.stdout).toContain("GATE FAILED: T1");
  });
});

describe("bench gate: targets", () => {
  it("measures all 18 cold-session network rows without conflating JS, assets or HTTP errors", () => {
    const fx = passingFixture();
    for (const s of SCENES) {
      fx.results.scenes[s].results["aura-auto"].requests = [
        { path: "/index.html", status: 200, bytes: 11 },
        { path: "/app.mjs", status: 200, bytes: 23 },
        { path: "/scene.glb", status: 200, bytes: 47 },
        { path: "/missing.js", status: 404, bytes: 13 }
      ];
    }
    const rows: Array<{ section: string; aura: number | null; verdict: string }> = computeTally(fx.results, fx.statics).rows;
    const network = rows.filter((row) => row.section.startsWith("5"));
    expect(network).toHaveLength(18);
    expect(network.map((row) => row.aura)).toEqual([
      ...SCENES.map(() => 3), ...SCENES.map(() => 23), ...SCENES.map(() => 81)
    ]);
    expect(network.every((row) => row.verdict !== "unmeasurable")).toBe(true);
  });

  it("keeps missing capture or response body measurements unavailable, not zero", () => {
    expect(networkOf({})).toBeNull();
    expect(networkOf({ requests: [] })).toBeNull();
    expect(networkOf({ requests: [{ path: "/app.js", status: 200, bytes: 23 }, { path: "/asset", status: 200, bytes: null }] }))
      .toMatchObject({ count: 2, jsBytes: 23, bytes: null });
  });

  it("passes every target on a fixture that meets them, with the claim list satisfied", () => {
    const fx = passingFixture();
    const gpu = passingFixture("aura-auto", GPU);
    const report = evaluate(fx, { gpuResults: gpu.results });
    for (const t of report.targets) expect(t, `${t.id}: ${t.detail}`).toMatchObject({ status: "PASS" });
    expect(report.auraArm).toBe("aura-auto");
    expect(gateExitCode(report.targets, parseClaims("all", report.targets)).code).toBe(0);
    expect(formatReport(report)).toContain("PASS 16  FAIL 0  NO-DATA 0");
  });

  it("uses the legacy `aura` arm when `aura-auto` is absent, and prefers `aura-auto` when both exist", () => {
    expect(pickAuraArm({ aura: {}, three: {} })).toBe("aura");
    expect(pickAuraArm({ aura: {}, "aura-auto": {}, "aura-production": {} })).toBe("aura-auto");
    expect(pickAuraArm({ three: {} })).toBeNull();
    expect(byId(evaluate(passingFixture("aura")), "P1").status).toBe("PASS");
  });

  it("checks the boundary of each numeric target", () => {
    const at = (mutate: (r: any) => void, id: string) => {
      const fx = passingFixture();
      mutate(fx.results);
      return byId(evaluate(fx), id).status;
    };
    const base = (r: any) => r.scenes.baseline.results["aura-auto"];
    expect(at((r) => (base(r).totalMs = stat(5)), "P1")).toBe("PASS");
    expect(at((r) => (base(r).totalMs = stat(5.01)), "P1")).toBe("FAIL");
    expect(at((r) => (base(r).cpuMs = stat(0.5)), "P2")).toBe("PASS");
    expect(at((r) => (base(r).cpuMs = stat(0.51)), "P2")).toBe("FAIL");
    expect(at((r) => (base(r).ttffMs = { median: 500 }), "P3")).toBe("PASS");
    expect(at((r) => (base(r).ttffMs = { median: 501 }), "P3")).toBe("FAIL");
    expect(at((r) => (base(r).perFrame.draws = 2), "P4")).toBe("FAIL");
    expect(at((r) => (r.scenes["pbr-viewer"].results["aura-auto"].perFrame.draws = 26), "P4")).toBe("FAIL");
    expect(at((r) => (base(r).requests = Array.from({ length: 9 }, (_, i) => ({ path: `/a${i}.js`, status: 200, bytes: 1 }))), "P5")).toBe("FAIL");
    expect(at((r) => (base(r).requests = [...base(r).requests, { path: "/missing.js", status: 404, bytes: 0 }]), "P5")).toBe("PASS");
  });

  it("P6 needs a completed forest, <= 5 minutes and <= 3x three.js 4x MSAA", () => {
    const forest = (r: any) => r.scenes.forest.results["aura-auto"];
    const at = (mutate: (r: any) => void) => {
      const fx = passingFixture();
      mutate(fx.results);
      return byId(evaluate(fx), "P6").status;
    };
    expect(at((r) => (forest(r).totalMs = stat(300)))).toBe("PASS");
    expect(at((r) => (forest(r).totalMs = stat(301)))).toBe("FAIL");
    expect(at((r) => (forest(r).wallMs = 300001))).toBe("FAIL");
    expect(at((r) => delete forest(r).wallMs)).toBe("NO-DATA");
    expect(at((r) => delete r.scenes.forest.results["aura-auto"])).toBe("FAIL");
    expect(at((r) => (forest(r).failed = true))).toBe("FAIL");
  });

  it("Q1 uses a relative 10% window on mean luma, in either direction", () => {
    const at = (aura: number) => {
      const fx = passingFixture();
      fx.results.scenes["skinned-character"].correctness.meanLuma = { three: [150], aura: [aura] };
      return byId(evaluate(fx), "Q1").status;
    };
    expect(at(165)).toBe("PASS");
    expect(at(135)).toBe("PASS");
    expect(at(165.1)).toBe("FAIL");
    expect(at(120)).toBe("FAIL");
  });

  it("Q2 counts Aura3D warnings and errors but not Chrome's readPixels driver notices", () => {
    const fx = passingFixture();
    fx.results.scenes["pbr-viewer"].results["aura-auto"].console = [{ type: "warning", source: "browser", text: "[.WebGL-0x1]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels" }, { type: "log", text: "hello" }];
    expect(byId(evaluate(fx), "Q2").status).toBe("PASS");
    fx.results.scenes["game-loop"].results["aura-auto"].console = [{ type: "warning", text: "POSTPROCESS_V2_UNMIGRATED: x" }];
    const q2 = byId(evaluate(fx), "Q2");
    expect(q2.status).toBe("FAIL");
    expect(q2.measured).toBe("1 message(s), 1 kind(s)");
  });

  it.each([
    { type: "warning", source: "browser", text: "GL Driver Message: shader failed to compile" },
    { type: "warning", source: "page", text: "[.WebGL-0x1]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels" },
    { type: "error", source: "browser", text: "[.WebGL-0x1]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels" },
    { type: "pageerror", text: "onFrame threw an error" }
  ])("Q2 fails for an unexpected $type: $text", (message) => {
    const fx = passingFixture();
    fx.results.scenes.forest.results["aura-auto"].console = [message];
    expect(byId(evaluate(fx), "Q2").status).toBe("FAIL");
  });

  it("Q2 requires every scene to succeed and provide its console record", () => {
    const fx = passingFixture();
    const forest = fx.results.scenes.forest;
    delete forest.results["aura-auto"].console;
    expect(byId(evaluate(fx), "Q2").status).toBe("NO-DATA");
    forest.results["aura-auto"].failed = true;
    expect(byId(evaluate(fx), "Q2").status).toBe("FAIL");
    delete fx.results.scenes.forest;
    expect(byId(evaluate(fx), "Q2").status).toBe("NO-DATA");
    expect(gateExitCode(evaluate(fx).targets, ["D1"]).failures).toContain("Q2");
  });

  it("Q2 also rejects page exceptions on runs supplied for the real-GPU column", () => {
    const gpu = passingFixture("aura-auto", GPU);
    gpu.results.scenes.forest.results["aura-auto"].console = [{ type: "pageerror", text: "uncaught GPU app exception" }];
    const report = evaluate(passingFixture(), { gpuResults: gpu.results });
    expect(byId(report, "Q2").status).toBe("FAIL");
    expect(gateExitCode(report.targets, ["P7"]).failures).toEqual(["Q2"]);
  });

  it("D1 and D2 check both lines and tokens", () => {
    const at = (key: string, loc: number, tokens: number, id: string) => {
      const fx = passingFixture();
      fx.statics.apps[`${key}/aura`].scene = { ...fx.statics.apps[`${key}/aura`].scene, loc, tokens };
      return byId(evaluate(fx), id).status;
    };
    expect(at("baseline", 12, 210, "D1")).toBe("PASS");
    expect(at("baseline", 13, 210, "D1")).toBe("FAIL");
    expect(at("baseline", 12, 211, "D1")).toBe("FAIL");
    expect(at("shader-water", 80, 1386, "D2")).toBe("PASS");
    expect(at("shader-water", 80, 1387, "D2")).toBe("FAIL");
  });

  it("D3 is NO-DATA without the option-coverage count and FAIL above zero", () => {
    expect(byId(evaluate(passingFixture(), { extra: {} }), "D3").status).toBe("NO-DATA");
    expect(byId(evaluate(passingFixture(), { extra: { silentNoOps: 2 } }), "D3").status).toBe("FAIL");
  });

  it("C1 counts partial and experimental rows even when removed from public copy", () => {
    const md = "| Capability | Label | Code | Evidence |\n|---|---|---|---|\n| a | partial | x | y |\n| **b** | **Experimental** | x | y |\n| c | partial | x | removed from public copy |\n| d | shipped (static checks) | x | y |\n";
    const audit = countUnresolvedAuditRows(md);
    expect(audit.total).toBe(3);
    expect(audit.unresolved.map((r: any) => r.capability)).toEqual(["a", "**b**", "c"]);
    expect(byId(evaluate(passingFixture(), { auditMarkdown: md }), "C1").measured).toBe("3 of 3 unresolved");
    expect(byId(evaluate(passingFixture(), { auditMarkdown: "" }), "C1").status).toBe("NO-DATA");
    expect(byId(evaluate(passingFixture(), { auditMarkdown: null }), "C1").status).toBe("NO-DATA");
  });

  it("C1 refuses to pass a trimmed or duplicated audit", () => {
    const lines = auditOk.trimEnd().split("\n");
    for (const line of lines.slice(-4)) {
      for (const auditMarkdown of [auditOk.replace(line, ""), auditOk + line]) {
        expect(byId(evaluate(passingFixture(), { auditMarkdown }), "C1").status).toBe("NO-DATA");
      }
    }
    const current = readFileSync(join(REPO, "docs/comparisons/aura3d-capability-audit.md"), "utf8");
    expect(countUnresolvedAuditRows(current).invalidGroups).toEqual([]);
  });

  it("M1 counts mapping rows and ignores the type declaration; fidelity is read when mapping is absent", () => {
    const src = 'interface M { readonly mapping: "exact" | "approximate" | "none" | "pending"; }\nconst r = [{ mapping: "none", note: "" }, { mapping: "pending", note: "" }, { mapping: "exact" }];';
    expect(countCodemodRows(src)).toEqual({ exact: 1, approximate: 0, none: 1, pending: 1 });
    expect(countCodemodRows('[{ fidelity: "approximate" }, { fidelity: "approximate" }]')).toEqual({ exact: 0, approximate: 2, none: 0, pending: 0 });
    const real = readFileSync(join(REPO, "packages/aura3d-cli/src/migrate-three/mappings.ts"), "utf8");
    const expected = { exact: 0, approximate: 0, none: 0, pending: 0 };
    for (const row of THREE_TO_A3D_MAPPINGS) expected[row.mapping] += 1;
    expect(countCodemodRows(real)).toEqual(expected);
  });
});

describe("bench gate: real-GPU column", () => {
  it("never labels a software run as a GPU run", () => {
    expect(classifyRenderer(SWIFTSHADER)).toBe("software");
    expect(classifyRenderer("Mesa llvmpipe (LLVM 15)")).toBe("software");
    expect(classifyRenderer(GPU)).toBe("gpu");
    expect(classifyRenderer("")).toBe("unknown");
    expect(classifyRenderer(undefined)).toBe("unknown");
    expect(() => assertRealGpu({ env: { renderer: SWIFTSHADER } })).toThrow(/software/);
    expect(assertRealGpu({ env: { renderer: GPU } })).toBe(GPU);
  });

  it("P7 is NO-DATA without GPU results and refuses a software file passed as GPU results", () => {
    expect(byId(evaluate(), "P7").status).toBe("NO-DATA");
    const soft = passingFixture();
    const refused = byId(evaluate(passingFixture(), { gpuResults: soft.results }), "P7");
    expect(refused.status).toBe("NO-DATA");
    expect(refused.detail).toMatch(/refused: renderer is software/);
  });

  it("P7 fails when Aura3D is slower than three.js 4x MSAA on any of the five scenes", () => {
    const gpu = passingFixture("aura-auto", GPU);
    gpu.results.scenes["shader-water"].results["aura-auto"].totalMs = stat(101);
    const p7 = byId(evaluate(passingFixture(), { gpuResults: gpu.results }), "P7");
    expect(p7.status).toBe("FAIL");
    expect(p7.detail).toContain("shader-water");
    expect(p7.basis).toContain("real GPU");
  });

  it("P7 rejects failed or missing GPU comparator runs even if other scenes pass", () => {
    const gpu = passingFixture("aura-auto", GPU);
    const arms = gpu.results.scenes["shader-water"].results;
    arms["three-msaa"].failed = true;
    const p7 = () => byId(evaluate(passingFixture(), { gpuResults: gpu.results }), "P7");
    expect(p7()).toMatchObject({ status: "FAIL", detail: expect.stringContaining("shader-water/three-msaa") });
    delete arms["three-msaa"];
    expect(p7().status).toBe("NO-DATA");
  });

  it("pairs every Aura3D arm with the 4x MSAA three.js arm (equal antialiasing)", () => {
    for (const arm of ["aura", "aura-auto", "aura-production"]) expect(equalAaPair(arm)).toBe("three-msaa");
    expect(() => equalAaPair("three")).toThrow();
  });
});

describe("bench gate: T1 and exit codes", () => {
  /** Rows are 6 per metric group; p95, cpu, draws, tris and programs each add exactly 6 three.js-better rows. */
  const worsen = (r: any, fields: Array<(run: any) => void>) => {
    for (const s of SCENES) for (const f of fields) f(r.scenes[s].results["aura-auto"]);
  };
  const groups: Array<(run: any) => void> = [
    (a) => (a.totalMs = { ...a.totalMs, p95: 500 }),
    (a) => (a.cpuMs = stat(500)),
    (a) => (a.perFrame = { ...a.perFrame, draws: 500 }),
    (a) => (a.perFrame = { ...a.perFrame, tris: 500 }),
    (a) => (a.perFrame = { ...a.perFrame, programs: 500 })
  ];

  it("the all-Aura3D-better fixture has zero three.js-better rows", () => {
    const fx = passingFixture();
    const { tally, totalRows, rows } = computeTally(fx.results, fx.statics);
    expect(rows.filter((r: any) => r.verdict === "three.js better")).toEqual([]);
    expect(totalRows).toBe(124 + 1);
  });

  it("passes at exactly 30 three.js-better rows and fails at 31", () => {
    const thirty = passingFixture();
    worsen(thirty.results, groups);
    expect(computeTally(thirty.results, thirty.statics).tally["three.js better"]).toBe(30);
    expect(byId(evaluate(thirty), "T1").status).toBe("PASS");

    const thirtyOne = passingFixture();
    worsen(thirtyOne.results, groups);
    thirtyOne.statics.apps["baseline/aura"].scene.loc = 500;
    expect(computeTally(thirtyOne.results, thirtyOne.statics).tally["three.js better"]).toBe(31);
    const t1 = byId(evaluate(thirtyOne), "T1");
    expect(t1.status).toBe("FAIL");
    expect(gateExitCode(evaluate(thirtyOne).targets).failures).toContain("T1");
  });

  it("T1 rejects incomplete mandatory metrics and failed comparator arms", () => {
    const fx = passingFixture();
    const arms = fx.results.scenes.forest.results;
    delete arms["three-msaa"];
    expect(byId(evaluate(fx), "T1")).toMatchObject({ status: "NO-DATA", detail: expect.stringContaining("forest/three-msaa") });
    arms["three-msaa"] = run(100);
    arms.three.failed = true;
    expect(byId(evaluate(fx), "T1")).toMatchObject({ status: "FAIL", detail: expect.stringContaining("forest/three") });
    delete arms.three.failed;
    arms.three.cpuMs.median = "100";
    expect(byId(evaluate(fx), "T1")).toMatchObject({ status: "NO-DATA", detail: expect.stringContaining("1 required metrics unmeasured") });
  });

  it("requires every mandatory target even when its claim or its result is removed", () => {
    const gpu = passingFixture("aura-auto", GPU);
    const options = { gpuResults: gpu.results };
    const ok = evaluate(passingFixture(), options);
    expect(gateExitCode(ok.targets).code).toBe(0);
    expect(gateExitCode(ok.targets, ["P1", "Q1"]).code).toBe(0);
    expect(gateExitCode(ok.targets, ["P99"]).failures).toEqual(["P99 (unknown target)"]);
    expect(gateExitCode(ok.targets.filter((t: any) => t.id !== "Q2"), ["P1"]).failures).toEqual(["Q2"]);

    const slow = passingFixture();
    slow.results.scenes.baseline.results["aura-auto"].totalMs = stat(40);
    const report = evaluate(slow, options);
    expect(gateExitCode(report.targets)).toEqual({ code: 1, failures: ["P1"] });
    expect(gateExitCode(report.targets, ["Q1"])).toEqual({ code: 1, failures: ["P1"] });

    const noData = evaluate(passingFixture(), { ...options, extra: { gitSha: CANDIDATE } });
    expect(gateExitCode(noData.targets, ["P1"])).toEqual({ code: 1, failures: ["D3"] });
  });

  it("the CLI exits 0 with complete evidence, 1 with a missing target and 2 on bad input", () => {
    const dir = mkdtempSync(join(tmpdir(), "bench-gate-"));
    try {
      const fx = passingFixture();
      writeFileSync(join(dir, "results.json"), JSON.stringify(fx.results));
      writeFileSync(join(dir, "static.json"), JSON.stringify(fx.statics));
      writeFileSync(join(dir, "extra.json"), JSON.stringify(extra));
      writeFileSync(join(dir, "audit.md"), auditOk);
      writeFileSync(join(dir, "mappings.ts"), mappingsOk);
      writeFileSync(join(dir, "gpu.json"), JSON.stringify(passingFixture("aura-auto", GPU).results));
      const gate = join(REPO, "tools/bench-vs-threejs/gate.mjs");
      const common = [gate, "--evidence-root", dir, "--candidate", CANDIDATE, "--results", join(dir, "results.json"), "--static", join(dir, "static.json"), "--extra", join(dir, "extra.json"), "--audit", join(dir, "audit.md"), "--mappings", join(dir, "mappings.ts")];
      const complete = [...common, "--gpu-results", join(dir, "gpu.json")];
      const noProduction = spawnSync("node", [...complete, "--claim", "P1"], { encoding: "utf8" });
      expect(noProduction.status).toBe(1);
      expect(noProduction.stdout).toContain("GATE FAILED: mount");
      writeFileSync(join(dir, "extra.json"), JSON.stringify({ ...extra, production: productionFixture() }));
      expect(spawnSync("node", [...complete, "--claim", "P1"], { encoding: "utf8" }).status).toBe(1);
      const production = writeProductionFixture(dir);
      writeFileSync(join(dir, "extra.json"), JSON.stringify({ ...extra, production }));
      expect(spawnSync("node", [...complete, "--claim", "P1"], { encoding: "utf8" }).status).toBe(0);
      expect(spawnSync("node", [...complete, "--claim", "W1"], { encoding: "utf8" }).status).toBe(1);
      const failed = spawnSync("node", [...common, "--claim", "P1"], { encoding: "utf8" });
      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain("GATE FAILED: P7");
      const missing = spawnSync("node", [gate, "--results", join(dir, "nope.json"), "--static", join(dir, "static.json")], { encoding: "utf8" });
      expect(missing.status).toBe(2);
      expect(spawnSync("node", [gate], { encoding: "utf8" }).status).toBe(2);
      execFileSync("node", [...complete, "--json", join(dir, "out.json")]);
      expect(JSON.parse(readFileSync(join(dir, "out.json"), "utf8")).targets).toHaveLength(16);
      writeFileSync(join(dir, CANDIDATE, "production", production.hardware[0].rawSha256), "changed");
      expect(spawnSync("node", complete, { encoding: "utf8" }).status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("E1 rejects a wrong candidate or comparator even within a single GPU scene", () => {
    const gpu = passingFixture("aura-auto", GPU);
    const options = { gpuResults: gpu.results };
    const report = () => evaluate(passingFixture(), options);
    gpu.results.scenes.forest.installed.gitSha = "b".repeat(40);
    expect(byId(report(), "E1")).toMatchObject({ status: "FAIL", detail: expect.stringContaining("GPU/forest candidate") });
    expect(gateExitCode(report().targets, ["P1"]).failures).toEqual(["E1"]);
    gpu.results.scenes.forest.installed.gitSha = CANDIDATE;
    gpu.results.scenes.forest.installed.three = "0.186.0";
    expect(byId(report(), "E1")).toMatchObject({ status: "FAIL", detail: expect.stringContaining("GPU/forest comparator") });
    delete gpu.results.scenes.forest.installed;
    expect(byId(report(), "E1").status).toBe("NO-DATA");
  });

  it("verdict keeps the benchmark rules: ties inside the tolerance, unmeasurable on missing data", () => {
    expect(verdict(100, 104)).toBe("tie");
    expect(verdict(100, 106)).toBe("three.js better");
    expect(verdict(100, 90)).toBe("Aura3D better");
    expect(verdict(100, undefined)).toBe("unmeasurable");
    expect(verdict(2, 3, 0)).toBe("three.js better");
  });
});
