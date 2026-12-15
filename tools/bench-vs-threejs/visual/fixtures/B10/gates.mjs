import { measureGates, sampleFrame } from "./fixture.mjs";

// The replayed companion captures establish the actual DOM bounds and the
// displayed mask. An authored trim toggle is not a pick result. Require a
// device event and a presented trim pixel at the matching reference location.
function selection(sample, reference) {
  if (sample.width !== reference.width || sample.height !== reference.height ||
      sample.ids.length !== sample.width * sample.height || reference.ids.length !== sample.ids.length) {
    throw new Error("B10 unpaired viewport");
  }
  for (let i = 0; i < sample.ids.length; i++) {
    if (sample.ids[i] === 4 && reference.ids[i] === 4) return;
  }
  throw new Error("B10 missing visible trim in paired capture");
}

export function createGateReader(seq) {
  const controls = [], picks = [], inputToVisibleMs = [];
  let firstUsefulMs, criticalBytes, origin, previous = 0, previousBytes = 0;
  return {
    push({ frame, record, sample, reference }) {
      selection(sample, reference);
      const { input, trim } = sampleFrame(frame, seq);
      const control = record.controls?.[0]?.mobileControl;
      if (record.frame !== frame || control?.frame !== frame ||
          control.text !== (trim ? "Gold trim" : "Graphite trim")) throw new Error("B10 stale trim control");

      // Use navigation-relative presentation events from the device. The
      // fixture's timeUs is synthetic and GPU time excludes presentation.
      const { presentedMs, inputMs, pickId } = record.mobilePresentation ?? {};
      const bytes = record.timing?.transferBytes;
      origin ??= record.timeOrigin;
      if (!Number.isFinite(origin) || origin <= 0 || record.timeOrigin !== origin ||
          !Number.isFinite(presentedMs) || presentedMs <= previous ||
          !Number.isSafeInteger(bytes) || bytes < previousBytes) throw new Error("B10 invalid presentation or cold trace");
      if (input && input !== "background") {
        if (!Number.isFinite(inputMs) || inputMs < 0 || inputMs > presentedMs ||
            record.inputAcknowledged !== true) throw new Error("B10 missing input observation");
        inputToVisibleMs.push(presentedMs - inputMs);
      }
      if (input === "pick") {
        if (typeof pickId !== "string" || !pickId.length) throw new Error("B10 missing observed pick ID");
        picks.push(pickId);
      }
      if (firstUsefulMs === undefined && record.visible === true && record.mapsReady === true &&
          record.qualityReady === true && record.inputAcknowledged === true) {
        firstUsefulMs = presentedMs;
        // The probe sums all navigation and resource entries each frame.
        // Freeze that cumulative total once, including retried requests.
        criticalBytes = bytes;
      }
      previous = presentedMs;
      previousBytes = bytes;
      controls.push(control);
    },
    finish() {
      return measureGates({ controls, picks, inputToVisibleMs, firstUsefulMs, transfers: [criticalBytes] });
    }
  };
}
