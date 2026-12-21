import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createRigIntegrityGateReport,
  writeRigIntegrityGateReport
} from "../../../tools/animation-studio-rig-integrity-gate/index";
import {
  encodeRigFrame,
  RIG_SAMPLES_SCHEMA,
  type RigSamplesFile,
  type RigVec3
} from "../../../packages/create-aura3d/templates/animation-studio/src/rig/samples";

/**
 * LR-WP-6 acceptance: the rig-integrity gate reads the REAL `rig-samples.json` render-live writes
 * next to `plate-manifest.json`, fails on a drifting thumb chain (one link grows 24.7 → 41.9 mm),
 * passes a clean rig, and fails closed when samples are missing.
 */

const plateDir = "packages/create-aura3d/templates/animation-studio/dist/episodes/live-3d";
const summaryRel = `${plateDir}/render-live-summary.json`;
const MM = 0.001;

const BONES = ["Hips", "Spine", "RightArm", "RightForeArm", "RightHand", "RightHandThumb1", "RightHandThumb2", "RightHandThumb3", "RightHandThumb4"];
const PARENTS = [-1, 0, 1, 2, 3, 4, 5, 6, 7];

function pose(i: number, thumbLinkMm = 24.7): RigVec3[] {
  const sway = 0.05 * Math.sin(i / 3);
  const hips: RigVec3 = [sway, 0.95, 0];
  const spine: RigVec3 = [sway, 1.25, 0];
  const arm: RigVec3 = [sway + 0.18, 1.45, 0];
  const fore: RigVec3 = [arm[0] + 0.28, arm[1], 0];
  const hand: RigVec3 = [fore[0] + 0.25, fore[1], 0];
  const t1: RigVec3 = [hand[0] + 0.02, hand[1], 0.02];
  const t2: RigVec3 = [t1[0] + 24.7 * MM, t1[1], t1[2]];
  const t3: RigVec3 = [t2[0] + thumbLinkMm * MM, t2[1], t2[2]];
  const t4: RigVec3 = [t3[0] + 24.7 * MM, t3[1], t3[2]];
  return [hips, spine, arm, fore, hand, t1, t2, t3, t4];
}

function rigSamples(linkMm: (i: number) => number, frames = 24, extra: Partial<RigSamplesFile> = {}): RigSamplesFile {
  return {
    schema: RIG_SAMPLES_SCHEMA,
    fps: 24,
    frameCount: frames,
    units: "m",
    characters: [
      {
        characterId: "miko",
        bones: BONES,
        parents: PARENTS,
        frames: Array.from({ length: frames }, (_, i) => encodeRigFrame(i / 24, pose(i, linkMm(i)).flat()))
      }
    ],
    contactTargets: [],
    contacts: [],
    expectedCharacters: ["miko"],
    collector: "player-hook",
    ...extra
  };
}

function fixture(samples: RigSamplesFile | null, readyCharacters: string[] = ["miko"]): string {
  const root = mkdtempSync(join(tmpdir(), "aura3d-rig-integrity-"));
  writeJson(root, summaryRel, { kind: "animation-studio-live-3d-render", ready: { characters: readyCharacters.map((id) => ({ id })) } });
  writeJson(root, `${plateDir}/plate-manifest.json`, { schema: "aura3d.plate-manifest/1.1", rigSamplesPath: "rig-samples.json" });
  if (samples) writeJson(root, `${plateDir}/rig-samples.json`, samples);
  return root;
}

describe("animation studio rig-integrity gate (LR-WP-6)", () => {
  it("FAILS a drifting thumb chain (one link grows 24.7 → 41.9 mm)", () => {
    const root = fixture(rigSamples((i) => 24.7 + ((41.9 - 24.7) * i) / 23));
    const report = createRigIntegrityGateReport(root, { summaryPath: summaryRel, generatedAt: "2026-12-21T00:00:00.000Z" });
    expect(report.ok).toBe(false);
    expect(report.boneDrift?.passed).toBe(false);
    expect(report.boneDrift?.worst[0]?.bone).toBe("RightHandThumb3");
    expect(report.boneDrift?.maxDriftPct).toBeGreaterThan(69);
    expect(report.blockers.join("\n")).toMatch(/RightHandThumb3 length drifts 69\.\d+ %.*24\.7 mm → 41\.9 mm/);
    // The §II.2.2 record is written next to plate-manifest.json.
    const written = JSON.parse(readFileSync(join(root, plateDir, "bone-drift.json"), "utf8"));
    expect(written.schema).toBe("aura3d.bone-drift/1.0");
    expect(written.passed).toBe(false);
    expect(written.worst.length).toBeLessThanOrEqual(10);
  });

  it("PASSES a clean rig whose links keep their length while the body moves", () => {
    const root = fixture(rigSamples(() => 24.7));
    const report = createRigIntegrityGateReport(root, { summaryPath: summaryRel });
    expect(report.blockers).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.metrics.segmentsMeasured).toBe(BONES.length - 1);
    expect(report.metrics.framesMeasured).toBe(24);
    expect(report.boneDrift?.maxDriftPct).toBeLessThan(0.01);
    expect(JSON.parse(readFileSync(join(root, plateDir, "bone-drift.json"), "utf8")).passed).toBe(true);
    writeRigIntegrityGateReport(root, report);
    expect(existsSync(join(root, "tests/reports/animation-studio/rig-integrity.json"))).toBe(true);
  });

  it("warns between 0.5 % and 1.0 %, fails just above 1.0 %", () => {
    const warn = createRigIntegrityGateReport(fixture(rigSamples((i) => (i === 10 ? 24.7 * 1.007 : 24.7))), { summaryPath: summaryRel });
    expect(warn.ok).toBe(true);
    expect(warn.warnings.join()).toMatch(/RightHandThumb3 drifts 0\.7\d %/);
    const fail = createRigIntegrityGateReport(fixture(rigSamples((i) => (i === 10 ? 24.7 * 1.012 : 24.7))), { summaryPath: summaryRel });
    expect(fail.ok).toBe(false);
  });

  it("skips bones tagged stretch in rig metadata", () => {
    const base = rigSamples((i) => 24.7 + i);
    const tagged = { ...base, characters: [{ ...base.characters[0]!, stretchBones: ["RightHandThumb3"] }] };
    const report = createRigIntegrityGateReport(fixture(tagged), { summaryPath: summaryRel });
    expect(report.ok).toBe(true);
    expect(report.metrics.segmentsSkippedStretch).toBe(1);
  });

  it("FAILS CLOSED when rig-samples.json is missing", () => {
    const root = fixture(null);
    const report = createRigIntegrityGateReport(root, { summaryPath: summaryRel });
    expect(report.ok).toBe(false);
    expect(report.rigSamplesExists).toBe(false);
    expect(report.boneDrift).toBeNull();
    expect(report.blockers.join()).toMatch(/rig-samples\.json is missing/);
  });

  it("FAILS CLOSED when a loaded character has no samples, or the host had no sampler", () => {
    const missingChar = createRigIntegrityGateReport(fixture(rigSamples(() => 24.7), ["miko", "luma"]), { summaryPath: summaryRel });
    expect(missingChar.ok).toBe(false);
    expect(missingChar.blockers.join()).toMatch(/luma: loaded by the route but has no rig samples/);

    const noSampler = rigSamples(() => 24.7, 0, { characters: [], collector: "unavailable" });
    const r = createRigIntegrityGateReport(fixture(noSampler), { summaryPath: summaryRel });
    expect(r.ok).toBe(false);
    expect(r.blockers.join()).toMatch(/exposed no rig sampler/);
  });

  it("FAILS on malformed samples (wrong per-frame value count)", () => {
    const base = rigSamples(() => 24.7, 2);
    const broken = { ...base, characters: [{ ...base.characters[0]!, frames: [encodeRigFrame(0, [0, 0, 0])] }] };
    const report = createRigIntegrityGateReport(fixture(broken), { summaryPath: summaryRel });
    expect(report.ok).toBe(false);
    expect(report.blockers.join()).toMatch(/has 3 values, expected 27/);
  });
});

function writeJson(root: string, path: string, value: unknown): void {
  const absolute = join(root, path);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
