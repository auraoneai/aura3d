import { coupe, slots, loadCar, carControl } from "../B01/fixture.mjs";
import { numeric, radians, reference, shot } from "../B01/studio.mjs";

export const fixture = {
  id: "B10", masks: ["safe-area-edges", "labels", "contact", "selected-material"],
  assets: [{ ...coupe, transform: coupe.transform + ", B10/prepare.mjs 1024px maps + meshopt, pin derivative digest at staging" }],
  dpr: 2, width: 390, height: 844, shadowMapSize: 1024, pickTarget: slots[2]
};

// Input values are defined in CSS pixels. The camera integrates the same gesture
// functions for automation and live pointer events. The pinch span grows by 8/5.
export function gesture(index) {
  const orbit = Math.min(1, index / 60), pinch = Math.max(0, Math.min(1, (index - 60) / 60));
  return { dragX: orbit * 120, span: 100 + pinch * 60, selected: index >= 144 };
}

function replay(index, options, { dragX, span, selected }) {
  const angle = radians(dragX * 0.25);
  const radius = Math.min(8, Math.max(5, 800 / span));
  const width = options.width ?? 780, height = options.height ?? 1688;
  const base = shot(index, { ...options, width, height }, {
    position: [radius * Math.sin(angle), 1.4, radius * Math.cos(angle)], target: [0, 0.63, 0], fov: 42
  });
  return {
    ...base, mobile: true, ambient: 0, background: "#777777", panels: [],
    yaw: 0, trim: selected, radius, selectedId: selected ? fixture.pickTarget : null,
    input: index === 144 ? "pick" : index === 180 && base.resized ? "rotate"
      : index === 200 && base.loop === "reset" ? "background"
      : index === 210 && base.loop === "reset" ? "resume"
      : index < 60 ? "orbit" : index < 120 ? "pinch" : null
  };
}

export function sampleFrame(index, options = {}) {
  return replay(index, options, gesture(index));
}

// Only a presentation event from the device can finish a replay input.
// A draw callback, frame clock or screenshot completion has a different epoch
// or includes unrelated readback costs.
export function bindPresentation(frame, event, presentation, origin) {
  if (presentation?.frame !== frame || presentation.timeOrigin !== origin ||
      !Number.isFinite(origin) || origin <= 0 ||
      !Number.isFinite(presentation.presentedMs) || presentation.presentedMs <= 0 ||
      (frame.input === "pick" && !event.pickId)) throw new Error("B10 missing or stale device presentation");
  const result = { presentedMs: presentation.presentedMs };
  if (frame.input && frame.input !== "background") {
    // The device owns lifecycle and viewport changes outside the JS replay.
    const inputMs = ["rotate", "resume"].includes(frame.input) ? presentation.inputMs : event.inputMs;
    if (!Number.isFinite(inputMs) || inputMs < 0 || inputMs > result.presentedMs) {
      throw new Error("B10 missing or invalid device input timestamp");
    }
    result.inputMs = inputMs;
  }
  if (frame.input === "pick") result.pickId = event.pickId;
  return result;
}

async function mount(options, arm) {
  const { canvas } = options;
  const doc = canvas.ownerDocument;
  const selector = doc.createElement("button");
  selector.type = "button";
  selector.textContent = "Graphite trim";
  selector.dataset.materialId = fixture.pickTarget;
  selector.setAttribute("aria-pressed", "false");
  selector.style.cssText = "position:fixed;left:calc(env(safe-area-inset-left,0px) + 12px);bottom:calc(env(safe-area-inset-bottom,0px) + 12px);min-height:44px;padding:8px 16px;z-index:1;font:700 16px system-ui;color:#191919;background:#f7f7f7;border:1px solid #444;border-radius:6px";
  const abort = new AbortController();
  const listener = { signal: abort.signal };
  const pointers = new Map();
  const live = { dragX: 0, span: 100, selected: false };
  const distance = () => {
    const [a,b] = pointers.values();
    return Math.hypot(b.x - a.x,b.y - a.y);
  };
  const touchAction = canvas.style.touchAction;
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", event => {
    if (pointers.size >= 2) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }, listener);
  canvas.addEventListener("pointermove", event => {
    const point = pointers.get(event.pointerId);
    if (!point) return;
    const oldSpan = pointers.size === 2 ? distance() : null;
    if (oldSpan === null) live.dragX += event.clientX - point.x;
    point.x = event.clientX;
    point.y = event.clientY;
    if (oldSpan > 0) live.span = Math.min(160, Math.max(100, live.span * distance() / oldSpan));
  }, listener);
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(event, e => pointers.delete(e.pointerId), listener);
  }
  let inputMs, pickId;
  selector.addEventListener("click", event => {
    inputMs = event.timeStamp;
    pickId = event.currentTarget.dataset.materialId;
    live.selected = !live.selected;
    selector.setAttribute("aria-pressed", String(live.selected));
    selector.textContent = live.selected ? "Gold trim" : "Graphite trim";
  }, listener);
  // The selector is a DOM overlay. Measure its actual text bounds and the
  // browser's safe viewport in CSS pixels, never substitute mesh IDs for them.
  const safe = doc.createElement("div");
  safe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;inset:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
  doc.body.append(selector, safe);
  // A diagnostic outline lives on the actual env() inset element. Its
  // painted coverage is sampled only in the companion capture. The scored
  // display never includes the outline or the suppressed text.
  const setOverlayPass = async mode => {
    if (options.mobilePass !== "lit" || !["visible", "text-hidden", "safe-edge"].includes(mode)) {
      throw new Error("invalid mobile overlay capture");
    }
    selector.style.color = mode === "text-hidden" ? "transparent" : "#191919";
    safe.style.visibility = mode === "safe-edge" ? "visible" : "hidden";
    safe.style.boxShadow = mode === "safe-edge" ? "inset 0 0 0 4px #ff00ff" : "none";
    safe.style.zIndex = "2";
    await doc.fonts.ready;
    await new Promise(resolve => doc.defaultView.requestAnimationFrame(() => resolve()));
  };
  const measureDom = () => {
    const range = doc.createRange();
    range.selectNodeContents(selector);
    const box = ({ left, top, right, bottom }) => ({ left, top, right, bottom });
    return { safe: box(safe.getBoundingClientRect()), rect: box(selector.getBoundingClientRect()),
      label: box(range.getBoundingClientRect()), text: selector.textContent };
  };
  const cleanup = () => {
    abort.abort();
    safe.remove();
    selector.remove();
    canvas.style.touchAction = touchAction;
    for (const id of pointers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    pointers.clear();
  };
  try {
    const measured = options.mobilePass === "lit" && options.captureAttachments && options.readMobilePresentation;
    const handle = await loadCar({ ...options, measureDom, ...(measured && {
      async captureAttachments(context) {
        const { frame } = context;
        const event = { inputMs, pickId };
        const [capture, presentation] = await Promise.all([
          options.captureAttachments(context), options.readMobilePresentation(context)
        ]);
        return { ...capture, mobilePresentation: bindPresentation(frame, event, presentation, capture.timeOrigin) };
      }
    }) }, (index, opts) => {
      if (measured) {
        inputMs = doc.defaultView.performance.now();
        pickId = undefined;
      }
      if (opts.manual !== true) {
        const { dragX, span, selected } = gesture(index);
        live.dragX = dragX;
        live.span = span;
        if (selected !== live.selected) selector.click();
      }
      const state = replay(index, opts, live);
      // Device drivers own OS visibility transitions. Emit the requested event before draw.
      if (state.input === "background" || state.input === "resume") opts.lifecycle?.(state.input);
      return state;
    }, arm);
    return { ...handle, selector, setOverlayPass, dispose() { try { handle.dispose(); } finally { cleanup(); } } };
  } catch (error) { cleanup(); throw error; }
}

export const loadAura = options => mount(options, "aura");
export const loadComparator = options => mount(options, "three");
export const loadReference = async (options = {}) => reference(options, sampleFrame, frame => ({
  ...carControl(frame), expectedPick: frame.selectedId, shadowMapSize: fixture.shadowMapSize, contactY: 0
}));

// Use measured browser boxes in CSS coordinates, transfer sizes from the cold
// request trace and actual presentation times, including failures and retries.
export function measureGates({ controls, picks, inputToVisibleMs, firstUsefulMs, transfers }) {
  if (!Array.isArray(controls) || !controls.length || !Array.isArray(picks) || !picks.length) throw new Error("missing mobile observations");
  let clippedControls = 0;
  for (const { rect, safe } of controls) {
    for (const bounds of [rect, safe]) {
      if (!bounds || ![bounds.top, bounds.left, bounds.bottom, bounds.right].every(Number.isFinite)
        || bounds.top >= bounds.bottom || bounds.left >= bounds.right) throw new Error("invalid control or safe-area rectangle");
    }
    if (rect.top < safe.top || rect.left < safe.left || rect.bottom > safe.bottom || rect.right > safe.right) clippedControls++;
  }
  const ms = Array.from(numeric(inputToVisibleMs, "latency")).sort((a,b) => a-b);
  const criticalBytes = numeric(transfers, "cold requests").reduce((sum, bytes) => sum + bytes, 0);
  if (!(criticalBytes > 0) || !Number.isFinite(firstUsefulMs) || firstUsefulMs <= 0) throw new Error("missing cold load metrics");
  return {
    clippedControls, pickIdErrors: picks.filter(id => id !== fixture.pickTarget).length,
    inputToVisibleP95Ms: ms[Math.ceil(ms.length * 0.95) - 1], firstUsefulMs, criticalBytes
  };
}
