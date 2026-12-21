import { describe, expect, it } from "vitest";
import {
  boneLengthDriftPct,
  bindSkinOffsets,
  bindToWorldScale,
  evaluateBoneDrift,
  evaluateContacts,
  gapToAabb,
  gapToCapsule,
  gapToGround,
  gapToObb,
  inverseAffineTranslation,
  resolveEffector,
  tangentialSlip,
  transformAabb
} from "../src/rig/contact-math";
import {
  decodeFloat32Base64,
  encodeFloat32Base64,
  encodeRigFrame,
  parseRigSamples,
  RIG_SAMPLES_SCHEMA,
  type RigSamplesFile,
  type RigVec3
} from "../src/rig/samples";
import { buildRigSamplesFile, declaredContacts } from "../src/rig/build-samples";
import { createRigCollector, type RigSceneNodeLike } from "../src/rig/collector";
import { validateContactSpecs } from "../src/animation-episode-validator";
import { emptyDocument } from "../src/empty-document";
import type { ContactSpec, EpisodeDocument } from "../src/episode-document";

const MM = 0.001;

// Hand rig: wrist/palm + thumb chain (4 links) + index chain.
const BONES = [
  "Hips",
  "RightHand",
  "RightHandThumb1",
  "RightHandThumb2",
  "RightHandThumb3",
  "RightHandThumb4",
  "RightHandIndex1",
  "RightHandIndex2"
];
const PARENTS = [-1, 0, 1, 2, 3, 4, 1, 6];

/** Thumb links are 24.7 mm; `grow` lengthens link Thumb2→Thumb3 to `grow` metres. */
function handPose(origin: RigVec3, thumb23 = 24.7 * MM): RigVec3[] {
  const [x, y, z] = origin;
  const t1: RigVec3 = [x, y, z + 0.02];
  const t2: RigVec3 = [x, y, t1[2] + 24.7 * MM];
  const t3: RigVec3 = [x, y, t2[2] + thumb23];
  const t4: RigVec3 = [x, y, t3[2] + 24.7 * MM];
  return [[x - 0.3, y - 0.1, z], [x, y, z], t1, t2, t3, t4, [x, y, z - 0.02], [x, y, z - 0.045]];
}

function rigFile(frames: { t: number; pose: RigVec3[] }[], extra: Partial<RigSamplesFile> = {}): RigSamplesFile {
  return {
    schema: RIG_SAMPLES_SCHEMA,
    fps: 24,
    frameCount: frames.length,
    units: "m",
    characters: [
      {
        characterId: "miko",
        bones: BONES,
        parents: PARENTS,
        frames: frames.map((f) => encodeRigFrame(f.t, f.pose.flat()))
      }
    ],
    contactTargets: [],
    contacts: [],
    expectedCharacters: ["miko"],
    collector: "player-hook",
    ...extra
  };
}

describe("rig-samples codec", () => {
  it("round-trips Float32 xyz through base64 exactly", () => {
    const values = [0, 1.5, -2.25, 1e-3, 123.456, -0.0247, 3.4e38, Number.MIN_VALUE];
    const decoded = decodeFloat32Base64(encodeFloat32Base64(values));
    expect(Array.from(decoded)).toEqual(Array.from(new Float32Array(values)));
    for (const n of [0, 1, 2, 3, 5, 7]) {
      const v = Array.from({ length: n }, (_, i) => i * 0.1);
      expect(Array.from(decodeFloat32Base64(encodeFloat32Base64(v)))).toEqual(Array.from(new Float32Array(v)));
    }
  });

  it("parseRigSamples rejects malformed files and accepts a valid one", () => {
    expect(parseRigSamples({}).file).toBeNull();
    expect(parseRigSamples({ ...rigFile([]), schema: "nope" }).errors.join()).toMatch(/schema/);
    const bad = rigFile([{ t: 0, pose: handPose([0, 1, 0]) }]);
    expect(parseRigSamples({ ...bad, characters: [{ ...bad.characters[0], parents: [0] }] }).file).toBeNull();
    expect(parseRigSamples(bad).file).not.toBeNull();
  });
});

describe("signed gap point → surface (metres)", () => {
  it("ground plane", () => {
    expect(gapToGround([1, 0.003, 2], 0).gap).toBeCloseTo(0.003, 9);
    expect(gapToGround([1, -0.004, 2], 0).gap).toBeCloseTo(-0.004, 9);
  });

  it("AABB outside, inside (nearest face) and corner", () => {
    const min: RigVec3 = [0, 0, 0];
    const max: RigVec3 = [1, 1, 1];
    expect(gapToAabb([1.002, 0.5, 0.5], min, max).gap).toBeCloseTo(0.002, 9);
    const inside = gapToAabb([0.994, 0.5, 0.5], min, max);
    expect(inside.gap).toBeCloseTo(-0.006, 9);
    expect(inside.normal).toEqual([1, 0, 0]);
    expect(gapToAabb([2, 2, 1], min, max).gap).toBeCloseTo(Math.SQRT2, 9);
  });

  it("OBB matches the AABB result in its own frame", () => {
    const s = Math.SQRT1_2;
    const rot = [0, s, 0, s] as const; // 90° about +Y
    // Half extents x=0.5 (local) maps to world z under the rotation.
    const g = gapToObb([0, 0, 0.503], [0, 0, 0], [0.5, 0.2, 0.1], rot);
    expect(g.gap).toBeCloseTo(0.003, 6);
    expect(Math.abs(g.normal[2])).toBeCloseTo(1, 6);
  });

  it("capsule", () => {
    expect(gapToCapsule([0.5, 0.032, 0], [0, 0, 0], [1, 0, 0], 0.03).gap).toBeCloseTo(0.002, 9);
    expect(gapToCapsule([1.04, 0, 0], [0, 0, 0], [1, 0, 0], 0.03).gap).toBeCloseTo(0.01, 9);
    expect(gapToCapsule([0.5, 0, 0], [0, 0, 0], [1, 0, 0], 0.03).gap).toBeCloseTo(-0.03, 9);
  });

  it("tangential slip ignores normal motion and counts in-plane motion", () => {
    const surface = { kind: "ground" as const, height: 0 };
    expect(tangentialSlip([{ point: [0, 0.001, 0], surface }, { point: [0, 0.004, 0], surface }])).toBeCloseTo(0, 9);
    expect(tangentialSlip([{ point: [0, 0, 0], surface }, { point: [0.003, 0, 0.004], surface }])).toBeCloseTo(0.005, 9);
  });

  it("slip is relative to a moving prop", () => {
    const series = [0, 1, 2].map((k) => ({
      point: [0.3 + k * 0.1 - 0.001, 0.95, 0] as RigVec3,
      surface: { kind: "aabb" as const, min: [0.3 + k * 0.1, 0.9, -0.05] as RigVec3, max: [0.4 + k * 0.1, 1, 0.05] as RigVec3 }
    }));
    expect(tangentialSlip(series)).toBeCloseTo(0, 9);
  });
});

describe("bone length drift", () => {
  it("drift percent", () => {
    expect(boneLengthDriftPct(0.0247, 0.0419)).toBeCloseTo(69.636, 2);
    expect(boneLengthDriftPct(0.1, 0.1005)).toBeCloseTo(0.5, 9);
  });

  it("a thumb link growing 24.7 → 41.9 mm fails; the clean rig passes; stretch bones are skipped", () => {
    const frames = Array.from({ length: 12 }, (_, i) => ({
      t: i / 24,
      pose: handPose([0.1 * Math.sin(i), 1 + 0.01 * i, 0], (24.7 + ((41.9 - 24.7) * i) / 11) * MM)
    }));
    const drift = evaluateBoneDrift(rigFile(frames));
    expect(drift.report.passed).toBe(false);
    expect(drift.report.worst[0]!.bone).toBe("RightHandThumb3");
    expect(drift.report.worst[0]!.restLen).toBeCloseTo(0.0247, 5);
    expect(drift.report.worst[0]!.len).toBeCloseTo(0.0419, 5);
    expect(drift.report.maxDriftPct).toBeGreaterThan(69);

    const clean = evaluateBoneDrift(rigFile(frames.map((f, i) => ({ t: f.t, pose: handPose([0.1 * Math.sin(i), 1 + 0.01 * i, 0]) }))));
    expect(clean.report.passed).toBe(true);
    expect(clean.report.maxDriftPct).toBeLessThan(1e-3);

    const stretched = rigFile(frames);
    const skip = evaluateBoneDrift({ ...stretched, characters: [{ ...stretched.characters[0]!, stretchBones: ["RightHandThumb3"] }] });
    expect(skip.report.passed).toBe(true);
    expect(skip.segmentsSkippedStretch).toBe(1);
  });

  it("warns at ≥ 0.5 % and fails only above 1.0 %", () => {
    const at = (pct: number) =>
      evaluateBoneDrift(
        rigFile([
          { t: 0, pose: handPose([0, 1, 0]) },
          { t: 1 / 24, pose: handPose([0, 1, 0], 24.7 * MM * (1 + pct / 100)) }
        ])
      );
    expect(at(0.3).warnings).toEqual([]);
    expect(at(0.7).warnings.length).toBe(1);
    expect(at(0.7).report.passed).toBe(true);
    expect(at(0.99).report.passed).toBe(true);
    expect(at(1.2).report.passed).toBe(false);
  });

  it("fails on no frames", () => {
    const r = evaluateBoneDrift(rigFile([]));
    expect(r.report.passed).toBe(false);
    expect(r.errors.join()).toMatch(/no frames/);
  });
});

describe("effector resolution", () => {
  it("hand = palm + fingertips; foot = heel/foot + toe tip; bone by name", () => {
    const hand = resolveEffector(BONES, PARENTS, "right-hand")!;
    expect(hand.kind).toBe("hand");
    expect(hand.boneIndices.map((i) => BONES[i])).toEqual(["RightHand", "RightHandThumb4", "RightHandIndex2"]);
    expect(resolveEffector(BONES, PARENTS, "left-hand")).toBeNull();
    const legs = ["Hips", "mixamorig:LeftUpLeg", "mixamorig:LeftLeg", "mixamorig:LeftFoot", "mixamorig:LeftToeBase", "mixamorig:LeftToe_End"];
    const foot = resolveEffector(legs, [-1, 0, 1, 2, 3, 4], "left-foot")!;
    expect(foot.boneIndices.map((i) => legs[i])).toEqual(["mixamorig:LeftFoot", "mixamorig:LeftToe_End"]);
    expect(resolveEffector(BONES, PARENTS, "righthandthumb4")!.boneIndices).toEqual([5]);
  });
});

describe("contacts", () => {
  const prop = { id: "prop:mug@0", kind: "aabb" as const, samples: [{ t: 0, min: [0.3, 0.9, -0.05] as RigVec3, max: [0.4, 1.0, 0.05] as RigVec3 }] };
  const grip: ContactSpec = { id: "grip-mug", effector: "right-hand", target: { kind: "prop", propId: "mug" }, window: [0, 0.5], material: "metal" };
  /** All effector joints (palm, thumb tip, index tip) sit `gapMm` outside the mug's −X face. */
  const gripPose = (gapMm: number, jitterMm = 0): RigVec3[] => {
    const x = 0.3 - gapMm * MM;
    const pose = handPose([x, 0.95, 0]);
    pose[5] = [x, 0.95 + jitterMm * MM, 0.02];
    pose[7] = [x, 0.95 - jitterMm * MM, -0.02];
    return pose;
  };
  const file = (gapMm: (i: number) => number) =>
    rigFile(
      Array.from({ length: 13 }, (_, i) => ({ t: i / 24, pose: gripPose(gapMm(i), (i % 2) * 0.4) })),
      { contactTargets: [prop], contacts: [{ characterId: "miko", shotId: "s1", spec: grip }] }
    );

  it("a held grip passes", () => {
    const r = evaluateContacts(file((i) => 1 + 0.5 * Math.sin(i)));
    expect(r.missing).toEqual([]);
    expect(r.report.passed).toBe(true);
    expect(r.report.contacts[0]!.minGapMm).toBeGreaterThanOrEqual(-2);
    expect(r.report.contacts[0]!.maxGapMm).toBeLessThanOrEqual(3);
    expect(r.report.contacts[0]!.slipMm).toBeLessThanOrEqual(5);
    expect(r.report.contacts[0]!.target).toBe("prop:mug@0");
  });

  it("a penetrating pinch (−6 mm) fails", () => {
    const r = evaluateContacts(file((i) => (i > 5 ? -6 : 0)));
    expect(r.report.passed).toBe(false);
    expect(r.report.contacts[0]!.minGapMm).toBeCloseTo(-6, 2);
    expect(r.entries[0]!.failures.join()).toMatch(/penetrates/);
  });

  it("a separated hand and a sliding hand fail", () => {
    expect(evaluateContacts(file(() => 8)).report.passed).toBe(false);
    const slide = rigFile(
      Array.from({ length: 13 }, (_, i) => {
        const pose = gripPose(1);
        return { t: i / 24, pose: pose.map((p) => [p[0], p[1], p[2] + i * MM] as RigVec3) };
      }),
      { contactTargets: [prop], contacts: [{ characterId: "miko", shotId: "s1", spec: grip }] }
    );
    const r = evaluateContacts(slide);
    expect(r.report.contacts[0]!.slipMm).toBeCloseTo(12, 3);
    expect(r.report.passed).toBe(false);
  });

  it("ground stance: vertical drift > 2 mm fails even inside the gap band", () => {
    const bones = ["Hips", "LeftFoot", "LeftToeBase"];
    const mk = (dy: number): RigVec3[] => [[0, 0.9, 0], [0, 0.0005 + dy, 0], [0, 0.0005 + dy, 0.1]];
    const spec: ContactSpec = { id: "plant", effector: "left-foot", target: { kind: "ground" }, window: [0, 0.5] };
    const f = (dy: (i: number) => number): RigSamplesFile => ({
      ...rigFile([]),
      characters: [{ characterId: "miko", bones, parents: [-1, 0, 1], frames: Array.from({ length: 13 }, (_, i) => encodeRigFrame(i / 24, mk(dy(i)).flat())) }],
      contactTargets: [{ id: "ground", kind: "ground", samples: [{ t: 0, height: 0 }] }],
      contacts: [{ characterId: "miko", shotId: "s1", spec }]
    });
    expect(evaluateContacts(f(() => 0)).report.passed).toBe(true);
    const drift = evaluateContacts(f((i) => (i % 2) * 0.0025));
    expect(drift.entries[0]!.verticalDriftMm).toBeCloseTo(2.5, 2);
    expect(drift.report.passed).toBe(false);
  });

  it("missing samples fail closed (unknown target, character or window)", () => {
    const noTarget = evaluateContacts({ ...file(() => 1), contactTargets: [] });
    expect(noTarget.report.passed).toBe(false);
    expect(noTarget.missing[0]!.reason).toMatch(/no samples for contact target "prop:mug"/);
    const noChar = evaluateContacts({ ...file(() => 1), characters: [] });
    expect(noChar.report.passed).toBe(false);
    const late = evaluateContacts({ ...file(() => 1), contacts: [{ characterId: "miko", shotId: "s1", spec: { ...grip, window: [5, 6] } }] });
    expect(late.report.passed).toBe(false);
    expect(late.missing[0]!.reason).toMatch(/no rendered frames/);
  });

  it("skin offsets turn a joint gap into a skin gap", () => {
    const base = file(() => 10);
    const offsets = BONES.map(() => 0.009);
    const r = evaluateContacts({ ...base, characters: [{ ...base.characters[0]!, skinOffsetsM: offsets }] });
    expect(r.report.contacts[0]!.minGapMm).toBeCloseTo(1, 2);
    expect(r.report.passed).toBe(true);
  });
});

describe("bind-pose helpers", () => {
  it("inverse bind translation, skin offsets and bind→world scale", () => {
    // IBM of a joint at (1, 2, 3) with identity rotation is a translation by (−1, −2, −3).
    const ibm = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, -2, -3, 1];
    expect(inverseAffineTranslation(ibm)).toEqual([1, 2, 3]);
    expect(bindSkinOffsets([[0, 0.08, 0]], [[0, 0, 0], [0, 0.05, 0]], [0, 0])[0]).toBeCloseTo(0.08, 9);
    expect(bindToWorldScale([-1, 0], [[0, 0, 0], [0, 100, 0]], [[0, 0, 0], [0, 1, 0]])).toBeCloseTo(0.01, 9);
    const box = transformAabb([-1, -1, -1], [1, 1, 1], [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 0, 0, 1]);
    expect(box.min).toEqual([3, -2, -2]);
    expect(box.max).toEqual([7, 2, 2]);
  });
});

function docWithContacts(contacts: ContactSpec[]): EpisodeDocument {
  const base = emptyDocument;
  const shot = base.shots[0]!;
  return {
    ...base,
    assets: {
      ...base.assets,
      characters: [
        { id: "miko", url: "/miko.glb", scale: 1, defaultClip: "idle" },
        { id: "luma", url: "/luma.glb", scale: 1, defaultClip: "idle" }
      ],
      props: [{ id: "mug", url: "/mug.glb" }]
    },
    blocking: [{ characterId: "miko", shots: [{ shotId: shot.shotId, clip: "idle", waypoints: [{ time: 0, position: [0, 0, 0], yaw: 0 }], contacts }] }]
  };
}

describe("ContactSpec validation", () => {
  it("accepts valid contacts and rejects bad windows / unknown targets", () => {
    const doc = docWithContacts([
      { id: "a", effector: "right-hand", target: { kind: "prop", propId: "mug" }, window: [0, 1] },
      { id: "b", effector: "left-foot", target: { kind: "ground" }, window: [0.5, 1] },
      { id: "c", effector: "right-hand", target: { kind: "character", characterId: "luma", bone: "LeftHand" }, window: [0, 1] }
    ]);
    expect(validateContactSpecs(doc)).toEqual([]);
    const dur = doc.duration;
    const bad = docWithContacts([
      { id: "a", effector: "right-hand", target: { kind: "prop", propId: "ghost" }, window: [0, 1] },
      { id: "a", effector: "right-hand", target: { kind: "character", characterId: "nobody", bone: "x" }, window: [0, 1] },
      { id: "w", effector: "right-hand", target: { kind: "ground" }, window: [1, dur + 5] },
      { id: "r", effector: "right-hand", target: { kind: "ground" }, window: [2, 1] },
      { id: "self", effector: "right-hand", target: { kind: "character", characterId: "miko", bone: "Head" }, window: [0, 1] }
    ]);
    const errors = validateContactSpecs(bad).join("\n");
    expect(errors).toMatch(/unknown prop "ghost"/);
    expect(errors).toMatch(/duplicate contact id "a"/);
    expect(errors).toMatch(/unknown character "nobody"/);
    expect(errors).toMatch(/contact "w".*<= duration/);
    expect(errors).toMatch(/contact "r".*0 <= start < end/);
    expect(errors).toMatch(/targets its own character/);
  });
});

describe("rig-samples assembly + player collector", () => {
  it("collects joint world positions from a node tree and builds contact targets", () => {
    const node = (name: string, parent: RigSceneNodeLike | null, pos: RigVec3, gltfNodeIndex?: number, geometry?: string): RigSceneNodeLike & { children: RigSceneNodeLike[] } => {
      const n = {
        name,
        parent,
        userData: gltfNodeIndex === undefined ? {} : { gltfNodeIndex },
        renderable: geometry ? { geometry } : undefined,
        children: [] as RigSceneNodeLike[],
        local: [...pos] as number[],
        localScale: 1,
        transform: {
          worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as number[],
          setPosition(x: number, y: number, z: number) {
            n.local = [x, y, z];
          },
          setRotation() {},
          setScale(s: number) {
            n.localScale = s;
          }
        },
        traverse(visit: (x: RigSceneNodeLike) => void) {
          visit(n);
          for (const c of n.children) c.traverse(visit);
        },
        updateWorldTransform() {
          const p = n.parent as (typeof n) | null;
          const ps = p ? p.transform.worldMatrix : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
          const s = ps[0]! * n.localScale;
          n.transform.worldMatrix = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, ps[12]! + ps[0]! * n.local[0]!, ps[13]! + ps[0]! * n.local[1]!, ps[14]! + ps[0]! * n.local[2]!, 1];
          for (const c of n.children) c.updateWorldTransform();
        }
      };
      if (parent) (parent as typeof n).children.push(n);
      return n;
    };
    const root = node("root", null, [1, 0, 0]);
    const hip = node("Hips", root, [0, 1, 0], 0);
    const hand = node("RightHand", hip, [0.3, 0, 0], 1);
    node("RightHandIndex1", hand, [0.05, 0, 0], 2);
    const propRoot = node("mugRoot", null, [0, 0, 0]);
    node("mugMesh", propRoot, [0, 0, 0], 0, "mug");
    const ibm = (p: RigVec3) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1];
    const collector = createRigCollector({
      characters: [
        {
          id: "miko",
          root,
          asset: {
            skins: [{ joints: [0, 1, 2], inverseBindMatrices: [ibm([0, 1, 0]), ibm([0.3, 1, 0]), ibm([0.35, 1, 0])] }],
            meshes: [
              {
                name: "body",
                skinIndex: 0,
                geometry: { bounds: { min: [0, 0, 0], max: [1, 1, 1] } },
                positions: [[0.3, 0.98, 0], [0.35, 0.99, 0]],
                joints: [[1, 0, 0, 0], [2, 0, 0, 0]],
                weights: [[1, 0, 0, 0], [1, 0, 0, 0]]
              }
            ]
          }
        }
      ],
      props: [
        {
          propId: "mug",
          root: propRoot,
          asset: { skins: [], meshes: [{ name: "mug", geometry: { bounds: { min: [-0.05, 0, -0.05], max: [0.05, 0.1, 0.05] } }, positions: [], joints: [], weights: [] }] },
          position: [1.35, 0, 0],
          scale: 1,
          feetOffset: 0.9
        }
      ],
      groundHeight: 0
    });
    const layout = collector.layout();
    expect(layout.characters[0]!.bones).toEqual(["Hips", "RightHand", "RightHandIndex1"]);
    expect(layout.characters[0]!.parents).toEqual([-1, 0, 1]);
    expect(layout.characters[0]!.skinOffsetsM[1]).toBeCloseTo(0.02, 6);
    const frame = collector.collect(0);
    const pos = Array.from(decodeFloat32Base64(frame.characters[0]!.positions));
    expect(pos.map((v) => Number(v.toFixed(4)))).toEqual([1, 1, 0, 1.3, 1, 0, 1.35, 1, 0]);
    expect(frame.props[0]!.min.map((v) => Number(v.toFixed(4)))).toEqual([1.3, 0.9, -0.05]);

    const doc = docWithContacts([
      { id: "grip", effector: "right-hand", target: { kind: "prop", propId: "mug" }, window: [0, 0.1] },
      { id: "stand", effector: "right-hand", target: { kind: "ground" }, window: [0, 0.1] }
    ]);
    expect(declaredContacts(doc).map((c) => c.spec.id)).toEqual(["grip", "stand"]);
    const built = buildRigSamplesFile({ doc, fps: 24, layout, frames: [frame], expectedCharacters: ["miko"] });
    expect(parseRigSamples(JSON.parse(JSON.stringify(built))).errors).toEqual([]);
    expect(built.contactTargets.map((t) => t.id).sort()).toEqual(["ground", "prop:mug@0"]);
    expect(built.collector).toBe("player-hook");
    const r = evaluateContacts(built);
    const gripEntry = r.entries.find((e) => e.id === "grip")!;
    // Palm (1.3) + fingertip (1.35) average x = 1.325, inside the mug box [1.3, 1.4]; skin offset 0.02/0.01 m.
    expect(gripEntry.minGapMm).toBeLessThan(0);

    const none = buildRigSamplesFile({ doc, fps: 24, layout: null, frames: [], expectedCharacters: ["miko"] });
    expect(none.collector).toBe("unavailable");
    expect(evaluateContacts(none).report.passed).toBe(false);
  });
});
