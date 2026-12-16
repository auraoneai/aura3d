import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { evaluateAmbition } from "../../../tools/bench-vs-threejs/ambition.mjs";
import {
  assertRespondentBundleBlind,
  evaluatePreferenceStatistics,
  packageBlindSurvey,
  SCENE_IDS,
  scoreBlindSurvey
} from "../../../tools/bench-vs-threejs/harness/collect-w9-survey.mjs";
import {
  detectProviderReadiness,
  HARDWARE_CELLS,
  isPhysicalHardwareRenderer,
  runDeviceMatrix,
  validateHardwareCellCapture
} from "../../../tools/bench-vs-threejs/harness/run-device-matrix.mjs";
import { ALL_SCENES } from "../../../tools/bench-vs-threejs/harness/tally.mjs";
import { verifiedProduction } from "../../../tools/bench-vs-threejs/production-evidence.mjs";
import { productionTargets } from "../../../tools/bench-vs-threejs/production.mjs";
import { publicPackageNames } from "../../../tools/release/release-inventory.mjs";
import manifest from "../../../tools/bench-vs-threejs/visual/manifest.json";

const DEVICE_MATRIX_BIN = fileURLToPath(
  new URL("../../../tools/bench-vs-threejs/harness/run-device-matrix.mjs", import.meta.url)
);
const W9_SURVEY_BIN = fileURLToPath(
  new URL("../../../tools/bench-vs-threejs/harness/collect-w9-survey.mjs", import.meta.url)
);

const CANDIDATE = "a".repeat(40);
const COMPARATOR_SHA = "7e89746a687bb88271253698fa108b1dd59825d0";
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

function allScenesPass() {
  return Object.fromEntries(ALL_SCENES.map((scene: string) => [scene, "pass"]));
}

function makeW12DeviceTrace(
  device: string,
  { auraDelta, threeDelta, withinBudget = 100, windows = 100 }: { auraDelta: number; threeDelta: number; withinBudget?: number; windows?: number }
) {
  return {
    device,
    locked: true,
    thermalAndResize: true,
    afterWarmup: true,
    windowFrames: 120,
    scenes: Object.fromEntries(
      manifest.scenes.map(({ id, masks }) => [
        id,
        {
          absoluteGates: true,
          unreportedTierChanges: 0,
          windows,
          withinBudget,
          aura: Object.fromEntries(masks.map((m) => [m, auraDelta])),
          three: Object.fromEntries(masks.map((m) => [m, threeDelta]))
        }
      ])
    )
  };
}

function makeEightPhysicalCellFixtures({ includeW12 = false } = {}) {
  return {
    "apple-silicon": {
      cell: "apple-silicon",
      candidate: CANDIDATE,
      physical: true,
      renderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)",
      os: "macOS 26.1 (arm64)",
      driver: "Metal 4",
      browser: "Chrome 134.0.0.0",
      thermalState: "nominal",
      webgl2: allScenesPass(),
      webgpuAvailable: true,
      webgpu: allScenesPass(),
      ...(includeW12 ? { w12: makeW12DeviceTrace("Apple M4 Max", { auraDelta: 0.25, threeDelta: 0.25 }) } : {})
    },
    "windows-integrated": {
      cell: "windows-integrated",
      candidate: CANDIDATE,
      physical: true,
      renderer: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)",
      os: "Windows 11 24H2 (x64)",
      driver: "Intel 32.0.101.6129",
      browser: "Edge 134.0.0.0",
      thermalState: "nominal",
      webgl2: allScenesPass(),
      webgpuAvailable: true,
      webgpu: allScenesPass()
    },
    "windows-discrete": {
      cell: "windows-discrete",
      candidate: CANDIDATE,
      physical: true,
      renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      os: "Windows 11 24H2 (x64)",
      driver: "NVIDIA 572.42",
      browser: "Chrome 134.0.0.0",
      thermalState: "nominal",
      webgl2: allScenesPass(),
      webgpuAvailable: true,
      webgpu: allScenesPass(),
      ...(includeW12 ? { w12: makeW12DeviceTrace("NVIDIA RTX 4080", { auraDelta: 0.45, threeDelta: 1.25 }) } : {})
    },
    "android-adreno": {
      cell: "android-adreno",
      candidate: CANDIDATE,
      physical: true,
      renderer: "Adreno (TM) 750",
      os: "Android 15 (arm64)",
      driver: "Qualcomm Vulkan 1.3.279",
      browser: "Chrome Mobile 134.0.0.0",
      thermalState: "nominal",
      webgl2: allScenesPass(),
      webgpuAvailable: true,
      webgpu: allScenesPass()
    },
    "android-mali": {
      cell: "android-mali",
      candidate: CANDIDATE,
      physical: true,
      renderer: "Mali-G715-Immortalis MC11",
      os: "Android 15 (arm64)",
      driver: "ARM r49p0 Vulkan 1.3",
      browser: "Chrome Mobile 134.0.0.0",
      thermalState: "fair",
      webgl2: allScenesPass(),
      webgpuAvailable: false,
      reason: "WebGPU adapter blocked on Mali r49p0 Android WebView/Chrome policy",
      capabilityProbe: {
        navigatorGpuPresent: true,
        adapterReturned: false,
        reason: "requestAdapter returned null on Mali r49p0",
        probedUtc: "2026-12-15T23:00:00Z"
      }
    },
    "iphone-safari": {
      cell: "iphone-safari",
      candidate: CANDIDATE,
      physical: true,
      renderer: "Apple GPU",
      os: "iOS 18.4 (arm64)",
      driver: "Apple Metal iOS 18.4",
      browser: "Safari 18.4 (iPhone)",
      thermalState: "nominal",
      webgl2: allScenesPass(),
      webgpuAvailable: false,
      reason: "WebGPU disabled by default in iOS 18.4 Safari without experimental flag",
      capabilityProbe: {
        navigatorGpuPresent: false,
        adapterReturned: false,
        reason: "navigator.gpu undefined on default iOS 18.4 Safari",
        probedUtc: "2026-12-15T23:01:00Z"
      }
    },
    "ipad-safari": {
      cell: "ipad-safari",
      candidate: CANDIDATE,
      physical: true,
      renderer: "Apple GPU",
      os: "iPadOS 18.4 (arm64)",
      driver: "Apple Metal iPadOS 18.4",
      browser: "Safari 18.4 (iPad)",
      thermalState: "nominal",
      webgl2: allScenesPass(),
      webgpuAvailable: false,
      reason: "WebGPU disabled by default in iPadOS 18.4 Safari without experimental flag",
      capabilityProbe: {
        navigatorGpuPresent: false,
        adapterReturned: false,
        reason: "navigator.gpu undefined on default iPadOS 18.4 Safari",
        probedUtc: "2026-12-15T23:02:00Z"
      }
    },
    "xr-headset": {
      cell: "xr-headset",
      candidate: CANDIDATE,
      physical: true,
      renderer: "Adreno (TM) 740",
      os: "Meta Horizon OS 74 (Android 14)",
      driver: "Qualcomm Adreno 740 OpenXR 1.1",
      browser: "Meta Quest Browser 37.0",
      thermalState: "nominal",
      session: "immersive-vr",
      trackedEyes: 2,
      passed: true
    }
  };
}

/** Build a complete content-addressed `verifiedProduction()` bundle around a supplied `hardware` array. */
function assembleFullProductionRecord(evidenceRoot: string, hardware: unknown[], lockfileSha256: string, tarballSetSha256: string) {
  const prodDir = join(evidenceRoot, CANDIDATE, "production");
  mkdirSync(prodDir, { recursive: true });
  const write = (record: unknown) => {
    const json = JSON.stringify(record);
    const hash = sha256(json);
    writeFileSync(join(prodDir, hash), json);
    return hash;
  };

  // Write the lockfile bytes matching lockfileSha256 (caller must supply real hash of written bytes).
  const version = "6.1.3";
  const packages = publicPackageNames(version).map((name: string) => ({
    name,
    version,
    sha256: write({ pkg: name, version }),
    integrity: "sha512-" + createHash("sha512").update(JSON.stringify({ pkg: name, version })).digest("base64")
  }));
  const tuples = packages.map((p: { name: string; version: string; sha256: string }) => [p.name, p.version, p.sha256]);
  const computedTarballSetSha256 = sha256(JSON.stringify(tuples));
  expect(computedTarballSetSha256).toBe(tarballSetSha256);

  const plan = {
    schema: "aura3d-release-plan/1.0",
    version,
    packOnly: true,
    dryRun: false,
    commit: CANDIDATE,
    lockfileSha256,
    source: { commit: CANDIDATE, lockfileSha256 },
    packageCount: packages.length,
    expectedPackageCount: packages.length,
    packages
  };
  const candidatePlanSha256 = write(plan);
  const identity = { candidate: CANDIDATE, comparator: "0.187.0", tarballSetSha256, lockfileSha256 };

  const workloadForest = write({ workload: "forest" });
  const workloadAlloc = write({ workload: "allocation" });
  const workloadDownload = write({ workload: "download" });

  const data: Record<string, any> = {
    candidate: CANDIDATE,
    comparator: "0.187.0",
    lockfileSha256,
    tarballSetSha256,
    candidatePlanSha256,
    mountMs: 240,
    firstFrame: { framebuffers: 0, renderbuffers: 0, programs: 1, shaders: 2 },
    forest: {
      pixelsMatched: true,
      aura: { workloadSha256: workloadForest, draws: 4, triangles: 120000 },
      three: { workloadSha256: workloadForest, draws: 8, triangles: 120000 }
    },
    allocation: {
      metric: "allocated-bytes-including-collected",
      aura: { workloadSha256: workloadAlloc, bytes: 128 },
      three: { workloadSha256: workloadAlloc, bytes: 256 }
    },
    download: {
      aura: { workloadSha256: workloadDownload, js: 90000, wasm: 0 },
      three: { workloadSha256: workloadDownload, js: 150000, wasm: 0 }
    },
    scale: {} as Record<string, unknown>,
    hardware,
    sources: {} as Record<string, string>
  };

  for (const key of ["mountMs", "firstFrame", "forest", "allocation", "download"]) {
    data.sources[key] = write({ identity, key, measurement: data[key] });
  }
  const scaleLimits = { instances: 100000, visibleTriangles: 10000000, actors: 1000, particles: 1000000 };
  for (const [name, max] of Object.entries(scaleLimits)) {
    const frameMs = [...Array(10).fill(1), ...Array(9).fill(2), 3];
    data.scale[name] = [100, max].map((size) => ({
      size,
      medianMs: 1,
      p95Ms: 2,
      p99Ms: 3,
      rawSha256: write({ identity, key: `${name}/${size}`, frameMs })
    }));
  }

  return { ...data, recordSha256: write(data) };
}

function writeVisualFixtureTree(visualDir: string) {
  for (const sceneId of SCENE_IDS) {
    for (const arm of ["aura", "three"]) {
      const dir = join(visualDir, sceneId, arm);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "still.png"), Buffer.from(`PNG-${sceneId}-${arm}-still`));
      writeFileSync(join(dir, "clip.mp4"), Buffer.from(`MP4-${sceneId}-${arm}-clip`));
    }
  }
}

describe("WP-10a physical 8-device matrix orchestrator (run-device-matrix.mjs)", () => {
  it("scripts are executable and respond cleanly to --help", () => {
    accessSync(DEVICE_MATRIX_BIN, constants.X_OK);
    accessSync(W9_SURVEY_BIN, constants.X_OK);
    expect(spawnSync("node", [DEVICE_MATRIX_BIN, "--help"], { encoding: "utf8" }).status).toBe(0);
    expect(spawnSync("node", [W9_SURVEY_BIN, "--help"], { encoding: "utf8" }).status).toBe(0);
  });

  it("strictly rejects software/emulated adapters, physical !== true, missing metadata, and invalid XR fields", () => {
    for (const badRenderer of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "Mesa llvmpipe (LLVM 17.0.6, 256 bits)",
      "Microsoft Basic Render Driver",
      "Mesa lavapipe",
      "QEMU Virtual GPU",
      "unknown",
      ""
    ]) {
      expect(isPhysicalHardwareRenderer(badRenderer)).toBe(false);
      const res = validateHardwareCellCapture(
        "apple-silicon",
        {
          ...makeEightPhysicalCellFixtures()["apple-silicon"],
          renderer: badRenderer
        },
        { candidate: CANDIDATE }
      );
      expect(res.status).toBe("FAIL");
      expect(res.errors.join(" ")).toMatch(/software\/emulated|Missing or unknown renderer/i);
    }

    // physical !== true rejected
    const nonPhysical = validateHardwareCellCapture(
      "windows-discrete",
      { ...makeEightPhysicalCellFixtures()["windows-discrete"], physical: false },
      { candidate: CANDIDATE }
    );
    expect(nonPhysical.status).toBe("FAIL");
    expect(nonPhysical.errors.join(" ")).toMatch(/physical: true/);

    // missing/unknown metadata fields rejected
    const missingMeta = validateHardwareCellCapture(
      "android-adreno",
      { ...makeEightPhysicalCellFixtures()["android-adreno"], driver: "unknown", thermalState: "unavailable" },
      { candidate: CANDIDATE }
    );
    expect(missingMeta.status).toBe("FAIL");
    expect(missingMeta.errors.join(" ")).toMatch(/driver/);
    expect(missingMeta.errors.join(" ")).toMatch(/thermalState/);

    // webgpuAvailable: false without capabilityProbe / reason rejected
    const missingProbe = validateHardwareCellCapture(
      "iphone-safari",
      {
        ...makeEightPhysicalCellFixtures()["iphone-safari"],
        reason: "none",
        capabilityProbe: undefined
      },
      { candidate: CANDIDATE }
    );
    expect(missingProbe.status).toBe("FAIL");
    expect(missingProbe.errors.join(" ")).toMatch(/reason/);
    expect(missingProbe.errors.join(" ")).toMatch(/capabilityProbe/);

    // xr-headset requires immersive-vr, trackedEyes === 2, passed === true
    const badXr = validateHardwareCellCapture(
      "xr-headset",
      {
        ...makeEightPhysicalCellFixtures()["xr-headset"],
        session: "inline",
        trackedEyes: 1,
        passed: false
      },
      { candidate: CANDIDATE }
    );
    expect(badXr.status).toBe("FAIL");
    expect(badXr.errors).toHaveLength(3);
  });

  it("emits content-addressed 8-cell production evidence passing production.mjs AND verifiedProduction(), plus W12 PASS", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-device-matrix-8-"));
    try {
      const evidenceRoot = join(dir, "evidence");
      const cellDir = join(dir, "cells");
      mkdirSync(cellDir, { recursive: true });

      const prodDir = join(evidenceRoot, CANDIDATE, "production");
      mkdirSync(prodDir, { recursive: true });
      const lockBytes = JSON.stringify({ lockfile: "pnpm-lock.yaml" });
      const lockfileSha256 = sha256(lockBytes);
      writeFileSync(join(prodDir, lockfileSha256), lockBytes);

      const version = "6.1.3";
      const packages = publicPackageNames(version).map((name: string) => ({
        name,
        version,
        sha256: sha256(JSON.stringify({ pkg: name, version }))
      }));
      const tarballSetSha256 = sha256(JSON.stringify(packages.map((p: any) => [p.name, p.version, p.sha256])));

      const fixtures = makeEightPhysicalCellFixtures({ includeW12: true });
      for (const [cell, payload] of Object.entries(fixtures)) {
        writeFileSync(join(cellDir, `${cell}.json`), JSON.stringify(payload, null, 2));
      }

      const report = await runDeviceMatrix({
        candidate: CANDIDATE,
        comparatorSha: COMPARATOR_SHA,
        lockfileSha256,
        tarballSetSha256,
        evidenceRoot,
        cellDir,
        checkExternalClis: false
      });

      expect(report.summary).toMatchObject({
        totalCells: 8,
        passed: 8,
        failed: 0,
        missingHardware: 0,
        allEightPhysicalPass: true,
        productionDevicesStatus: "PASS",
        w12Status: "PASS"
      });
      expect(report.hardware).toHaveLength(8);
      for (const cell of HARDWARE_CELLS) {
        const row = report.cells.find((c: any) => c.cell === cell);
        expect(row?.status).toBe("PASS");
        expect(row?.rawSha256).toMatch(/^[a-f0-9]{64}$/);
      }

      // Verify full content-addressed record through BOTH verifiedProduction() and productionTargets()!
      const fullRecord = assembleFullProductionRecord(evidenceRoot, report.hardware, lockfileSha256, tarballSetSha256);
      const verified = verifiedProduction(CANDIDATE, fullRecord, evidenceRoot);
      expect(verified).not.toBeNull();
      const targets = productionTargets(CANDIDATE, verified);
      expect(targets).toHaveLength(7);
      for (const t of targets) {
        expect(t.status, `target ${t.id} failed`).toBe("PASS");
      }

      // Tampering with a content-addressed capability probe breaks verifiedProduction()
      const iphoneRow = report.hardware.find((h: any) => h.cell === "iphone-safari");
      expect(iphoneRow.webgpuAvailable).toBe(false);
      expect(iphoneRow.capabilityProbeSha256).toMatch(/^[a-f0-9]{64}$/);
      const capFile = join(prodDir, iphoneRow.capabilityProbeSha256);
      const origCap = readFileSync(capFile);
      writeFileSync(capFile, "tampered");
      expect(verifiedProduction(CANDIDATE, fullRecord, evidenceRoot)).toBeNull();
      writeFileSync(capFile, origCap);
      expect(verifiedProduction(CANDIDATE, fullRecord, evidenceRoot)).not.toBeNull();

      // Verify W12 cross-device spread through evaluateAmbition()
      expect(report.w12.status).toBe("PASS");
      expect(report.w12.wins).toBe(10);
      const amb = evaluateAmbition({ candidate: CANDIDATE, evidence: { W12: report.w12.entry }, evidenceRoot });
      const w12Row = amb.rows.find((r: any) => r.id === "W12");
      expect(w12Row?.status).toBe("PASS");
      expect(w12Row?.measured.wins).toBe(10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("honestly reports MISSING_HARDWARE for uncaptured cells, never leaks credentials, and enforces CLI exit codes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-device-matrix-partial-"));
    try {
      const evidenceRoot = join(dir, "evidence");
      const fixtures = makeEightPhysicalCellFixtures();
      const appleFile = join(dir, "apple.json");
      const winFile = join(dir, "win.json");
      const badFile = join(dir, "bad.json");
      writeFileSync(appleFile, JSON.stringify(fixtures["apple-silicon"]));
      writeFileSync(winFile, JSON.stringify(fixtures["windows-discrete"]));
      writeFileSync(
        badFile,
        JSON.stringify({
          ...fixtures["android-adreno"],
          renderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader)"
        })
      );

      const report = await runDeviceMatrix({
        candidate: CANDIDATE,
        evidenceRoot,
        cellFiles: { "apple-silicon": appleFile, "windows-discrete": winFile },
        checkExternalClis: false,
        writeEvidence: false
      });

      expect(report.summary.passed).toBe(2);
      expect(report.summary.failed).toBe(0);
      expect(report.summary.missingHardware).toBe(6);
      expect(report.summary.allEightPhysicalPass).toBe(false);
      expect(report.w12.status).toBe("NO-DATA");

      const missingCells = report.cells.filter((c: any) => c.status === "MISSING_HARDWARE").map((c: any) => c.cell);
      expect(missingCells).toEqual([
        "windows-integrated",
        "android-adreno",
        "android-mali",
        "iphone-safari",
        "ipad-safari",
        "xr-headset"
      ]);

      // CLI exits 1 on MISSING_HARDWARE without --allow-partial, 0 with --allow-partial when failed === 0,
      // and 1 even with --allow-partial when a SwiftShader cell fails.
      const strictRun = spawnSync(
        "node",
        [DEVICE_MATRIX_BIN, "--candidate", CANDIDATE, "--evidence-root", evidenceRoot, "--cell", `apple-silicon=${appleFile}`],
        { encoding: "utf8" }
      );
      expect(strictRun.status).toBe(1);

      const partialRun = spawnSync(
        "node",
        [
          DEVICE_MATRIX_BIN,
          "--candidate",
          CANDIDATE,
          "--evidence-root",
          evidenceRoot,
          "--cell",
          `apple-silicon=${appleFile}`,
          "--allow-partial"
        ],
        { encoding: "utf8" }
      );
      expect(partialRun.status).toBe(0);

      const swiftShaderRun = spawnSync(
        "node",
        [
          DEVICE_MATRIX_BIN,
          "--candidate",
          CANDIDATE,
          "--evidence-root",
          evidenceRoot,
          "--cell",
          `android-adreno=${badFile}`,
          "--allow-partial"
        ],
        { encoding: "utf8" }
      );
      expect(swiftShaderRun.status).toBe(1);
      const parsedBad = JSON.parse(swiftShaderRun.stdout);
      expect(parsedBad.cells.find((c: any) => c.cell === "android-adreno").status).toBe("FAIL");

      // Provider readiness audit must NEVER echo credential values
      const secretSentinel = "SUPER_SECRET_TOKEN_NEVER_PRINT_99999";
      const readiness = detectProviderReadiness({
        env: {
          BROWSERSTACK_USERNAME: "fake-user",
          BROWSERSTACK_ACCESS_KEY: secretSentinel,
          PROLIFIC_API_TOKEN: secretSentinel
        },
        checkExternalClis: false,
        homeDir: dir
      });
      expect(readiness.browserstack.credentialsPresent).toBe(true);
      expect(readiness.prolific.credentialsPresent).toBe(true);
      expect(JSON.stringify(readiness)).not.toContain(secretSentinel);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates XR pixel receipts against tools/receipts/check.mjs and reports honest W12 FAIL when spread regresses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-xr-w12-fail-"));
    try {
      const evidenceRoot = join(dir, "evidence");
      const frameRel = "evidence/receipts/xr/frame.png";
      const testRel = "tests/xr.test.ts";
      mkdirSync(join(dir, "evidence/receipts/xr"), { recursive: true });
      mkdirSync(join(dir, "tests"), { recursive: true });
      const frameBytes = Buffer.from("fake-xr-stereo-frame");
      writeFileSync(join(dir, frameRel), frameBytes);
      writeFileSync(join(dir, testRel), "// xr test\n");

      const validReceipt = {
        capability: "xr",
        version: "6.1.3",
        gitSha: CANDIDATE,
        renderer: "Adreno (TM) 740",
        scene: "xr-stereo-room",
        frames: [{ file: frameRel, sha256: sha256(frameBytes), meanLuma: 112.4, nonBlackRatio: 0.87 }],
        tests: [testRel],
        date: "2026-12-15T23:30:00Z"
      };

      const xrPass = validateHardwareCellCapture(
        "xr-headset",
        { ...makeEightPhysicalCellFixtures()["xr-headset"], receipt: validReceipt },
        { candidate: CANDIDATE, repoRoot: dir }
      );
      expect(xrPass.status).toBe("PASS");

      const xrSoftReceipt = validateHardwareCellCapture(
        "xr-headset",
        {
          ...makeEightPhysicalCellFixtures()["xr-headset"],
          receipt: { ...validReceipt, renderer: "SwiftShader" }
        },
        { candidate: CANDIDATE, repoRoot: dir }
      );
      expect(xrSoftReceipt.status).toBe("FAIL");
      expect(xrSoftReceipt.errors.join(" ")).toMatch(/XR pixel receipt/i);

      // W12 honest FAIL when Aura3D cross-device spread exceeds Three.js spread
      const appleLose = {
        ...makeEightPhysicalCellFixtures()["apple-silicon"],
        w12: makeW12DeviceTrace("Apple M4 Max", { auraDelta: 0.2, threeDelta: 0.2 })
      };
      const winLose = {
        ...makeEightPhysicalCellFixtures()["windows-discrete"],
        w12: makeW12DeviceTrace("NVIDIA RTX 4080", { auraDelta: 2.5, threeDelta: 0.6 })
      };

      const report = await runDeviceMatrix({
        candidate: CANDIDATE,
        comparatorSha: COMPARATOR_SHA,
        evidenceRoot,
        dispatch: "apple-silicon,windows-discrete",
        dispatchers: {
          "apple-silicon": async () => appleLose,
          "windows-discrete": async () => winLose
        },
        checkExternalClis: false
      });

      expect(report.summary.passed).toBe(2);
      expect(report.w12.status).toBe("FAIL");
      expect(report.w12.wins).toBe(0);
      const amb = evaluateAmbition({ candidate: CANDIDATE, evidence: { W12: report.w12.entry }, evidenceRoot });
      expect(amb.rows.find((r: any) => r.id === "W12")?.status).toBe("FAIL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("WP-10a W9 blind human preference survey packager & scorer (collect-w9-survey.mjs)", () => {
  it("packages label-free randomized B01-B10 A/B stills & clips with sealed pair-map.sha256 and zero label leakage", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-w9-pkg-"));
    try {
      const visualDir = join(dir, "visual");
      const outDir = join(dir, "package");
      writeVisualFixtureTree(visualDir);

      const pkg = packageBlindSurvey({
        candidate: CANDIDATE,
        visualDir,
        outDir,
        seed: 424242
      });

      expect(pkg.pairCount).toBe(10);
      expect(pkg.pairMapSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(existsSync(pkg.pairMapPath)).toBe(true);
      expect(existsSync(pkg.pairMapSha256Path)).toBe(true);
      expect(existsSync(join(pkg.respondentBundleDir, "questionnaire.json"))).toBe(true);
      expect(existsSync(join(pkg.respondentBundleDir, "prolific-upload.csv"))).toBe(true);
      expect(existsSync(join(pkg.respondentBundleDir, "respondent-upload.csv"))).toBe(true);

      // Verify sealed digest matches file bytes
      const mapBytes = readFileSync(pkg.pairMapPath);
      expect(sha256(mapBytes)).toBe(pkg.pairMapSha256);
      expect(readFileSync(pkg.pairMapSha256Path, "utf8").trim()).toBe(`${pkg.pairMapSha256}  pair-map.json`);

      // Verify all 10 scenes covered uniquely with balanced randomized A/B sides
      const pairMap = JSON.parse(mapBytes.toString("utf8"));
      const mappedScenes = Object.values(pairMap.pairs).map((p: any) => p.sceneId).sort();
      expect(mappedScenes).toEqual([...SCENE_IDS].sort());
      const aArms = Object.values(pairMap.pairs).map((p: any) => p.optionA);
      expect(aArms.filter((a) => a === "aura")).toHaveLength(5);
      expect(aArms.filter((a) => a === "three")).toHaveLength(5);

      // Verify zero label leakage inside respondent-bundle/
      expect(() => assertRespondentBundleBlind(pkg.respondentBundleDir, CANDIDATE)).not.toThrow();
      const questionnaireText = readFileSync(join(pkg.respondentBundleDir, "questionnaire.json"), "utf8");
      expect(questionnaireText).not.toMatch(/aura|three|r187|B01|B10/i);
      expect(questionnaireText).not.toContain(CANDIDATE);

      // Verify 40 media files copied (10 pairs × 4 files)
      const mediaDirs = readdirSync(join(pkg.respondentBundleDir, "media"));
      expect(mediaDirs).toHaveLength(10);
      for (const pairId of mediaDirs) {
        const files = readdirSync(join(pkg.respondentBundleDir, "media", pairId)).sort();
        expect(files).toEqual(["option-A-clip.mp4", "option-A-still.png", "option-B-clip.mp4", "option-B-still.png"]);
        for (const f of files) {
          expect(statSync(join(pkg.respondentBundleDir, "media", pairId, f)).size).toBeGreaterThan(0);
        }
      }

      // Missing clip must fail loudly
      rmSync(join(visualDir, "B10", "three", "clip.mp4"));
      expect(() =>
        packageBlindSurvey({ candidate: CANDIDATE, visualDir, outDir: join(dir, "bad-pkg"), seed: 1 })
      ).toThrow(/B10\/three clip/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("unblinds real CSV ballots via sealed pair-map, matches ambition.mjs clustered bootstrap + Holm 0.05 bit-for-bit, and binds raw SHA-256", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-w9-score-pass-"));
    try {
      const evidenceRoot = join(dir, "evidence");
      const visualDir = join(evidenceRoot, CANDIDATE, "visual");
      const pkgDir = join(dir, "pkg");
      writeVisualFixtureTree(visualDir);

      const pkg = packageBlindSurvey({ candidate: CANDIDATE, visualDir, outDir: pkgDir, seed: 9001 });
      const pairMap = JSON.parse(readFileSync(pkg.pairMapPath, "utf8"));

      // Build anonymized blind Prolific-style CSV:
      // 110 valid unique human participants across all 10 scenes:
      // - 9 scenes (B01-B09) strongly prefer Aura (~78%)
      // - 1 scene (B10) slightly prefers Aura (58%, >= 50% floor, < 65% win threshold) -> 9/10 wins -> PASS!
      // Plus 2 excluded rows (REJECTED status + failed attention check) to verify exclusions.json.
      const csvLines = ["participant_id,pair_id,choice,status,attention_passed"];
      for (const [pairId, info] of Object.entries<any>(pairMap.pairs)) {
        const auraChoice = info.optionA === "aura" ? "A" : "B";
        const threeChoice = info.optionA === "three" ? "A" : "B";
        const isSoftScene = info.sceneId === "B10";
        for (let p = 0; p < 110; p += 1) {
          let choice: string;
          if (isSoftScene) {
            choice = p < 58 ? auraChoice : p < 70 ? "Tie" : threeChoice; // (58 + 6)/110 = 58.18%
          } else {
            choice = p < 82 ? auraChoice : p < 92 ? "Tie" : threeChoice; // (82 + 5)/110 = 79.09%
          }
          csvLines.push(`anon_p_${String(p).padStart(4, "0")},${pairId},${choice},APPROVED,true`);
        }
      }
      csvLines.push("anon_excluded_01,pair-01,A,REJECTED,true");
      csvLines.push("anon_excluded_02,pair-01,B,APPROVED,false");

      const csvPath = join(dir, "prolific-export.csv");
      writeFileSync(csvPath, csvLines.join("\n") + "\n", "utf8");
      const expectedRawSha = sha256(readFileSync(csvPath));

      const scored = scoreBlindSurvey({
        candidate: CANDIDATE,
        comparatorSha: COMPARATOR_SHA,
        evidenceRoot,
        responsesPath: csvPath,
        pairMapPath: pkg.pairMapPath,
        devices: ["prolific-human-panel"]
      });

      expect(scored.status).toBe("PASS");
      expect(scored.rawExportSha256).toBe(expectedRawSha);
      expect(scored.pairMapSha256).toBe(pkg.pairMapSha256);
      expect(scored.stats.wins).toBe(9);
      expect(scored.stats.minSceneN).toBe(110);
      expect(scored.stats.uniqueParticipants).toBe(110);
      expect(scored.exclusions.excludedRows).toBe(2);
      expect(scored.exclusions.byReason).toEqual({ status: 1, attentionCheck: 1 });

      // Cross-check bit-for-bit against tools/bench-vs-threejs/ambition.mjs:evaluateAmbition()
      const amb = evaluateAmbition({
        candidate: CANDIDATE,
        evidence: { W9: scored.entry },
        evidenceRoot
      });
      const w9Row = amb.rows.find((r: any) => r.id === "W9");
      expect(w9Row?.status).toBe("PASS");
      expect(w9Row?.measured.wins).toBe(scored.stats.wins);
      for (let i = 0; i < SCENE_IDS.length; i += 1) {
        expect(scored.stats.rows[i].preference).toBeCloseTo(w9Row.measured.rows[i].preference, 12);
        expect(scored.stats.rows[i].lower).toBeCloseTo(w9Row.measured.rows[i].lower, 12);
        expect(scored.stats.rows[i].holmP).toBeCloseTo(w9Row.measured.rows[i].holmP, 12);
        expect(scored.stats.rows[i].win).toBe(w9Row.measured.rows[i].win);
        expect(scored.stats.rows[i].ci95[0]).toBeLessThanOrEqual(scored.stats.rows[i].preference);
        expect(scored.stats.rows[i].ci95[1]).toBeGreaterThanOrEqual(scored.stats.rows[i].preference);
      }

      // Raw anonymized export SHA-256 is bound inside evidence/vs-threejs/<candidate>/W9/
      const persistedW9 = JSON.parse(readFileSync(join(evidenceRoot, CANDIDATE, "W9", "W9.json"), "utf8"));
      expect(persistedW9.W9.data.rawExportSha256).toBe(expectedRawSha);
      expect(
        persistedW9.W9.artifacts.some((a: any) => a.path === "W9/raw-responses.csv" && a.sha256 === expectedRawSha)
      ).toBe(true);

      // Tampering with sealed pair-map.sha256 must fail loudly
      writeFileSync(pkg.pairMapSha256Path, `${"0".repeat(64)}  pair-map.json\n`);
      expect(() =>
        scoreBlindSurvey({
          candidate: CANDIDATE,
          comparatorSha: COMPARATOR_SHA,
          evidenceRoot,
          responsesPath: csvPath,
          pairMapPath: pkg.pairMapPath
        })
      ).toThrow(/pair-map\.sha256 mismatch/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it("rejects < 100 judgments/scene, duplicate votes, raw email PII, and reports honest FAIL when thresholds are missed", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-w9-edge-"));
    try {
      const evidenceRoot = join(dir, "evidence");

      // 1. Reject < 100 judgments on B10
      const underSampled: Record<string, Array<{ participant: string; choice: string }>> = Object.fromEntries(
        SCENE_IDS.map((id: string) => [
          id,
          Array.from({ length: id === "B10" ? 99 : 100 }, (_, i) => ({ participant: `p-${i}`, choice: "aura" }))
        ])
      );
      expect(() => evaluatePreferenceStatistics(underSampled)).toThrow(/B10: 99\/100/);

      // CLI exits 2 on < 100 judgments
      const underPath = join(dir, "under.json");
      writeFileSync(
        underPath,
        JSON.stringify({
          blinded: true,
          randomized: true,
          equalBudgets: true,
          defaults: true,
          stillsAndClips: true,
          votes: underSampled
        })
      );
      const cliUnder = spawnSync(
        "node",
        [W9_SURVEY_BIN, "--score", "--candidate", CANDIDATE, "--evidence-root", evidenceRoot, "--responses", underPath],
        { encoding: "utf8" }
      );
      expect(cliUnder.status).toBe(2);
      expect(cliUnder.stderr).toMatch(/99\/100/);

      // 2. Reject raw email PII
      const piiPath = join(dir, "pii.csv");
      writeFileSync(piiPath, "participant_id,scene_id,choice\nalice@example.com,B01,aura\n");
      expect(() =>
        scoreBlindSurvey({ candidate: CANDIDATE, comparatorSha: COMPARATOR_SHA, evidenceRoot, responsesPath: piiPath })
      ).toThrow(/email PII/i);

      // 3. Reject duplicate participant vote on same scene
      const dupPath = join(dir, "dup.csv");
      writeFileSync(dupPath, "participant_id,scene_id,choice\np-1,B01,aura\np-1,B01,three\n");
      expect(() =>
        scoreBlindSurvey({ candidate: CANDIDATE, comparatorSha: COMPARATOR_SHA, evidenceRoot, responsesPath: dupPath })
      ).toThrow(/Duplicate judgment/i);

      // 4. Honest FAIL when only 7/10 scenes reach >= 65%
      const sevenWinsPath = join(dir, "seven-wins.json");
      writeFileSync(
        sevenWinsPath,
        JSON.stringify({
          blinded: true,
          randomized: true,
          equalBudgets: true,
          defaults: true,
          stillsAndClips: true,
          votes: Object.fromEntries(
            SCENE_IDS.map((id: string, idx: number) => [
              id,
              Array.from({ length: 100 }, (_, i) => ({
                participant: `p-${i}`,
                choice: idx < 7 ? (i < 80 ? "aura" : "three") : i < 55 ? "aura" : "three"
              }))
            ])
          )
        })
      );
      const sevenRes = scoreBlindSurvey({
        candidate: CANDIDATE,
        comparatorSha: COMPARATOR_SHA,
        evidenceRoot,
        responsesPath: sevenWinsPath
      });
      expect(sevenRes.status).toBe("FAIL");
      expect(sevenRes.stats.wins).toBe(7);
      expect(evaluateAmbition({ candidate: CANDIDATE, evidence: { W9: sevenRes.entry }, evidenceRoot }).rows.find((r: any) => r.id === "W9").status).toBe("FAIL");

      // 5. Honest FAIL when 9/10 scenes win (>= 65%) but 1 scene drops below 50% floor (48%)
      const floorFailPath = join(dir, "floor-fail.json");
      writeFileSync(
        floorFailPath,
        JSON.stringify({
          blinded: true,
          randomized: true,
          equalBudgets: true,
          defaults: true,
          stillsAndClips: true,
          votes: Object.fromEntries(
            SCENE_IDS.map((id: string) => [
              id,
              Array.from({ length: 100 }, (_, i) => ({
                participant: `p-${i}`,
                choice: id === "B10" ? (i < 48 ? "aura" : "three") : i < 82 ? "aura" : "three"
              }))
            ])
          )
        })
      );
      const cliFail = spawnSync(
        "node",
        [W9_SURVEY_BIN, "--score", "--candidate", CANDIDATE, "--evidence-root", evidenceRoot, "--responses", floorFailPath],
        { encoding: "utf8" }
      );
      expect(cliFail.status).toBe(1);
      const parsedFail = JSON.parse(cliFail.stdout);
      expect(parsedFail.status).toBe("FAIL");
      expect(parsedFail.wins).toBe(9);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
