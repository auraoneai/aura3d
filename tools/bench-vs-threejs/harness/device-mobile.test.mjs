import assert from "node:assert/strict";
import test from "node:test";
import { measureMobileControl } from "./device-mobile.mjs";

function fixture(selected = false) {
  const frame = { width: 780, height: 1688, index: selected ? 144 : 0, trim: selected };
  const view = { innerWidth: 390, innerHeight: 844, devicePixelRatio: 2,
    visualViewport: { offsetLeft: 0, offsetTop: 6, width: 390, height: 810 } };
  const doc = { defaultView: view, elementFromPoint: () => selector };
  const canvas = { ownerDocument: doc,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight }) };
  const selector = { ownerDocument: doc, isConnected: true, checkVisibility: () => true,
    getAttribute: key => key === "aria-pressed" ? String(selected) : null,
    dataset: { materialId: "trim" }, textContent: selected ? "Gold trim" : "Graphite trim",
    scrollWidth: 120, clientWidth: 120, scrollHeight: 44, clientHeight: 44 };
  const dom = { text: selector.textContent, safe: { left: 0, top: 47, right: 390, bottom: 820 },
    rect: { left: 12, top: 764, right: 132, bottom: 808 },
    label: { left: 28.5, top: 778, right: 113.25, bottom: 794 } };
  return { selector, frame, view, doc, dom, run: () => measureMobileControl(canvas, selector, frame, dom, "trim") };
}

test("B10 retains measured CSS boxes, current label and intersected safe area at native DPR", () => {
  for (const selected of [true, false]) {
    const { run, dom, frame } = fixture(selected);
    const control = run();
    assert.deepEqual(control.safe, { left: 0, top: 47, right: 390, bottom: 816 });
    assert.equal(control.text, dom.text);
    assert.equal(control.frame, frame.index);
    assert.equal(control.dpr, 2);
    assert.deepEqual(control.label, dom.label);
    dom.label.top = 0;
    assert.equal(control.label.top, 778);
  }
});

test("B10 detects clipped text, clipped button, keyboard occlusion and overflow", () => {
  for (const change of [
    f => f.dom.label.right = 132.01,
    f => f.dom.rect.left = -1,
    f => f.dom.safe.bottom = 807,
    f => f.view.visualViewport.height = 650,
    f => f.selector.scrollWidth++
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.run, /clipped/);
  }
});

test("B10 rejects hidden, stale, occluded, malformed and absent DOM observations", () => {
  for (const change of [
    f => f.selector.checkVisibility = () => false,
    f => f.selector.dataset.materialId = "another",
    f => f.frame.trim = !f.frame.trim,
    f => f.dom.text = "stale",
    f => f.doc.elementFromPoint = () => ({}),
    f => f.dom.label.left = Infinity,
    f => delete f.dom.safe
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.run, /B10/);
  }
});

test("B10 resize needs a matching viewport, then measures the new safe edges", () => {
  const { run, frame, view, dom } = fixture(true);
  Object.assign(frame, { width: 1688, height: 780, index: 180 });
  assert.throws(run, /viewport and drawable/);
  Object.assign(view, { innerWidth: 844, innerHeight: 390, visualViewport: null });
  dom.safe = { left: 44, top: 0, right: 800, bottom: 365 };
  dom.rect = { left: 56, top: 309, right: 176, bottom: 353 };
  dom.label = { left: 72, top: 324, right: 152, bottom: 340 };
  assert.deepEqual(run().safe, dom.safe);
});
