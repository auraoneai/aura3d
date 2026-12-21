import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createContactGateReport } from "../../../tools/animation-studio-contact-gate/index";
import {
  encodeRigFrame,
  RIG_SAMPLES_SCHEMA,
  type ContactTargetSamples,
  type DeclaredContact,
  type RigSamplesFile,
  type RigVec3
} from "../../../packages/create-aura3d/templates/animation-studio/src/rig/samples";
import type { ContactSpec } from "../../../packages/create-aura3d/templates/animation-studio/src/episode-document";

/**
 * LR-WP-6 acceptance: the contact gate measures every declared ContactSpec against the real
 * `rig-samples.json`; a penetrating pinch (−6 mm) fails, a held grip passes, a missing target or
 * missing file fails closed, and the §II.2.2 ContactReport is written next to plate-manifest.json.
 */

const plateDir = "packages/create-aura3d/templates/animation-studio/dist/episodes/live-3d";
const summaryRel = `${plateDir}/render-live-summary.json`;
const MM = 0.001;

const BONES = ["Hips", "RightHand", "RightHandThumb1", "RightHandThumb2", "RightHandIndex1", "RightHandIndex2", "LeftFoot", "LeftToeBase", "LeftToe_End"];
const PARENTS = [-1, 0, 1, 2, 1, 4, 0, 6, 7];

/** Pinch on the mug's −X face (x = 0.30): palm + thumb tip + index tip at `gapMm` outside it. */
function pose(gapMm: number, slipMm = 0, footLiftMm = 0): RigVec3[] {
  const x = 0.3 - gapMm * MM;
  const z = slipMm * MM;
  return [
    [0, 0.95, 0],
    [x, 0.95, z],
    [x, 0.96, z + 0.01],
    [x, 0.965, z + 0.02],
    [x, 0.95, z - 0.01],
    [x, 0.945, z - 0.02],
    [-0.1, 0.001 + footLiftMm * MM, 0],
    [-0.1, 0.001 + footLiftMm * MM, 0.12],
    [-0.1, 0.001 + footLiftMm * MM, 0.15]
  ];
}

const mug: ContactTargetSamples = {
  id: "prop:mug@0",
  kind: "aabb",
  source: "prop GLB mesh bounds under its placement transform",
  samples: [{ t: 0, min: [0.3, 0.9, -0.05], max: [0.4, 1.02, 0.05] }]
};
const ground: ContactTargetSamples = { id: "ground", kind: "ground", samples: [{ t: 0, height: 0 }] };
const grip: ContactSpec = { id: "pinch-mug", effector: "right-hand", target: { kind: "prop", propId: "mug" }, window: [0.5, 1.5], material: "metal" };
const plant: ContactSpec = { id: "plant-left", effector: "left-foot", target: { kind: "ground" }, window: [0, 2], material: "wood" };

function samples(
  at: (t: number) => RigVec3[],
  contacts: ContactSpec[] = [grip, plant],
  targets: ContactTargetSamples[] = [mug, ground],
  extra: Partial<RigSamplesFile> = {}
): RigSamplesFile {
  const frames = Array.from({ length: 48 }, (_, i) => encodeRigFrame(i / 24, at(i / 24).flat()));
  const declared: DeclaredContact[] = contacts.map((spec) => ({ characterId: "miko", shotId: "shot-1", spec }));
  return {
    schema: RIG_SAMPLES_SCHEMA,
    fps: 24,
    frameCount: frames.length,
    units: "m",
    characters: [{ characterId: "miko", bones: BONES, parents: PARENTS, frames }],
    contactTargets: targets,
    contacts: declared,
    expectedCharacters: ["miko"],
    collector: "player-hook",
    ...extra
  };
}

function fixture(file: RigSamplesFile | null): string {
  const root = mkdtempSync(join(tmpdir(), "aura3d-contact-gate-"));
  writeJson(root, summaryRel, { kind: "animation-studio-live-3d-render", ready: { characters: [{ id: "miko" }] } });
  writeJson(root, `${plateDir}/plate-manifest.json`, { schema: "aura3d.plate-manifest/1.1", rigSamplesPath: "rig-samples.json" });
  if (file) writeJson(root, `${plateDir}/rig-samples.json`, file);
  return root;
}

describe("animation studio contact gate (LR-WP-6)", () => {
  it("PASSES a held grip and a planted foot", () => {
    // Before the window the hand approaches from 40 mm away (ignored); inside it holds at 0.5–1.5 mm.
    const root = fixture(samples((t) => pose(t < 0.5 ? 40 : 1 + 0.5 * Math.sin(t * 9), 0.3 * Math.sin(t * 5))));
    const report = createContactGateReport(root, { summaryPath: summaryRel, generatedAt: "2026-12-21T00:00:00.000Z" });
    expect(report.blockers).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.metrics.evaluatedContacts).toBe(2);
    const pinch = report.contactReport!.contacts.find((c) => c.id === "pinch-mug")!;
    expect(pinch.minGapMm).toBeGreaterThanOrEqual(-2);
    expect(pinch.maxGapMm).toBeLessThanOrEqual(3);
    expect(pinch.slipMm).toBeLessThanOrEqual(5);
    expect(pinch.window).toEqual([0.5, 1.5]);
    const written = JSON.parse(readFileSync(join(root, plateDir, "contact.json"), "utf8"));
    expect(written.schema).toBe("aura3d.contact/1.0");
    expect(written.passed).toBe(true);
    expect(written.contacts).toHaveLength(2);
  });

  it("FAILS a penetrating pinch (−6 mm)", () => {
    const root = fixture(samples((t) => pose(t > 1 ? -6 : 1)));
    const report = createContactGateReport(root, { summaryPath: summaryRel });
    expect(report.ok).toBe(false);
    const pinch = report.contactReport!.contacts.find((c) => c.id === "pinch-mug")!;
    expect(pinch.passed).toBe(false);
    expect(pinch.minGapMm).toBeCloseTo(-6, 2);
    expect(report.blockers.join("\n")).toMatch(/contact pinch-mug .*penetrates -6\.00 mm/);
    expect(JSON.parse(readFileSync(join(root, plateDir, "contact.json"), "utf8")).passed).toBe(false);
  });

  it("FAILS a grip that slides more than 5 mm and a foot that drifts more than 2 mm in stance", () => {
    const slide = createContactGateReport(fixture(samples((t) => pose(1, t * 10))), { summaryPath: summaryRel });
    expect(slide.ok).toBe(false);
    expect(slide.blockers.join()).toMatch(/pinch-mug .*slips 10\.\d+ mm/);

    const bob = createContactGateReport(fixture(samples((t) => pose(1, 0, Math.round(t * 24) % 2 ? 2.5 : 0))), { summaryPath: summaryRel });
    expect(bob.ok).toBe(false);
    expect(bob.blockers.join()).toMatch(/plant-left .*stance drifts 2\.50 mm vertically/);
  });

  it("FAILS CLOSED when rig-samples.json is missing", () => {
    const report = createContactGateReport(fixture(null), { summaryPath: summaryRel });
    expect(report.ok).toBe(false);
    expect(report.rigSamplesExists).toBe(false);
    expect(report.contactReport).toBeNull();
    expect(report.blockers.join()).toMatch(/rig-samples\.json is missing/);
  });

  it("FAILS CLOSED when a declared contact has no samples (unsampled target / unknown effector)", () => {
    const noTarget = createContactGateReport(fixture(samples(() => pose(1), [grip, plant], [ground])), { summaryPath: summaryRel });
    expect(noTarget.ok).toBe(false);
    expect(noTarget.metrics.missingContacts).toBe(1);
    expect(noTarget.blockers.join()).toMatch(/pinch-mug .*no samples for contact target "prop:mug" — fails closed/);

    const badEffector = createContactGateReport(
      fixture(samples(() => pose(1), [{ ...grip, effector: "left-hand" }])),
      { summaryPath: summaryRel }
    );
    expect(badEffector.ok).toBe(false);
    expect(badEffector.blockers.join()).toMatch(/effector "left-hand" matches no bone/);
  });

  it("uses the document's contacts when given, so a render that dropped them cannot pass", () => {
    const root = fixture(samples(() => pose(1), [plant]));
    const docRel = "doc.json";
    writeJson(root, docRel, {
      blocking: [{ characterId: "miko", shots: [{ shotId: "shot-1", clip: "idle", waypoints: [], contacts: [plant, grip] }] }]
    });
    const withoutDoc = createContactGateReport(root, { summaryPath: summaryRel });
    expect(withoutDoc.ok).toBe(true);
    const withDoc = createContactGateReport(root, { summaryPath: summaryRel, documentPath: docRel });
    expect(withDoc.metrics.contactSource).toBe("document");
    expect(withDoc.metrics.declaredContacts).toBe(2);
    // The mug target was sampled, so the dropped grip is still measured from the document.
    expect(withDoc.warnings.join()).toMatch(/rendered without contact\(s\) pinch-mug/);
    expect(withDoc.ok).toBe(true);
    const noMug = fixture(samples(() => pose(1), [plant], [ground]));
    writeJson(noMug, docRel, { blocking: [{ characterId: "miko", shots: [{ shotId: "shot-1", clip: "idle", waypoints: [], contacts: [plant, grip] }] }] });
    expect(createContactGateReport(noMug, { summaryPath: summaryRel, documentPath: docRel }).ok).toBe(false);
  });

  it("FAILS CLOSED when the host had no sampler but contacts are declared", () => {
    const file = samples(() => pose(1), [grip], [], { characters: [], collector: "unavailable" });
    const report = createContactGateReport(fixture(file), { summaryPath: summaryRel });
    expect(report.ok).toBe(false);
    expect(report.blockers.join()).toMatch(/exposed no rig sampler/);
  });
});

function writeJson(root: string, path: string, value: unknown): void {
  const absolute = join(root, path);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
