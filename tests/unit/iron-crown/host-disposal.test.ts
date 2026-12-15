import { expect, it, vi } from "vitest";
import { mountExtraTouchButtons } from "../../../apps/showcase-iron-crown/src/game/touchExtras";
import { mountControlsSheet } from "../../../apps/showcase-iron-crown/src/game/controlsSheet";

class ElementStub extends EventTarget {
  dataset = {};
  style = {};
  classList = { add() {}, remove() {} };
  setAttribute() {}
  appendChild() {}
  remove = vi.fn();
}

it("disconnects the controls sheet and releases a held touch button exactly once when its host closes", () => {
  const lifetime = new AbortController();
  const back = new ElementStub();
  const host = new ElementStub();
  const button = new ElementStub();
  const doc = Object.assign(new EventTarget(), {
    body: new ElementStub(),
    createElement: vi.fn().mockReturnValueOnce(host).mockReturnValue(button),
    getElementById: (id: string) => id === "controls-back" ? back : null
  }) as unknown as Document;
  const onBack = vi.fn();
  mountControlsSheet(doc, { actions: {}, storage: undefined, onChange: vi.fn(), onBack }, lifetime.signal);
  const setAction = vi.fn();
  mountExtraTouchButtons(doc, { setAction }, [
    { id: "pause", action: "pause", label: "Pause", rect: { x: 0, y: 0, w: 1, h: 1 } }
  ], () => true, lifetime.signal);
  back.dispatchEvent(new Event("click"));
  button.dispatchEvent(new Event("touchstart"));
  expect(setAction.mock.calls).toEqual([["pause", true]]);
  lifetime.abort();
  lifetime.abort();
  button.dispatchEvent(new Event("touchstart"));
  back.dispatchEvent(new Event("click"));
  expect(onBack).toHaveBeenCalledOnce();
  expect(setAction.mock.calls).toEqual([["pause", true], ["pause", false]]);
  expect(host.remove).toHaveBeenCalledOnce();
});
