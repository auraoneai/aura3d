#!/usr/bin/env node
/**
 * WP-10 — Physical 8-device hardware matrix orchestrator & W12 cross-device ΔE spread collector.
 *
 * Conforms byte-for-byte to:
 *   - `tools/bench-vs-threejs/production.mjs:41-51` (`devices[8]`)
 *   - `tools/bench-vs-threejs/production-evidence.mjs:41-64` (`verifiedProduction`)
 *   - `tools/bench-vs-threejs/production-targets.json`
 *   - `tools/bench-vs-threejs/ambition.mjs:266-291` (`W12` cross-device ΔE spread)
 *   - `tools/receipts/check.mjs` (optional XR pixel receipt verification)
 *
 * Strictly rejects any software/SwiftShader/llvmpipe/emulated adapter
 * (`classifyRenderer(row.renderer) !== "gpu"` or `physical !== true`).
 * Never fabricates hardware results or prints secret values.
 *
 * Usage:
 *   node tools/bench-vs-threejs/harness/run-device-matrix.mjs \
 *     --candidate <40-hex-sha> \
 *     --evidence-root <dir> \
 *     --lockfile-sha <64-hex-sha> \
 *     --tarball-set-sha <64-hex-sha> \
 *     [--cell-dir <dir>] [--cell <name>=<file> ...] \
 *     [--dispatch none|auto|<cell1,cell2>] [--audit-providers] \
 *     [--allow-partial] [--strict-cell-signatures] [--out <path>]
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { arch as osArch, homedir as osHomedir, platform as osPlatform } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { evaluateAmbition } from "../ambition.mjs";
import { productionTargets } from "../production.mjs";
import { classifyRenderer, THREE_R187_VERSION } from "../shared/arms.mjs";
import { ALL_SCENES } from "./tally.mjs";
import { validateReceipt } from "../../receipts/check.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const limits = JSON.parse(readFileSync(new URL("../production-targets.json", import.meta.url), "utf8"));
const manifestBytes = readFileSync(new URL("../visual/manifest.json", import.meta.url));
const manifest = JSON.parse(manifestBytes);
export const MANIFEST_SHA256 = createHash("sha256").update(manifestBytes).digest("hex");

export const THREE_R187_COMMIT = "7e89746a687bb88271253698fa108b1dd59825d0";
export const HARDWARE_CELLS = Object.freeze([...limits.hardware]);
export const REQUIRED_SCENES = Object.freeze([...ALL_SCENES]);

const HEX40 = /^[a-f0-9]{40}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const UNKNOWN_VALUE = /^(?:unknown|unavailable|none|n\/a)$/i;
const EMULATED_RENDERER = /swiftshader|llvmpipe|lavapipe|software|softpipe|microsoft basic render|subzero|emulator|virtualbox|qemu|vmware|parallels|mesa\s+offscreen|null\s+adapter|mock/i;

const CELL_SIGNATURE_HINTS = Object.freeze({
  "apple-silicon": { renderer: /Apple/i, os: /macOS|Darwin/i },
  "windows-integrated": { renderer: /Intel|AMD|Radeon|UHD|Iris|Vega/i, os: /Windows/i },
  "windows-discrete": { renderer: /NVIDIA|GeForce|RTX|GTX|Tesla|Quadro|A10|L4|T4|Radeon|RX|Arc/i, os: /Windows/i },
  "android-adreno": { renderer: /Adreno/i, os: /Android/i },
  "android-mali": { renderer: /Mali|Immortalis/i, os: /Android/i },
  "iphone-safari": { browser: /Safari/i, os: /iOS|iPhone/i },
  "ipad-safari": { browser: /Safari/i, os: /iPadOS|iPad|iOS/i },
  "xr-headset": { os: /Quest|Horizon|visionOS|Vision|Android|XR|Pico|Oculus/i }
});

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const isKnown = (value) => typeof value === "string" && value.trim().length > 0 && !UNKNOWN_VALUE.test(value.trim());

/** Strict physical hardware renderer check: rejects SwiftShader, llvmpipe, WARP, emulators, and unknown strings. */
export function isPhysicalHardwareRenderer(renderer) {
  return isKnown(renderer) && classifyRenderer(renderer) === "gpu" && !EMULATED_RENDERER.test(renderer);
}

/** Write a canonical content-addressed JSON record to `<productionDir>/<sha256>` and return its hex digest. */
export function writeContentAddressedRecord(productionDir, record) {
  const json = JSON.stringify(record);
  const hash = sha256(json);
  mkdirSync(productionDir, { recursive: true });
  writeFileSync(resolve(productionDir, hash), json, "utf8");
  return hash;
}

function defaultExec(cmd, args, timeout = 8000) {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout });
  return {
    ok: !res.error && res.status === 0,
    status: res.status ?? -1,
    stdout: (res.stdout ?? "").trim(),
    stderr: (res.stderr ?? "").trim()
  };
}

function parseJsonSafe(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Read-only audit of local & external physical hardware providers.
 * Returns strictly sanitized booleans/quotas/metadata — NEVER reads or returns credential values.
 */
export function detectProviderReadiness({
  env = process.env,
  homeDir = osHomedir(),
  hostPlatform = osPlatform(),
  hostArch = osArch(),
  execCommand = defaultExec,
  checkExternalClis = true
} = {}) {
  const hasAnyEnv = (keys) => keys.some((k) => typeof env[k] === "string" && env[k].trim().length > 0);
  const hasAllEnv = (keys) => keys.every((k) => typeof env[k] === "string" && env[k].trim().length > 0);

  // 1. Local Apple Silicon Metal host
  let localGpuModel = null;
  const isAppleSilicon = hostPlatform === "darwin" && hostArch === "arm64";
  if (isAppleSilicon && checkExternalClis) {
    const sp = execCommand("system_profiler", ["SPDisplaysDataType"]);
    if (sp.ok) {
      const m = sp.stdout.match(/Chipset Model:\s*(.+)/i);
      if (m) localGpuModel = m[1].trim();
    }
  }

  // 2. Daytona CLI (read-only regions / snapshots / usage)
  const daytona = {
    installed: false,
    regions: [],
    linuxGpuSnapshots: [],
    linuxGpuQuota: 0,
    earthGpuAvailable: false,
    windowsSnapshots: [],
    windowsCpuQuota: 0,
    windowsGpuQuota: 0,
    macSnapshots: []
  };
  if (checkExternalClis) {
    const whichDaytona = execCommand("which", ["daytona"]);
    if (whichDaytona.ok) {
      daytona.installed = true;
      const reg = parseJsonSafe(execCommand("daytona", ["regions"]).stdout);
      if (Array.isArray(reg)) daytona.regions = reg.map((r) => r.name ?? r.id).filter(Boolean);
      const snaps = parseJsonSafe(execCommand("daytona", ["snapshots"]).stdout);
      const items = Array.isArray(snaps?.items) ? snaps.items : [];
      for (const item of items) {
        if (item.gpu > 0 && item.sandboxClass !== "windows") daytona.linuxGpuSnapshots.push(item.name);
        if (item.sandboxClass === "windows") daytona.windowsSnapshots.push({ name: item.name, gpu: item.gpu ?? 0, regions: item.regionIds ?? [] });
        if (/mac|darwin/i.test(String(item.sandboxClass ?? "")) || /mac|darwin/i.test(String(item.name ?? ""))) daytona.macSnapshots.push(item.name);
      }
      const usage = parseJsonSafe(execCommand("daytona", ["usage"]).stdout);
      for (const ru of usage?.regionUsage ?? []) {
        if (ru.sandboxClass === "windows") {
          daytona.windowsCpuQuota += Number(ru.totalCpuQuota ?? 0);
          daytona.windowsGpuQuota += Number(ru.totalGpuQuota ?? 0);
        } else {
          daytona.linuxGpuQuota += Number(ru.totalGpuQuota ?? 0);
        }
      }
      daytona.earthGpuAvailable = daytona.linuxGpuQuota > 0 && daytona.linuxGpuSnapshots.length > 0;
    }
  }

  // 3. Azure (`az-auraone-gurbaksh`)
  const azure = { available: false, state: null, subscriptionName: null };
  if (checkExternalClis) {
    const az = execCommand("az-auraone-gurbaksh", ["account", "show", "--query", "{name:name,state:state}", "-o", "json"]);
    if (az.ok) {
      const parsed = parseJsonSafe(az.stdout);
      azure.available = parsed?.state === "Enabled";
      azure.state = parsed?.state ?? null;
      azure.subscriptionName = parsed?.name ?? null;
    }
  }

  // 4. GCP (`gcloud-credits`)
  const gcp = { available: false, project: null };
  if (checkExternalClis) {
    const gc = execCommand("gcloud-credits", ["config", "list", "--format=json"]);
    if (gc.ok) {
      const parsed = parseJsonSafe(gc.stdout);
      const proj = parsed?.core?.project ?? null;
      gcp.available = Boolean(proj);
      gcp.project = proj;
    }
  }

  // 5. External real-device clouds & human survey platforms (boolean presence ONLY)
  const browserstack = {
    credentialsPresent:
      hasAllEnv(["BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY"]) ||
      hasAllEnv(["BROWSERSTACK_USER", "BROWSERSTACK_KEY"]) ||
      existsSync(join(homeDir, ".browserstack"))
  };
  const sauceLabs = {
    credentialsPresent: hasAllEnv(["SAUCE_USERNAME", "SAUCE_ACCESS_KEY"])
  };
  const lambdaTest = {
    credentialsPresent:
      hasAllEnv(["LT_USERNAME", "LT_ACCESS_KEY"]) ||
      hasAllEnv(["LAMBDATEST_USERNAME", "LAMBDATEST_ACCESS_KEY"])
  };
  const awsDeviceFarm = {
    awsConfigPresent: hasAnyEnv(["AWS_ACCESS_KEY_ID", "AWS_PROFILE"]) || existsSync(join(homeDir, ".aws", "credentials")),
    projectArnConfigured: hasAnyEnv(["AWS_DEVICE_FARM_PROJECT_ARN"]),
    accessible: false
  };
  if (checkExternalClis && awsDeviceFarm.awsConfigPresent) {
    const df = execCommand("aws", ["devicefarm", "list-projects", "--region", "us-west-2", "--output", "json"]);
    awsDeviceFarm.accessible = df.ok;
  }

  const prolific = {
    credentialsPresent:
      hasAnyEnv(["PROLIFIC_API_TOKEN", "PROLIFIC_API_KEY", "PROLIFIC_TOKEN"]) ||
      existsSync(join(homeDir, ".config", "prolific"))
  };
  const respondent = {
    credentialsPresent:
      hasAnyEnv(["RESPONDENT_API_KEY", "RESPONDENT_API_TOKEN", "RESPONDENT_TOKEN"]) ||
      existsSync(join(homeDir, ".config", "respondent"))
  };

  const xrHeadset = {
    captureConfigured: hasAnyEnv(["AURA3D_XR_CAPTURE_JSON", "AURA3D_XR_DEVICE_SERIAL"]),
    available: false
  };
  if (checkExternalClis) {
    const adb = execCommand("adb", ["devices"]);
    if (adb.ok && /\bdevice\b/.test(adb.stdout.split("\n").slice(1).join("\n"))) {
      xrHeadset.available = true;
    }
  }

  const realMobileCloudReady =
    browserstack.credentialsPresent || sauceLabs.credentialsPresent || lambdaTest.credentialsPresent || awsDeviceFarm.accessible;

  const cellReadiness = {
    "apple-silicon": {
      ready: isAppleSilicon,
      provider: isAppleSilicon ? "local-apple-silicon-metal" : "none",
      note: isAppleSilicon
        ? `Local physical host (${localGpuModel ?? "Apple Silicon arm64"}) ready for Metal WebGL2/WebGPU`
        : "Requires physical Apple Silicon macOS host"
    },
    "windows-integrated": {
      ready: false,
      provider: "dedicated-windows-igpu-host",
      note: "Daytona Windows snapshots have gpu=0; requires physical Intel/AMD iGPU Windows host or BrowserStack desktop"
    },
    "windows-discrete": {
      ready: azure.available || gcp.available,
      provider: azure.available ? "azure-windows-gpu-vm" : gcp.available ? "gcp-windows-gpu-vm" : "none",
      note: azure.available || gcp.available
        ? "Cloud Windows discrete GPU VM available via az-auraone-gurbaksh / gcloud-credits (ephemeral provision on demand)"
        : "Requires physical NVIDIA/AMD discrete GPU Windows host or cloud Windows GPU VM"
    },
    "android-adreno": {
      ready: realMobileCloudReady,
      provider: browserstack.credentialsPresent ? "browserstack" : awsDeviceFarm.accessible ? "aws-device-farm" : "none",
      note: realMobileCloudReady
        ? "Real mobile device cloud credentials configured"
        : "Missing BrowserStack/SauceLabs/LambdaTest/AWS Device Farm access for physical Qualcomm Adreno Android device"
    },
    "android-mali": {
      ready: realMobileCloudReady,
      provider: browserstack.credentialsPresent ? "browserstack" : awsDeviceFarm.accessible ? "aws-device-farm" : "none",
      note: realMobileCloudReady
        ? "Real mobile device cloud credentials configured"
        : "Missing BrowserStack/SauceLabs/LambdaTest/AWS Device Farm access for physical ARM Mali Android device"
    },
    "iphone-safari": {
      ready: realMobileCloudReady,
      provider: browserstack.credentialsPresent ? "browserstack" : awsDeviceFarm.accessible ? "aws-device-farm" : "none",
      note: realMobileCloudReady
        ? "Real mobile device cloud credentials configured"
        : "Missing BrowserStack/SauceLabs/LambdaTest/AWS Device Farm access for physical iPhone Safari"
    },
    "ipad-safari": {
      ready: realMobileCloudReady,
      provider: browserstack.credentialsPresent ? "browserstack" : awsDeviceFarm.accessible ? "aws-device-farm" : "none",
      note: realMobileCloudReady
        ? "Real mobile device cloud credentials configured"
        : "Missing BrowserStack/SauceLabs/LambdaTest/AWS Device Farm access for physical iPad Safari"
    },
    "xr-headset": {
      ready: xrHeadset.available || xrHeadset.captureConfigured,
      provider: xrHeadset.available ? "adb-xr-headset" : xrHeadset.captureConfigured ? "xr-capture-input" : "none",
      note: xrHeadset.available
        ? "Physical ADB XR headset connected"
        : "Requires physical Meta Quest 3 / Apple Vision Pro running immersive-vr 2-eye stereo session"
    }
  };

  return {
    localAppleSilicon: { available: isAppleSilicon, platform: hostPlatform, arch: hostArch, gpuModel: localGpuModel },
    daytona,
    azure,
    gcp,
    browserstack,
    sauceLabs,
    lambdaTest,
    awsDeviceFarm,
    prolific,
    respondent,
    xrHeadset,
    cellReadiness
  };
}

/**
 * Validate a single hardware cell capture strictly against `production.mjs` + physical-hardware invariants.
 * Rejects software/SwiftShader/llvmpipe/emulated adapters and incomplete fields.
 */
export function validateHardwareCellCapture(
  cellName,
  raw,
  { candidate, strictCellSignatures = false, repoRoot = REPO_ROOT } = {}
) {
  const errors = [];
  const warnings = [];

  if (!HARDWARE_CELLS.includes(cellName)) {
    return {
      cell: cellName,
      status: "FAIL",
      errors: [`Unknown hardware cell "${String(cellName)}"; expected one of ${HARDWARE_CELLS.join(", ")}`],
      warnings,
      measurement: null,
      capabilityProbe: null,
      w12: null,
      xrReceipt: null
    };
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      cell: cellName,
      status: "FAIL",
      errors: ["Cell capture must be a JSON object"],
      warnings,
      measurement: null,
      capabilityProbe: null,
      w12: null,
      xrReceipt: null
    };
  }

  if (raw.cell !== undefined && raw.cell !== cellName) {
    errors.push(`Cell field mismatch: expected "${cellName}", got "${String(raw.cell)}"`);
  }
  if (candidate && raw.candidate !== undefined && raw.candidate !== candidate) {
    errors.push(`Candidate SHA mismatch: expected "${candidate}", got "${String(raw.candidate)}"`);
  }
  if (raw.physical !== true) {
    errors.push(`Cell "${cellName}" must set physical: true (got ${JSON.stringify(raw.physical)})`);
  }

  const rendererKind = classifyRenderer(raw.renderer);
  if (!isKnown(raw.renderer)) {
    errors.push("Missing or unknown renderer string");
  } else if (rendererKind !== "gpu" || EMULATED_RENDERER.test(raw.renderer)) {
    errors.push(`Rejected software/emulated renderer (${rendererKind}): "${raw.renderer}"`);
  }

  for (const field of ["os", "driver", "browser", "thermalState"]) {
    if (!isKnown(raw[field])) {
      errors.push(`Missing or unknown required metadata field "${field}"`);
    }
  }

  const hint = CELL_SIGNATURE_HINTS[cellName];
  if (hint) {
    for (const [field, pattern] of Object.entries(hint)) {
      if (isKnown(raw[field]) && !pattern.test(raw[field])) {
        const msg = `Cell "${cellName}" ${field} "${raw[field]}" does not match expected hardware signature ${pattern}`;
        if (strictCellSignatures) errors.push(msg);
        else warnings.push(msg);
      }
    }
  }

  let measurement = null;
  let capabilityProbe = null;
  let xrReceipt = null;

  if (cellName === "xr-headset") {
    if (raw.session !== "immersive-vr") {
      errors.push(`xr-headset requires session: "immersive-vr" (got ${JSON.stringify(raw.session)})`);
    }
    if (raw.trackedEyes !== 2) {
      errors.push(`xr-headset requires trackedEyes: 2 (got ${JSON.stringify(raw.trackedEyes)})`);
    }
    if (raw.passed !== true) {
      errors.push(`xr-headset requires passed: true (got ${JSON.stringify(raw.passed)})`);
    }
    if (raw.receipt !== undefined) {
      const receiptProblems = validateReceipt(raw.receipt, { repoRoot, slug: "xr" });
      if (classifyRenderer(raw.receipt?.renderer) !== "gpu") {
        receiptProblems.push(`XR receipt renderer must be a physical GPU, got "${String(raw.receipt?.renderer ?? "")}"`);
      }
      if (receiptProblems.length > 0) {
        errors.push(`Invalid XR pixel receipt: ${receiptProblems.join("; ")}`);
      } else {
        xrReceipt = raw.receipt;
      }
    }
    if (errors.length === 0) {
      measurement = {
        cell: "xr-headset",
        candidate: candidate ?? raw.candidate,
        physical: true,
        renderer: raw.renderer.trim(),
        os: raw.os.trim(),
        driver: raw.driver.trim(),
        browser: raw.browser.trim(),
        thermalState: raw.thermalState.trim(),
        session: "immersive-vr",
        trackedEyes: 2,
        passed: true
      };
    }
  } else {
    // Non-XR cell: WebGL2 all 6 scenes pass, plus either WebGPU all 6 pass or signed capability probe.
    const webgl2 = raw.webgl2;
    if (!webgl2 || typeof webgl2 !== "object") {
      errors.push("Missing webgl2 per-scene results object");
    } else {
      for (const scene of ALL_SCENES) {
        if (webgl2[scene] !== "pass") {
          errors.push(`webgl2 scene "${scene}" did not pass (got ${JSON.stringify(webgl2[scene])})`);
        }
      }
    }

    if (typeof raw.webgpuAvailable !== "boolean") {
      errors.push(`Missing boolean field "webgpuAvailable"`);
    } else if (raw.webgpuAvailable === true) {
      const webgpu = raw.webgpu;
      if (!webgpu || typeof webgpu !== "object") {
        errors.push("webgpuAvailable is true but webgpu per-scene results object is missing");
      } else {
        for (const scene of ALL_SCENES) {
          if (webgpu[scene] !== "pass") {
            errors.push(`webgpu scene "${scene}" did not pass (got ${JSON.stringify(webgpu[scene])})`);
          }
        }
      }
    } else {
      if (!isKnown(raw.reason)) {
        errors.push('webgpuAvailable is false: missing non-empty known "reason"');
      }
      const hasProbeObj = raw.capabilityProbe && typeof raw.capabilityProbe === "object" && !Array.isArray(raw.capabilityProbe);
      const hasProbeDigest = HEX64.test(raw.capabilityProbeSha256 ?? "");
      if (!hasProbeObj && !hasProbeDigest) {
        errors.push("webgpuAvailable is false: requires capabilityProbe object or content-addressed capabilityProbeSha256");
      } else if (hasProbeObj) {
        capabilityProbe = JSON.parse(JSON.stringify(raw.capabilityProbe));
      }
    }

    if (errors.length === 0) {
      measurement = {
        cell: cellName,
        candidate: candidate ?? raw.candidate,
        physical: true,
        renderer: raw.renderer.trim(),
        os: raw.os.trim(),
        driver: raw.driver.trim(),
        browser: raw.browser.trim(),
        thermalState: raw.thermalState.trim(),
        webgl2: Object.fromEntries(ALL_SCENES.map((s) => [s, webgl2[s]])),
        webgpuAvailable: raw.webgpuAvailable,
        ...(raw.webgpuAvailable === true
          ? { webgpu: Object.fromEntries(ALL_SCENES.map((s) => [s, raw.webgpu[s]])) }
          : {
              reason: raw.reason.trim(),
              ...(HEX64.test(raw.capabilityProbeSha256 ?? "") ? { capabilityProbeSha256: raw.capabilityProbeSha256 } : {})
            })
      };
    }
  }

  return {
    cell: cellName,
    status: errors.length === 0 ? "PASS" : "FAIL",
    errors,
    warnings,
    measurement,
    capabilityProbe,
    w12: raw.w12 && typeof raw.w12 === "object" ? raw.w12 : null,
    xrReceipt
  };
}

/**
 * Emit content-addressed `<evidenceRoot>/<candidate>/production/<sha256>` records
 * for every validated physical cell, matching `production-evidence.mjs:verifiedProduction()`.
 */
export function writeHardwareProductionEvidence({
  candidate,
  comparator = THREE_R187_VERSION,
  lockfileSha256,
  tarballSetSha256,
  evidenceRoot,
  validatedCells
}) {
  if (!HEX40.test(candidate ?? "")) throw new Error(`Invalid candidate SHA: ${String(candidate)}`);
  if (comparator !== THREE_R187_VERSION) throw new Error(`Invalid comparator version: ${String(comparator)}`);
  if (!HEX64.test(lockfileSha256 ?? "")) throw new Error(`Invalid lockfileSha256: ${String(lockfileSha256)}`);
  if (!HEX64.test(tarballSetSha256 ?? "")) throw new Error(`Invalid tarballSetSha256: ${String(tarballSetSha256)}`);
  if (!evidenceRoot) throw new Error("evidenceRoot is required");

  const identity = { candidate, comparator, tarballSetSha256, lockfileSha256 };
  const productionDir = resolve(evidenceRoot, candidate, "production");
  mkdirSync(productionDir, { recursive: true });

  const writtenFiles = [];
  const hardware = [];

  for (const item of validatedCells) {
    if (item.status !== "PASS" || !item.measurement) continue;
    const measurement = JSON.parse(JSON.stringify(item.measurement));
    measurement.candidate = candidate;

    if (measurement.webgpuAvailable === false) {
      if (item.capabilityProbe) {
        const capRecord = {
          identity,
          key: `${measurement.cell}/capability`,
          probe: item.capabilityProbe
        };
        const capSha = writeContentAddressedRecord(productionDir, capRecord);
        writtenFiles.push(resolve(productionDir, capSha));
        measurement.capabilityProbeSha256 = capSha;
      } else {
        const capSha = measurement.capabilityProbeSha256;
        const capPath = resolve(productionDir, capSha ?? "");
        if (!HEX64.test(capSha ?? "") || !existsSync(capPath)) {
          throw new Error(`Cell "${measurement.cell}" references missing capabilityProbeSha256 ${String(capSha)}`);
        }
        const bytes = readFileSync(capPath);
        if (sha256(bytes) !== capSha) {
          throw new Error(`Cell "${measurement.cell}" capabilityProbeSha256 content digest mismatch`);
        }
        const parsed = JSON.parse(bytes.toString("utf8"));
        if (!isDeepStrictEqual(parsed.identity, identity) || parsed.key !== `${measurement.cell}/capability`) {
          throw new Error(`Cell "${measurement.cell}" capabilityProbeSha256 belongs to a foreign identity or key`);
        }
      }
    }

    const rawRecord = {
      identity,
      key: measurement.cell,
      measurement
    };
    const rawSha256 = writeContentAddressedRecord(productionDir, rawRecord);
    writtenFiles.push(resolve(productionDir, rawSha256));
    hardware.push({ ...measurement, rawSha256 });
  }

  return { identity, productionDir, hardware, writtenFiles };
}

function bootstrapMedianInterval(values, seedInit = manifest.seed) {
  if (!values.length) return [0, 0];
  if (values.length === 1) return [values[0], values[0]];
  let state = seedInit >>> 0;
  const draws = new Float64Array(10000);
  const sample = new Array(values.length);
  const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  for (let b = 0; b < draws.length; b += 1) {
    for (let i = 0; i < values.length; i += 1) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      sample[i] = values[Math.floor((state / 4294967296) * values.length)];
    }
    draws[b] = median(sample);
  }
  draws.sort();
  return [draws[249], draws[9749]];
}

/**
 * Compute W12 cross-device locked-quality ΔE spread across >= 2 physical cells and
 * bind `<evidenceRoot>/<candidate>/W12/{measurement.json, w12-devices.json, W12.json}`
 * compatible with `ambition.mjs:evaluateAmbition()`.
 */
export function computeW12CrossDeviceSpread({
  candidate,
  comparatorSha = THREE_R187_COMMIT,
  evidenceRoot,
  validatedCells,
  runId = `w12-${randomUUID().slice(0, 8)}`
}) {
  const candidates = [];
  const skipped = [];

  for (const item of validatedCells) {
    if (item.status !== "PASS" || !item.measurement || !item.w12) continue;
    const w = item.w12;
    const deviceLabel = isKnown(w.device) ? w.device.trim() : `${item.cell} (${item.measurement.renderer})`;
    if (w.locked !== true || w.thermalAndResize !== true || w.afterWarmup !== true || w.windowFrames !== 120) {
      skipped.push(`${item.cell}: requires locked=true, thermalAndResize=true, afterWarmup=true, windowFrames=120`);
      continue;
    }
    let complete = true;
    for (const { id, masks } of manifest.scenes) {
      const s = w.scenes?.[id];
      if (
        !s ||
        typeof s.absoluteGates !== "boolean" ||
        !Number.isSafeInteger(s.unreportedTierChanges) ||
        s.unreportedTierChanges < 0 ||
        !Number.isSafeInteger(s.windows) ||
        s.windows < 1 ||
        !Number.isSafeInteger(s.withinBudget) ||
        s.withinBudget < 0 ||
        s.withinBudget > s.windows ||
        !masks.every((m) => Number.isFinite(s.aura?.[m]) && s.aura[m] >= 0 && Number.isFinite(s.three?.[m]) && s.three[m] >= 0)
      ) {
        complete = false;
        skipped.push(`${item.cell}: incomplete or invalid W12 metrics for scene ${id}`);
        break;
      }
    }
    if (complete) candidates.push({ cell: item.cell, deviceLabel, w12: w });
  }

  // Deduplicate device labels cleanly while keeping distinct physical cells.
  const devices = [];
  const seenLabels = new Set();
  const normalized = [];
  for (const entry of candidates) {
    let label = entry.deviceLabel;
    if (seenLabels.has(label)) label = `${entry.cell}: ${label}`;
    seenLabels.add(label);
    devices.push(label);
    normalized.push({ ...entry, label });
  }

  if (normalized.length < 2) {
    return {
      status: "NO-DATA",
      reason: `W12 requires >= 2 physical cells with complete B01-B10 locked-quality ΔE & 120-frame traces (have ${normalized.length})`,
      devices,
      skipped,
      entry: null,
      wrapperPath: null,
      evaluation: null
    };
  }

  const scenes = {};
  const spreadRatios = [];
  const rows = [];
  let totalWindows = 0;
  let cellFailures = 0;

  for (const { id, masks } of manifest.scenes) {
    scenes[id] = {};
    let allCellsPass = true;
    for (const item of normalized) {
      const s = item.w12.scenes[id];
      const cellRecord = {
        absoluteGates: s.absoluteGates,
        unreportedTierChanges: s.unreportedTierChanges,
        windows: s.windows,
        withinBudget: s.withinBudget,
        aura: Object.fromEntries(masks.map((m) => [m, s.aura[m]])),
        three: Object.fromEntries(masks.map((m) => [m, s.three[m]]))
      };
      scenes[id][item.label] = cellRecord;
      totalWindows += s.windows;
      const cellOk = s.absoluteGates === true && s.unreportedTierChanges === 0 && s.withinBudget / s.windows >= 0.99;
      if (!cellOk) {
        allCellsPass = false;
        cellFailures += 1;
      }
    }

    const rois = masks.map((mask) => {
      const auraVals = normalized.map((item) => scenes[id][item.label].aura[mask]);
      const threeVals = normalized.map((item) => scenes[id][item.label].three[mask]);
      const auraSpread = Math.max(...auraVals) - Math.min(...auraVals);
      const threeSpread = Math.max(...threeVals) - Math.min(...threeVals);
      if (threeSpread > 0) spreadRatios.push(auraSpread / threeSpread);
      return { mask, aura: auraSpread, three: threeSpread };
    });
    const pass = allCellsPass && rois.every((r) => r.aura <= r.three);
    const win = pass && rois.every((r) => r.three > 0 && r.aura <= 0.75 * r.three);
    rows.push({ key: id, rois, pass, win });
  }

  const wins = rows.filter((r) => r.win).length;
  const pass = wins >= 8 && rows.every((r) => r.pass);

  const w12RawInput = {
    devices,
    physical: true,
    locked: true,
    thermalAndResize: true,
    windowFrames: 120,
    afterWarmup: true,
    scenes
  };

  const record = {
    gitSha: candidate,
    three: THREE_R187_VERSION,
    comparatorSha,
    manifestSha256: MANIFEST_SHA256,
    runId,
    scope: `Cross-device locked-quality ΔE spread & 120-frame p95-120 traces across ${devices.join(", ")}`,
    devices,
    samples: Math.max(1, totalWindows),
    failures: Math.min(cellFailures, Math.max(1, totalWindows)),
    interval: bootstrapMedianInterval(spreadRatios),
    ...(!pass
      ? { diagnosis: `W12 cross-device quality missed threshold: wins=${wins}/10 (need >=8), failingScenes=${rows.filter((r) => !r.pass).map((r) => r.key).join(",") || "none"}` }
      : {}),
    data: {
      physical: true,
      locked: true,
      thermalAndResize: true,
      windowFrames: 120,
      afterWarmup: true,
      scenes
    }
  };

  const candidateDir = resolve(evidenceRoot, candidate);
  const outDir = resolve(candidateDir, "W12");
  mkdirSync(outDir, { recursive: true });
  const canonicalCandidate = realpathSync(candidateDir);
  const rel = (abs) => relative(canonicalCandidate, realpathSync(abs)).replaceAll("\\", "/");

  const writeArtifact = (name, content) => {
    const abs = join(outDir, name);
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    writeFileSync(abs, bytes);
    return { path: rel(abs), sha256: sha256(bytes) };
  };

  const measurementArtifact = writeArtifact("measurement.json", JSON.stringify({ ...record, id: "W12" }));
  const rawDevicesArtifact = writeArtifact("w12-devices.json", JSON.stringify(w12RawInput, null, 2));
  const entry = { ...record, artifacts: [measurementArtifact, rawDevicesArtifact] };
  const wrapperPath = join(outDir, "W12.json");
  writeFileSync(wrapperPath, JSON.stringify({ W12: entry }, null, 2) + "\n");

  const evaluation = evaluateAmbition({
    candidate,
    evidence: { W12: entry },
    evidenceRoot
  }).rows.find((r) => r.id === "W12");

  return {
    status: evaluation.status,
    wins,
    rows,
    devices,
    skipped,
    entry,
    wrapperPath,
    evaluation
  };
}

/**
 * Orchestrate the 8-cell physical hardware matrix:
 *   1. Audits provider readiness (read-only, zero secrets printed).
 *   2. Ingests real per-cell captures from `--cell-dir`, `--cell <name>=<file>`, and/or injected/local physical dispatchers.
 *   3. Strictly rejects software/emulated adapters and missing metadata.
 *   4. Emits content-addressed `<evidenceRoot>/<candidate>/production/<sha256>` files matching `verifiedProduction()`.
 *   5. Computes `W12` cross-device ΔE spread when >= 2 physical cells provide complete B01-B10 traces.
 *   6. Reports exact per-cell status (`PASS`, `FAIL`, `MISSING_HARDWARE`) for all 8 cells.
 */
export async function runDeviceMatrix(options = {}) {
  const {
    candidate,
    comparator = THREE_R187_VERSION,
    comparatorSha = THREE_R187_COMMIT,
    lockfileSha256,
    tarballSetSha256,
    evidenceRoot = resolve(REPO_ROOT, "evidence/vs-threejs"),
    cellDir,
    cellFiles = {},
    cellInputs = {},
    dispatch = "none",
    dispatchers = {},
    strictCellSignatures = false,
    checkExternalClis = dispatch !== "none" && Boolean(dispatch),
    writeEvidence = true,
    outPath,
    repoRoot = REPO_ROOT,
    env = process.env
  } = options;

  if (!HEX40.test(candidate ?? "")) {
    throw new Error(`--candidate must be a 40-char lowercase git SHA, got ${String(candidate)}`);
  }

  for (const suppliedCell of [...Object.keys(cellFiles), ...Object.keys(cellInputs)]) {
    if (!HARDWARE_CELLS.includes(suppliedCell)) {
      throw new Error(`Unknown hardware cell "${suppliedCell}"; expected one of ${HARDWARE_CELLS.join(", ")}`);
    }
  }

  const providers = detectProviderReadiness({ env, checkExternalClis });
  const dispatchSet = new Set(
    dispatch === "none" || !dispatch
      ? []
      : dispatch === "auto"
        ? HARDWARE_CELLS
        : Array.isArray(dispatch)
          ? dispatch
          : String(dispatch).split(",").map((s) => s.trim()).filter(Boolean)
  );

  // Resolve capture source for each of the 8 required cells.
  const cellResults = [];
  const validatedForEmission = [];

  for (const cell of HARDWARE_CELLS) {
    let raw = null;
    let source = null;

    if (Object.hasOwn(cellInputs, cell) && cellInputs[cell] !== undefined) {
      raw = cellInputs[cell];
      source = "inline";
    } else if (cellFiles[cell]) {
      const file = resolve(cellFiles[cell]);
      if (!existsSync(file)) {
        cellResults.push({
          cell,
          status: "FAIL",
          provider: providers.cellReadiness[cell].provider,
          source: file,
          errors: [`Specified cell file does not exist: ${file}`],
          warnings: [],
          rawSha256: null,
          capabilityProbeSha256: null
        });
        continue;
      }
      raw = JSON.parse(readFileSync(file, "utf8"));
      source = file;
    } else if (cellDir) {
      const file = join(resolve(cellDir), `${cell}.json`);
      if (existsSync(file)) {
        raw = JSON.parse(readFileSync(file, "utf8"));
        source = file;
      }
    }

    if (raw === null && dispatchSet.has(cell)) {
      if (typeof dispatchers[cell] === "function") {
        try {
          const dispatched = await dispatchers[cell]({ cell, candidate, comparator, evidenceRoot, providers });
          if (dispatched != null) {
            raw = dispatched;
            source = `dispatcher:${cell}`;
          }
        } catch (error) {
          cellResults.push({
            cell,
            status: "FAIL",
            provider: providers.cellReadiness[cell].provider,
            source: `dispatcher:${cell}`,
            errors: [`Physical dispatcher failed: ${error instanceof Error ? error.message : String(error)}`],
            warnings: [],
            rawSha256: null,
            capabilityProbeSha256: null
          });
          continue;
        }
      }
    }

    if (raw === null) {
      const readiness = providers.cellReadiness[cell];
      cellResults.push({
        cell,
        status: "MISSING_HARDWARE",
        provider: readiness.provider,
        source: null,
        errors: [],
        warnings: [],
        reason: readiness.note,
        rawSha256: null,
        capabilityProbeSha256: null
      });
      continue;
    }

    const validated = validateHardwareCellCapture(cell, raw, { candidate, strictCellSignatures, repoRoot });
    validatedForEmission.push(validated);
    cellResults.push({
      cell,
      status: validated.status,
      provider: providers.cellReadiness[cell].provider,
      source,
      renderer: validated.measurement?.renderer ?? raw?.renderer ?? null,
      os: validated.measurement?.os ?? raw?.os ?? null,
      driver: validated.measurement?.driver ?? raw?.driver ?? null,
      browser: validated.measurement?.browser ?? raw?.browser ?? null,
      thermalState: validated.measurement?.thermalState ?? raw?.thermalState ?? null,
      webgpuAvailable: validated.measurement?.webgpuAvailable ?? null,
      errors: validated.errors,
      warnings: validated.warnings,
      rawSha256: null,
      capabilityProbeSha256: validated.measurement?.capabilityProbeSha256 ?? null
    });
  }

  let hardware = [];
  let productionDir = null;
  let writtenFiles = [];

  const hasDigests = HEX64.test(lockfileSha256 ?? "") && HEX64.test(tarballSetSha256 ?? "");
  if (writeEvidence && hasDigests && validatedForEmission.some((v) => v.status === "PASS")) {
    const byResultCell = new Map(cellResults.map((r) => [r.cell, r]));
    const readyToEmit = [];
    for (const item of validatedForEmission) {
      if (item.status !== "PASS") continue;
      try {
        const single = writeHardwareProductionEvidence({
          candidate,
          comparator,
          lockfileSha256,
          tarballSetSha256,
          evidenceRoot,
          validatedCells: [item]
        });
        productionDir = single.productionDir;
        writtenFiles.push(...single.writtenFiles);
        hardware.push(...single.hardware);
        readyToEmit.push(item);
        const row = byResultCell.get(item.cell);
        const hw = single.hardware[0];
        if (row && hw) {
          row.rawSha256 = hw.rawSha256;
          row.capabilityProbeSha256 = hw.capabilityProbeSha256 ?? null;
        }
      } catch (error) {
        item.status = "FAIL";
        item.errors.push(error instanceof Error ? error.message : String(error));
        const row = byResultCell.get(item.cell);
        if (row) {
          row.status = "FAIL";
          row.errors.push(error instanceof Error ? error.message : String(error));
        }
      }
    }
    validatedForEmission.splice(0, validatedForEmission.length, ...readyToEmit);
  } else {
    hardware = validatedForEmission
      .filter((v) => v.status === "PASS" && v.measurement)
      .map((v) => ({ ...v.measurement }));
  }

  // Cross-check against production.mjs:productionTargets("devices") directly!
  let productionDevicesTarget = null;
  if (hasDigests) {
    const syntheticProd = {
      candidate,
      comparator,
      lockfileSha256,
      tarballSetSha256,
      hardware: hardware.length > 0 ? hardware : null
    };
    productionDevicesTarget = productionTargets(candidate, syntheticProd).find((t) => t.id === "devices");
  }

  const w12 = writeEvidence
    ? computeW12CrossDeviceSpread({
        candidate,
        comparatorSha,
        evidenceRoot,
        validatedCells: validatedForEmission
      })
    : { status: "NO-DATA", reason: "writeEvidence=false", devices: [], skipped: [], entry: null, wrapperPath: null, evaluation: null };

  const passed = cellResults.filter((c) => c.status === "PASS").length;
  const failed = cellResults.filter((c) => c.status === "FAIL").length;
  const missingHardware = cellResults.filter((c) => c.status === "MISSING_HARDWARE").length;

  const report = {
    schema: "aura3d.device-matrix/1",
    candidate,
    comparator,
    comparatorSha,
    manifestSha256: MANIFEST_SHA256,
    ...(hasDigests ? { lockfileSha256, tarballSetSha256 } : {}),
    productionDir,
    writtenFiles,
    summary: {
      totalCells: HARDWARE_CELLS.length,
      passed,
      failed,
      missingHardware,
      allEightPhysicalPass: passed === HARDWARE_CELLS.length && failed === 0 && missingHardware === 0,
      productionDevicesStatus: productionDevicesTarget?.status ?? (passed === HARDWARE_CELLS.length ? "NO-DATA" : "NO-DATA"),
      w12Status: w12.status
    },
    cells: cellResults,
    hardware,
    productionDevicesTarget,
    w12,
    providers
  };

  if (outPath) {
    mkdirSync(resolve(outPath, ".."), { recursive: true });
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  return report;
}

export function parseCliArgs(argv) {
  const args = {
    candidate: undefined,
    comparator: THREE_R187_VERSION,
    comparatorSha: THREE_R187_COMMIT,
    lockfileSha256: undefined,
    tarballSetSha256: undefined,
    evidenceRoot: resolve(REPO_ROOT, "evidence/vs-threejs"),
    cellDir: undefined,
    cellFiles: {},
    dispatch: "none",
    auditProviders: false,
    probeProviders: false,
    allowPartial: false,
    strictCellSignatures: false,
    outPath: undefined,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") { args.help = true; continue; }
    if (token === "--audit-providers") { args.auditProviders = true; continue; }
    if (token === "--probe-providers") { args.probeProviders = true; continue; }
    if (token === "--allow-partial") { args.allowPartial = true; continue; }
    if (token === "--strict-cell-signatures") { args.strictCellSignatures = true; continue; }
    const eq = token.indexOf("=");
    const flag = eq >= 0 && token.startsWith("--") ? token.slice(0, eq) : token;
    const next = () => (eq >= 0 && token.startsWith("--") ? token.slice(eq + 1) : argv[++i]);
    switch (flag) {
      case "--candidate": args.candidate = next(); break;
      case "--comparator": args.comparator = next(); break;
      case "--comparator-sha": args.comparatorSha = next(); break;
      case "--lockfile-sha": args.lockfileSha256 = next(); break;
      case "--tarball-set-sha": args.tarballSetSha256 = next(); break;
      case "--evidence-root": args.evidenceRoot = resolve(next()); break;
      case "--cell-dir": args.cellDir = resolve(next()); break;
      case "--cell": {
        const pair = next();
        const sepIdx = pair?.indexOf("=") ?? -1;
        if (sepIdx <= 0) throw new Error(`--cell expects <name>=<file>, got "${String(pair)}"`);
        const cellName = pair.slice(0, sepIdx).trim();
        if (!HARDWARE_CELLS.includes(cellName)) {
          throw new Error(`Unknown hardware cell "${cellName}"; expected one of ${HARDWARE_CELLS.join(", ")}`);
        }
        args.cellFiles[cellName] = resolve(pair.slice(sepIdx + 1).trim());
        break;
      }
      case "--dispatch": args.dispatch = next(); break;
      case "--out": args.outPath = resolve(next()); break;
      default:
        throw new Error(`Unknown CLI option: ${token}`);
    }
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      "Usage: node tools/bench-vs-threejs/harness/run-device-matrix.mjs " +
      "[--audit-providers] [--candidate <40-hex>] [--evidence-root <dir>] " +
      "[--lockfile-sha <64-hex>] [--tarball-set-sha <64-hex>] " +
      "[--cell-dir <dir>] [--cell <name>=<file>] [--dispatch none|auto|<cells>] " +
      "[--allow-partial] [--strict-cell-signatures] [--out <path>]\n"
    );
    return;
  }

  if (args.auditProviders) {
    const providers = detectProviderReadiness();
    process.stdout.write(JSON.stringify(providers, null, 2) + "\n");
    return;
  }

  const candidate =
    args.candidate ??
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();

  const report = await runDeviceMatrix({
    candidate,
    comparator: args.comparator,
    comparatorSha: args.comparatorSha,
    lockfileSha256: args.lockfileSha256,
    tarballSetSha256: args.tarballSetSha256,
    evidenceRoot: args.evidenceRoot,
    cellDir: args.cellDir,
    cellFiles: args.cellFiles,
    dispatch: args.dispatch,
    checkExternalClis: args.probeProviders || args.dispatch !== "none",
    strictCellSignatures: args.strictCellSignatures,
    outPath: args.outPath
  });

  process.stdout.write(JSON.stringify(report, null, 2) + "\n");

  const ok = args.allowPartial
    ? report.summary.failed === 0
    : report.summary.allEightPhysicalPass && report.w12.status !== "FAIL";
  process.exitCode = ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  });
}
