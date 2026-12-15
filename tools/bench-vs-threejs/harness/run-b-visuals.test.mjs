import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildVisualPlan,
  computeWorkloadSha256,
  loadIndependentReference,
  stageIsolatedArms,
  startIsolatedServers,
  summarizeW10
} from "../run-b-visuals.mjs";
import { loadAura as loadB02Aura, sampleFrame as sampleB02 } from "../visual/fixtures/B02/fixture.mjs";
import manifest from "../visual/manifest.json" with { type: "json" };

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const candidate = "a".repeat(40);
const comparatorSha = "7e89746a687bb88271253698fa108b1dd59825d0";
const lockSha = "1".repeat(64);
const tarSha = "2".repeat(64);

function makeStubInstall(root, arm) {
  const pkgDir = join(root, "node_modules", arm === "aura" ? "@aura3d/engine" : "three");
  mkdirSync(pkgDir, { recursive: true });
  if (arm === "aura") {
    writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "@aura3d/engine", version: "6.0.0", type: "module", main: "index.js" }));
    writeFileSync(join(pkgDir, "index.js"), "export const stub = true;\n");
  } else {
    writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "three", version: "0.187.0", type: "module", main: "index.js" }));
    writeFileSync(join(pkgDir, "index.js"), "export const REVISION = '187';\n");
    for (const [dir, name] of [
      ["loaders", "GLTFLoader"],
      ["lights", "RectAreaLightUniformsLib"],
      ["postprocessing", "EffectComposer"],
      ["postprocessing", "RenderPass"],
      ["postprocessing", "BokehPass"],
      ["postprocessing", "OutputPass"]
    ]) {
      const target = join(pkgDir, "examples/jsm", dir);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, `${name}.js`), `export class ${name} {}\n`);
    }
  }
}

test("B02 loadAura reports absorptionPass on its visual context identically to loadComparator", async () => {
  const stubApp = {
    canvas: { width: 640, height: 360 },
    camera: { setPose() {} },
    post: { setEffect() {} },
    ready: async () => {},
    step() {},
    dispose() {}
  };
  const node = () => ({ runtime: () => node() });
  const stubAura = {
    scene: () => ({ background() { return this; }, camera() { return this; }, add() { return this; } }),
    camera: { perspective: () => ({}) },
    lights: { rectArea: () => node(), ambient: () => node() },
    defineAuraAssets: () => ({ grey: {} }),
    environments: { hdri: () => node() },
    material: { basic: () => ({}), physical: () => ({}) },
    primitives: { box: () => node(), sphere: () => node() },
    geometry: { define: (g) => g, custom: () => node() },
    effects: { depthOfField: () => node() },
    createAuraApp: () => stubApp
  };
  for (const absorptionPass of ["primary", "clear"]) {
    const handle = await loadB02Aura({
      aura: stubAura,
      canvas: { width: 640, height: 360 },
      width: 640,
      height: 360,
      captureMasks: true,
      absorptionPass
    });
    assert.equal(handle.context().absorptionPass, absorptionPass);
    handle.dispose();
  }
});

test("stageIsolatedArms stages both arms separately, startIsolatedServers enforces origin isolation and blocks traversal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aura-run-b-"));
  try {
    const auraInstall = join(dir, "install-aura");
    const threeInstall = join(dir, "install-three");
    makeStubInstall(auraInstall, "aura");
    makeStubInstall(threeInstall, "three");

    const outDir = join(dir, "visual");
    const auraServeRoot = join(outDir, "staging/aura");
    const threeServeRoot = join(outDir, "staging/three");
    const staging = await stageIsolatedArms({
      scenes: ["B02"],
      auraInstallRoot: auraInstall,
      threeInstallRoot: threeInstall,
      auraServeRoot,
      threeServeRoot,
      outDir,
      candidate,
      lockfileSha256: lockSha,
      tarballSetSha256: tarSha
    });

    assert.match(staging.staged.B02.aura.graphSha256, /^[a-f0-9]{64}$/);
    assert.match(staging.staged.B02.three.graphSha256, /^[a-f0-9]{64}$/);
    assert.notEqual(staging.staged.B02.aura.graphSha256, staging.staged.B02.three.graphSha256);

    const servers = await startIsolatedServers({ auraServeRoot, threeServeRoot });
    try {
      assert.notEqual(new URL(servers.origins.aura).origin, new URL(servers.origins.three).origin);
      const auraArm = await (await fetch(servers.origins.aura + "arm.txt")).text();
      const threeArm = await (await fetch(servers.origins.three + "arm.txt")).text();
      assert.equal(auraArm, "aura");
      assert.equal(threeArm, "three");
      const escaped = await fetch(servers.origins.aura + "../three/arm.txt");
      assert.equal(escaped.status, 404);
    } finally {
      await servers.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildVisualPlan freezes validated visual-plan.json and rejects self-generated references", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aura-plan-"));
  try {
    const auraInstall = join(dir, "install-aura");
    const threeInstall = join(dir, "install-three");
    makeStubInstall(auraInstall, "aura");
    makeStubInstall(threeInstall, "three");

    const outDir = join(dir, "visual");
    const staging = await stageIsolatedArms({
      scenes: ["B02"],
      auraInstallRoot: auraInstall,
      threeInstallRoot: threeInstall,
      auraServeRoot: join(outDir, "staging/aura"),
      threeServeRoot: join(outDir, "staging/three"),
      outDir,
      candidate,
      lockfileSha256: lockSha,
      tarballSetSha256: tarSha
    });

    const refDir = join(dir, "refs", "B02", "low", "matched", "continuous", "1414");
    mkdirSync(refDir, { recursive: true });
    const dummyPlane = (name, bytes) => {
      writeFileSync(join(refDir, name), bytes);
      return { path: name, sha256: sha256(bytes) };
    };
    const plane = dummyPlane("frame.bin", Buffer.from("ref-plane"));
    const frames = Array.from({ length: 240 }, (_, i) => ({
      cameraSha256: sha256(JSON.stringify(sampleB02(i, { loop: "continuous", recipe: "matched", width: 1280, height: 720 }).camera)),
      display: plane, radiance: plane, ids: plane, motionXY: plane, visibility: plane
    }));
    const refFile = join(refDir, "reference.json");

    // 1. Self-generated reference (generatorSha256 === aura graphSha256) must be rejected before capture!
    writeFileSync(refFile, JSON.stringify({
      kind: "analytic",
      generatorSha256: staging.staged.B02.aura.graphSha256,
      frames
    }));
    const cell = {
      cell: "test-cell", backend: "webgl2", browser: "Chromium", device: "Test GPU", viewport: "low", quality: "native"
    };
    await assert.rejects(() => buildVisualPlan({
      candidate,
      lockfileSha256: lockSha,
      tarballSetSha256: tarSha,
      staged: staging.staged,
      cells: [cell],
      scenes: ["B02"],
      recipes: ["matched"],
      loops: ["continuous"],
      root: outDir,
      partial: true,
      referenceLoader: (args) => loadIndependentReference({ ...args, referenceDir: join(dir, "refs") })
    }), /self-generated reference/);

    // 2. Valid independent reference freezes visual-plan.json cleanly.
    writeFileSync(refFile, JSON.stringify({
      kind: "analytic",
      generatorSha256: sha256("independent-analytic-oracle"),
      frames
    }));
    const frozen = await buildVisualPlan({
      candidate,
      lockfileSha256: lockSha,
      tarballSetSha256: tarSha,
      staged: staging.staged,
      cells: [cell],
      scenes: ["B02"],
      recipes: ["matched"],
      loops: ["continuous"],
      root: outDir,
      partial: true,
      referenceLoader: (args) => loadIndependentReference({ ...args, referenceDir: join(dir, "refs") })
    });

    assert.ok(existsSync(frozen.planPath));
    assert.equal(frozen.plan.sequences.length, 1);
    assert.equal(
      frozen.plan.sequences[0].workloadSha256,
      computeWorkloadSha256({
        fixture: (await import("../visual/fixtures/B02/fixture.mjs")).fixture,
        viewport: "low",
        loop: "continuous",
        seed: 1414,
        recipe: "matched",
        backend: "webgl2",
        quality: "native"
      })
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("summarizeW10 aggregates validated B01-B10 results and passes ambition.mjs W10 evaluation", () => {
  const evidenceRoot = mkdtempSync(join(tmpdir(), "aura-w10-"));
  try {
    const visualDir = join(evidenceRoot, candidate, "visual");
    mkdirSync(visualDir, { recursive: true });
    const results = [];
    const timing = [];
    for (const scene of manifest.scenes) {
      for (const arm of ["aura", "three"]) {
        results.push(
          { id: scene.id, arm, metric: "matched/continuous/1414/0/hood/p95DeltaE", value: arm === "aura" ? 0.6 : 1.2, status: "pass" },
          { id: scene.id, arm, metric: "matched/continuous/1414/1/temporal", value: arm === "aura" ? 0.5 : 1.0, status: "pass" }
        );
      }
      timing.push({
        id: scene.id,
        cache: "cold",
        ok: true,
        pairs: Array.from({ length: 5 }, () => ({
          aura: { gpuP95: 4.5, peakBytes: 64 * 1024 * 1024 },
          three: { gpuP95: 5.5, peakBytes: 80 * 1024 * 1024 }
        }))
      });
    }
    const { evaluation, w10Path } = summarizeW10({
      candidate,
      comparatorSha,
      runId: "w10-unit",
      devices: ["NVIDIA Tesla T4"],
      evidenceRoot,
      visualDir,
      validationReport: { ok: true, qualified: true, issues: [], results, timing }
    });
    assert.ok(existsSync(w10Path));
    assert.equal(evaluation.status, "PASS");
    assert.equal(evaluation.measured.wins, 10);
    assert.equal(evaluation.claimAvailable, true);
  } finally {
    rmSync(evidenceRoot, { recursive: true, force: true });
  }
});
