import { describe, expect, it } from "vitest";
import { BLOCK_COLORS, BLOCK_LUMINANCE, BLOCK_SECONDS, BLOCKS_PER_GATE, SurgeBreaks } from "../../../apps/showcase-number-surge/src/breaks";
import { LOOK } from "../../../apps/showcase-number-surge/src/look";
import { DIMS } from "../../../apps/showcase-number-surge/src/meshes";
import { GATE_FADE, GATE_GONE, GATE_PANEL_LIGHT, GATE_NUMBER, frostedGateSpec, gateFade, gateNumberAlpha, gateNumberScale, stanchionSpec } from "../../../apps/showcase-number-surge/src/scenery";
import { BREAK_SHARP, sharpAreas } from "../../../apps/showcase-number-surge/src/sharpAreas";
import { CONFIG, NumberSurgeSim } from "../../../apps/showcase-number-surge/src/sim";

describe("number surge flash safety", () => {
  it("gates are readable far off and nearly gone when the ball goes through", () => {
    expect(gateFade(-14)).toBeGreaterThan(0.95);
    expect(gateFade(0)).toBeLessThan(0.25);
    for (let z = -30; z < 5; z += 0.5) expect(gateFade(z + 0.5)).toBeLessThanOrEqual(gateFade(z) + 1e-9);
  });

  it("keeps a gate's number at full strength until the ball is through, at one steady size on screen", () => {
    for (let z = -60; z <= 0; z += 0.25) expect(gateNumberAlpha(z), `z ${z}`).toBe(1);
    expect(gateNumberAlpha(GATE_NUMBER.gone)).toBe(0);
    const onScreen = (z: number) => (DIMS.OP_LABEL_W * gateNumberScale(z)) / Math.hypot(LOOK.camera.back - z, LOOK.camera.height - 1.7);
    for (let z = -60; z <= 0; z += 0.5) expect(onScreen(z)).toBeLessThanOrEqual(DIMS.OP_LABEL_W / GATE_NUMBER.hold + 1e-9);
    // Readable at the choice: the plate is at least 7% of a 16:9 picture wide.
    expect(onScreen(0) / (2 * Math.tan((LOOK.camera.fovDeg * Math.PI) / 360) * (16 / 9))).toBeGreaterThan(0.07);
  });

  it("fades the gate not chosen out behind the ball on both backends", () => {
    expect(gateFade(LOOK.camera.back)).toBe(0);
    const behind = `smoothstep(${GATE_GONE.from.toFixed(1)}, ${GATE_GONE.full.toFixed(1)}, length(vWorld`;
    for (const source of [(frostedGateSpec().glsl as { fragment: string }).fragment, frostedGateSpec().wgsl!.fragment]) expect(source).toContain(behind);
  });

  it("breaks a gate at every row, also at top speed, into blocks a little brighter than the deck", () => {
    for (const c of Object.values(BLOCK_COLORS)) expect(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toBeLessThan(BLOCK_LUMINANCE + 0.01);
    expect(BLOCK_LUMINANCE).toBeLessThanOrEqual(0.16);
    const node = { setInstanceMatrices: () => undefined, setVisible: () => undefined };
    const sim = new NumberSurgeSim(3), breaks = new SurgeBreaks("full", () => node, () => false);
    sim.begin();
    const o = sim.o, row = o.rows[0]!;
    row.active = true; row.resolved = false; row.z = 0; o.laneOffset = o.gates[0]!.x;
    const pass = () => { row.resolved = false; breaks.update(o, 1 / 60, 0); row.resolved = true; breaks.update(o, 1 / 60, 0); };
    pass();
    expect(breaks.pieces.debris.live).toBe(BLOCKS_PER_GATE);
    expect(breaks.chosenGate(0)).toBe(0);
    for (let s = 0; s < CONFIG.ROW_SPACING / CONFIG.MAX_SPEED - 2 / 60; s += 1 / 60) breaks.update(o, 1 / 60, 0);
    pass();
    expect(breaks.sinceBreak).toBeLessThan(0.02);
  });

  it("keeps the next numbers and a fresh break out of the motion smear and closes the break area without a jump", () => {
    const sim = new NumberSurgeSim(7), areas = sharpAreas(), [ball, numbers] = areas.subjects;
    sim.begin();
    const next = sim.o.rows.filter((r) => r.active).sort((a, b) => a.z - b.z)[0]!;
    next.z = CONFIG.ROW_SPACING;
    areas.update(sim.o, 0, 0, Infinity);
    expect(numbers.halfWidth * 0.75).toBeGreaterThan(CONFIG.GATE_LANES[1] + DIMS.OP_LABEL_W / 2 - 0.01);
    expect(numbers.z).toBeCloseTo(-CONFIG.ROW_SPACING, 6);
    expect(ball.halfWidth).toBeCloseTo(1.4, 6);
    let last: number = BREAK_SHARP.halfWidth;
    for (let s = 0; s <= BREAK_SHARP.seconds + 0.1; s += 1 / 60) {
      areas.update(sim.o, 1.6, 0, s);
      expect(last - ball.halfWidth).toBeGreaterThan(-1e-9);
      expect(last - ball.halfWidth).toBeLessThan(0.2);
      last = ball.halfWidth;
    }
    expect(last).toBeCloseTo(1.4, 6);
  });

  it("keeps the gate glass dim and lets at most two breaks overlap in the lane at top speed", () => {
    expect(GATE_PANEL_LIGHT).toBeLessThanOrEqual(0.35);
    for (const source of [(frostedGateSpec().glsl as { fragment: string }).fragment, frostedGateSpec().wgsl!.fragment]) expect(source).toContain(`* ${GATE_PANEL_LIGHT.toFixed(2)};`);
    // Blocks live (with a fifth of a second either way) at most until the row after next.
    expect(BLOCK_SECONDS * 1.2).toBeLessThan((2 * CONFIG.ROW_SPACING) / CONFIG.MAX_SPEED);
  });

  it("panels and frames fade over the same distance on both backends", () => {
    const range = `${GATE_FADE.floor.toFixed(2)}, 1.0, smoothstep(${GATE_FADE.from.toFixed(1)}, ${GATE_FADE.full.toFixed(1)}`;
    for (const spec of [frostedGateSpec(), stanchionSpec()]) {
      expect((spec.glsl as { fragment: string }).fragment).toContain(range);
      expect(spec.wgsl?.fragment).toContain(range);
    }
  });
});
