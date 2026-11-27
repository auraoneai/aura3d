// §4.2.6 no pass-through: the sim's seabed is the drawn seabed. The sub, crates and wrecks never sit inside the
// terraces scene.ts draws, and every prop rests on the ground under it.
import { describe, expect, it } from "vitest";
import { WRECK_OBSTACLES } from "../../src/gameplay/reef";
import { CONTRACTS, crateFootprint } from "../../src/gameplay/salvage";
import { BASIN_WRECKS, SEABED_TERRACES, WRECK_HEIGHT_PER_SIZE, WRECK_RADIUS_PER_SIZE, seabedHeightAt, seabedUnder } from "../../src/gameplay/seabed";
import { autopilotInput, createDive, drainDiveEvents, sonarReveal, stepDive, SUB_FOOTPRINT, SUB_KEEL, NO_DIVE_INPUT } from "../../src/dive";
import { buildDeepScene, terraceBox } from "../../src/scene";

interface SceneNode { name?: string; position?: number[]; scale?: number[]; targetMaxDimension?: number }
const sceneNodes = (): SceneNode[] => (buildDeepScene().toJSON() as unknown as { nodes: SceneNode[] }).nodes;
const EPS = 1e-6;

describe("deep recovery seabed (sim world == drawn world)", () => {
  it("draws every sim terrace as a box whose top face is the sim's seabed height", () => {
    const nodes = sceneNodes();
    for (const t of SEABED_TERRACES) {
      const node = nodes.find((n) => n.name === t.id);
      expect(node, t.id).toBeDefined();
      const box = terraceBox(t);
      expect(node!.position).toEqual(box.position);
      expect(node!.scale).toEqual(box.scale);
      expect(box.position[1] + box.scale[1] / 2).toBeCloseTo(t.top, 9);
    }
    // No other drawn shelf or wall exists outside the shared data.
    const drawn = nodes.filter((n) => n.name?.startsWith("shelf-") || n.name?.startsWith("trench-wall")).map((n) => n.name);
    expect(drawn.sort()).toEqual(SEABED_TERRACES.map((t) => t.id).sort());
  });

  it("every wreck rests on the seabed with its whole footprint on one terrace (not buried, not overhanging)", () => {
    const nodes = sceneNodes();
    const all = [
      ...WRECK_OBSTACLES.map((w) => ({ id: w.id, x: w.x, z: w.z, size: w.size, y: w.y, height: w.height, radius: w.radius })),
      ...BASIN_WRECKS.map((w) => ({ id: w.id, x: w.x, z: w.z, size: w.size, y: seabedHeightAt(w.x, w.z) + (w.size * WRECK_HEIGHT_PER_SIZE) / 2, height: w.size * WRECK_HEIGHT_PER_SIZE, radius: w.size * WRECK_RADIUS_PER_SIZE }))
    ];
    for (const w of all) {
      const ground = seabedHeightAt(w.x, w.z);
      expect(w.y - w.height / 2, w.id).toBeCloseTo(ground, 9);
      expect(seabedUnder(w.x, w.z, w.radius), `${w.id} footprint`).toBe(ground);
      expect(w.height).toBeCloseTo(w.size * WRECK_HEIGHT_PER_SIZE, 9);
      const node = nodes.find((n) => n.name === w.id)!;
      expect(node.position![1], `${w.id} drawn base`).toBeCloseTo(ground, 9);
      expect(node.targetMaxDimension).toBe(w.size);
    }
  });

  it("every crate spawns resting on the seabed with its footprint on one terrace, and is drawn there", () => {
    const d = createDive();
    const nodes = sceneNodes();
    for (const c of d.crates) {
      const ground = seabedHeightAt(c.x, c.z);
      expect(c.y, c.id).toBe(ground);
      expect(seabedUnder(c.x, c.z, crateFootprint(c.kind)), `${c.id} footprint`).toBe(ground);
      expect(nodes.find((n) => n.name === c.id)!.position).toEqual([c.x, c.y, c.z]);
    }
  });

  it("a sub driven straight down stops on the seabed, and one driven into a terrace face is blocked", () => {
    const d = createDive();
    for (let i = 0; i < 60 * 40; i += 1) stepDive(d, { ...NO_DIVE_INPUT, descend: 1 });
    d.oxygen = { ...d.oxygen, oxygen: 100 };
    const bed = seabedUnder(d.sub.position.x, d.sub.position.z, SUB_FOOTPRINT);
    expect(d.sub.position.y - SUB_KEEL).toBeCloseTo(bed, 6);
    const w = createDive();
    w.sub.position = { x: 0.2, y: -12, z: 1.0 }; // in the blue hole below the basin sand (y -7.65), facing +z
    w.sub.yaw = Math.PI;
    for (let i = 0; i < 60 * 6; i += 1) stepDive(w, { ...NO_DIVE_INPUT, throttle: 1 });
    expect(w.sub.position.z + SUB_FOOTPRINT).toBeLessThanOrEqual(3.5 + EPS);
  });

  it("over a full autopilot run the sub is never below the visible seabed and crates never sink into it", () => {
    const d = createDive();
    let n = 0, minClear = Infinity, revealAt: string | null = null, prev = 0;
    while (d.phase === "diving" && n < 18000) {
      stepDive(d, autopilotInput(d)); n += 1; drainDiveEvents(d);
      const p = d.sub.position;
      // Keel over the whole hull footprint, and the sim point itself over the ground directly under it.
      minClear = Math.min(minClear, p.y - SUB_KEEL - seabedUnder(p.x, p.z, SUB_FOOTPRINT));
      expect(p.y).toBeGreaterThan(seabedHeightAt(p.x, p.z));
      for (const c of d.crates) {
        if (c.banked) continue;
        expect(c.y + EPS, `${c.id} at step ${n}`).toBeGreaterThanOrEqual(seabedUnder(c.x, c.z, crateFootprint(c.kind)));
      }
      const r = sonarReveal(d);
      if (!revealAt && r.wrecks > prev && r.crates >= 1) revealAt = `step ${n} sub (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) wave ${d.sonar.pulseWaveRadius.toFixed(1)}`;
      prev = r.wrecks;
    }
    console.log(`deep-recovery seabed: min keel clearance ${minClear.toFixed(3)} m; first wreck reveal ${revealAt}`);
    expect(minClear).toBeGreaterThanOrEqual(-EPS);
    expect(d.phase).toBe("won");
    expect(d.completedContracts).toEqual(CONTRACTS.map((c) => c.id));
    expect(revealAt).not.toBeNull();
  }, 120_000);
});
