import { expect, it } from "vitest";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { at, type V3 } from "../../../examples/kid-goku-beyond-the-clouds-port/course";
import { warmOpening } from "../../../examples/kid-goku-beyond-the-clouds-port/openingWarmup";

it.each(["none", "draw", "compile"])("keeps the pool live for the decoded sprite draw and restores the title (failure %s)", async (failure) => {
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
  const draws: number[] = [];
  let decoded = false;
  const warm = () => warmOpening(CUMULUS_RIDGE, camera, id => nodes.get(id), kind => {
    live.add(kind);
    return { stop({ immediate }) { if (immediate) live.delete(kind); } };
  }, dt => {
    draws.push(dt);
    expect(decoded).toBe(draws.length === 2);
    expect(view.position).toEqual(at(0, 0, 5));
    expect(states().every(s => s.visible && s.position[2] > -30)).toBe(true);
    expect(live).toEqual(new Set(["pearl-spark", "landing-dust", "cloud-puff", "speed-lines"]));
    if (failure === "draw") throw new Error("frame failed");
  }, async () => {
    expect(live.size).toBe(4);
    if (failure === "compile") throw new Error("compile failed");
    await Promise.resolve();
    decoded = true;
  }, new AbortController().signal);
  if (failure === "none") await warm();
  else await expect(warm()).rejects.toThrow(failure === "draw" ? "frame failed" : "compile failed");
  expect(draws).toEqual(failure === "none" ? [1 / 60, 0] : [1 / 60]);
  expect(view).toEqual(title);
  expect(states()).toEqual(initial);
  expect(live.size).toBe(0);
});

it("never touches the disposed camera or effects after a host unmount during texture decode", async () => {
  const lifetime = new AbortController();
  const view = { position: at(0, 0, 3), target: at(12, 0), fov: 60 };
  const checkLive = () => { expect(lifetime.signal.aborted).toBe(false); };
  await warmOpening(CUMULUS_RIDGE, { presented: () => view, setPose: checkLive }, () => undefined,
    () => ({ stop: checkLive }), checkLive, async () => { lifetime.abort(); }, lifetime.signal);
  expect(lifetime.signal.aborted).toBe(true);
});
