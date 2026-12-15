import { expect, it } from "vitest";
import { stepRunnerFrame, warmRunnerPools } from "../../../examples/ninja-runner-port/warmPools";
import { EVENING_SLOT_MODEL, SLOT_MODEL } from "../../../examples/ninja-runner-port/models";

it("advances ambient emitters, caps a long frame and preserves zero-time pose captures", () => {
  const deltas: number[] = [];
  const app = { step(dt = 0) { deltas.push(dt); } };
  for (const dt of [1 / 60, 0, 1.5, -1]) stepRunnerFrame(app, dt);
  expect(deltas).toEqual([1 / 60, 0, 0.1, 0]);
});

for (const evening of [true, false]) {
  it(`stages the ${evening ? "evening" : "original"} rigs and removes the staging pose before play`, () => {
    const models = evening ? EVENING_SLOT_MODEL : SLOT_MODEL;
    const slots = models.length + 1;
    const enemyModels = models.filter(model => model !== "sage" && model !== "hero");
    const actors = new Set<number>();
    const props = new Set<string>();
    const bursts = new Set<string>();
    let draws = 0;
    const warm = (fail: boolean) => warmRunnerPools({
      step(dt) {
        expect(dt).toBeGreaterThan(0);
        expect(actors.size).toBe(slots);
        for (const id of ["blade-0", "blade-5", "club-6", "club-7", "beam-0", "barrier-0", "pickup-prop-0", "pickup-prop-1"]) expect(props.has(id)).toBe(true);
        expect([...props].filter(id => id.startsWith("club-"))).toEqual(["club-6", "club-7"]);
        const blades = [...props].filter(id => id.startsWith("blade-"));
        expect(blades).toEqual((evening ? [0, 1, 2, 3, 4, 5, 11, 12, 13] : [0, 1, 2, 3, 4, 5]).map(i => `blade-${i}`));
        expect(props.has("spark-burst-0")).toBe(evening);
        expect(bursts.has("ninja-crate-break")).toBe(evening);
        if (fail) throw new Error("draw interrupted");
        draws++;
      }
    }, id => ({
      setVisible(show) { if (show) props.add(id); else props.delete(id); },
      setPosition(x, y, z) { expect([x, y, z].every(Number.isFinite)).toBe(true); }
    }), slots, (slot, show) => { if (show) actors.add(slot); else actors.delete(slot); }, evening, enemyModels, evening ? {
      burst(id) {
        bursts.add(id);
        return { id, alive: true, setPosition() {}, stop(options) { expect(options?.immediate).toBe(true); bursts.delete(id); } };
      }
    } : undefined);
    warm(false);
    expect(draws).toBe(2);
    expect([actors.size, props.size, bursts.size]).toEqual([0, 0, 0]);
    expect(() => warm(true)).toThrow("draw interrupted");
    expect([actors.size, props.size, bursts.size]).toEqual([0, 0, 0]);
  });
}
