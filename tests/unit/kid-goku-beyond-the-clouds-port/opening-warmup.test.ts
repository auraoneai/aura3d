import { expect, it } from "vitest";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { at, type V3 } from "../../../examples/kid-goku-beyond-the-clouds-port/course";
import { warmOpening } from "../../../examples/kid-goku-beyond-the-clouds-port/openingWarmup";

it.each([false, true])("stages the pickup, hazard and VFX pool and restores the title after drawing (failure %s)", (failure) => {
  const title = { position: at(12, 5, 8), target: at(22, 1), fov: 43 };
  let view = title;
  const camera = {
    presented: () => view,
    setPose(next: typeof title, opts: { cut: boolean }) { expect(opts.cut).toBe(true); view = next; }
  };
  const nodes = new Map(["meat-0", "ptera-body-0", "warn-dive-0", "boulder-0", "warn-boulder-1", "sky-coin-15", "sky-cloud", "vfx-log-dust"].map(id => {
    const state = { position: at(318, 2.4), visible: id === "sky-coin-15" };
    return [id, {
      snapshot: () => ({ ...state }),
      setPosition(...position: V3) { state.position = position; },
      setVisible(visible: boolean) { state.visible = visible; }
    }];
  }));
  const states = () => [...nodes.values()].map(node => node.snapshot());
  const initial = states();
  const live = new Set<string>();
  let draws = 0;
  const warm = () => warmOpening(CUMULUS_RIDGE, camera, id => nodes.get(id), kind => {
    live.add(kind);
    return { stop({ immediate }) { if (immediate) live.delete(kind); } };
  }, () => {
    draws++;
    expect(view.position).toEqual(at(0, 0, 5));
    expect(states().every(s => s.visible && s.position[2] > -30)).toBe(true);
    expect(live).toEqual(new Set(["pearl-spark", "landing-dust", "cloud-puff", "speed-lines"]));
    if (failure) throw new Error("frame failed");
  });
  if (failure) expect(warm).toThrow("frame failed");
  else warm();
  expect(draws).toBe(1);
  expect(view).toEqual(title);
  expect(states()).toEqual(initial);
  expect(live.size).toBe(0);
});
