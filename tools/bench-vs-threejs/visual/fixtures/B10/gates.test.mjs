import test from "node:test";
import assert from "node:assert/strict";
import { createGateReader } from "./gates.mjs";
import { bindPresentation, fixture } from "./fixture.mjs";

function capture(frame, presentedMs, inputMs) {
  const rect = { left: 0, top: 0, right: 10, bottom: 10 };
  const mobileControl = { frame, text: frame < 144 ? "Graphite trim" : "Gold trim", rect, safe: rect };
  const plane = () => ({ width: 2, height: 1, ids: Uint32Array.of(4, 2) });
  return { frame, sample: plane(), reference: plane(), record: {
    frame, controls: [{ mobileControl }], timeOrigin: 10000, timing: { transferBytes: 500 + frame },
    visible: true, mapsReady: true, qualityReady: frame > 0, inputAcknowledged: true,
    mobilePresentation: { presentedMs, inputMs, pickId: fixture.pickTarget }
  } };
}

test("B10 measures presentation deltas and cumulative bytes at first useful frame", () => {
  const reader = createGateReader({ loop: "reset" });
  reader.push(capture(0, 200, 120));
  reader.push(capture(1, 250, 210));
  const pick = capture(144, 500, 450);
  pick.record.mobilePresentation.pickId = "paint";
  reader.push(pick);
  reader.push(capture(180, 800, 690));
  reader.push(capture(200, 900));
  reader.push(capture(210, 1200, 1120));
  assert.deepEqual(reader.finish(), { clippedControls: 0, pickIdErrors: 1,
    inputToVisibleP95Ms: 110, firstUsefulMs: 250, criticalBytes: 501 });
});

test("B10 rejects stale, synthetic or missing evidence", () => {
  for (const mutate of [
    c => { delete c.record.mobilePresentation; },
    c => { c.record.mobilePresentation.inputMs = 999; },
    c => { delete c.record.mobilePresentation.pickId; },
    c => { c.reference.ids.reverse(); },
    c => { c.record.controls[0].mobileControl.frame = 143; }
  ]) {
    const c = capture(144, 500, 450);
    mutate(c);
    assert.throws(() => createGateReader({}).push(c), /B10/);
  }
  const reader = createGateReader({});
  reader.push(capture(0, 200, 150));
  assert.throws(() => reader.push(capture(1, 200, 160)), /presentation/);
});

test("B10 binds observed click and OS input to the exact presented frame and clock", () => {
  const frame = { input: "pick" };
  const event = { inputMs: 10, pickId: "actual-click" };
  const raw = { frame, timeOrigin: 100, presentedMs: 30 };
  const read = fields => bindPresentation(frame, event, { ...raw, ...fields }, 100);
  assert.deepEqual(read({}), { ...event, presentedMs: 30 });
  assert.throws(() => read({ timeOrigin: 99 }), /presentation/);
  assert.throws(() => read({ frame: { ...frame } }), /presentation/);
  frame.input = "resume";
  assert.throws(() => read({}), /timestamp/);
  assert.deepEqual(read({ inputMs: 3 }), { inputMs: 3, presentedMs: 30 });
});
