/**
 * Bank Shot DOM controls: binds the pure gesture machine (gestures.ts) to the canvas,
 * adds the slim power meter, the touch fine-aim strip, LOOK toggle and behind-cue
 * button, and the page hygiene that keeps a phone from scrolling or zooming the page
 * while the table is dragged. Everything here is route-local DOM; no 3D.
 */
import { HOLD_MS, createGestureMachine, offControl, type GestureContext, type GestureSink } from "./gestures";
import { SWEET_ZONE } from "./gameplay/cue";

export interface BankControlsHooks extends GestureContext, GestureSink {
  /** Fine-aim strip drag (px), already the slow channel. */
  fineAim(dxPx: number): void;
  recenter(): void;
  /** STRIKE (touch) dragged off: cancel the charge. */
  strikeCancel(): void;
}

export interface BankControls {
  /** Per frame: hold timer and the meter. */
  update(now: number, charge: number, charging: boolean): void;
  /** Esc: cancel a pointer charge. */
  cancelPointerCharge(): boolean;
  readonly lookMode: boolean;
  readonly gestureMode: string;
  /** Canvas client rect (cached per pointerdown/resize) for screen -> NDC. */
  canvasRect(): DOMRect | null;
  dispose(): void;
}

const CSS = `
.bank-meter{position:fixed;right:max(14px,env(safe-area-inset-right,0px));top:50%;width:6px;height:min(38vh,260px);transform:translateY(-50%);border-radius:3px;background:rgba(10,7,4,.55);box-shadow:0 0 0 1px rgba(232,201,131,.35);opacity:0;transition:opacity .12s;pointer-events:none;z-index:45;overflow:hidden}
.bank-meter.on{opacity:1}
.bank-meter i{position:absolute;left:0;right:0;bottom:0;height:100%;transform-origin:50% 100%;transform:scaleY(0);background:linear-gradient(#f0c870,#e8b45a 40%,#b4532c);will-change:transform}
.bank-meter b{position:absolute;left:-3px;right:-3px;border-top:1px solid rgba(255,244,214,.9);border-bottom:1px solid rgba(255,244,214,.9);background:rgba(255,244,214,.16)}
.bank-meter.sweet{box-shadow:0 0 0 1px #fff0c8,0 0 10px rgba(240,200,112,.7)}
.bank-tc{position:fixed;z-index:44;display:none;box-sizing:border-box;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;color:#f2ead9;font:700 10px/1 "A3G Suisse Works","Suisse Works",Georgia,serif;letter-spacing:.14em;background:rgba(20,14,8,.72);border:1.5px solid rgba(212,169,79,.7);box-shadow:0 2px 10px rgba(0,0,0,.5)}
.bank-touch .bank-tc{display:flex;align-items:center;justify-content:center}
.bank-strip{left:12px;bottom:calc(24px + env(safe-area-inset-bottom,0px));width:min(46vw,210px);height:48px;border-radius:24px;background:repeating-linear-gradient(90deg,rgba(232,201,131,.28) 0 1px,transparent 1px 12px),rgba(20,14,8,.72)}
.bank-strip::after{content:"\\2039  FINE AIM  \\203A";white-space:pre;color:#e8c983}
.bank-btn{width:48px;height:48px;border-radius:50%;bottom:calc(84px + env(safe-area-inset-bottom,0px))}
.bank-look{left:12px}
.bank-behind{left:68px}
.bank-look.on{background:rgba(212,169,79,.85);color:#1a0f08}
`;

export function mountBankControls(canvas: HTMLCanvasElement, hooks: BankControlsHooks): BankControls {
  const doc = canvas.ownerDocument;
  const disposers: (() => void)[] = [];
  const on = <K extends string>(el: EventTarget, type: K, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
    el.addEventListener(type, fn, opts);
    disposers.push(() => el.removeEventListener(type, fn, opts));
  };

  const style = doc.createElement("style");
  style.textContent = CSS;
  doc.head.appendChild(style);
  disposers.push(() => style.remove());

  // ---- page hygiene -------------------------------------------------------------------------
  canvas.style.touchAction = "none";
  canvas.style.userSelect = "none";
  (canvas.style as unknown as Record<string, string>).webkitUserSelect = "none";
  (canvas.style as unknown as Record<string, string>).webkitTouchCallout = "none";
  on(canvas, "contextmenu", (e) => e.preventDefault());
  // iOS Safari page pinch (gesture* events) and double-tap zoom; multi-touch page moves.
  for (const type of ["gesturestart", "gesturechange", "gestureend"]) on(doc, type, (e) => e.preventDefault(), { passive: false });
  on(doc, "touchmove", (e) => {
    const t = e as TouchEvent;
    if (t.touches.length > 1 || t.target === canvas) t.preventDefault();
  }, { passive: false });
  let lastTouchEnd = 0;
  on(canvas, "touchend", (e) => {
    const now = e.timeStamp;
    if (now - lastTouchEnd < 320) e.preventDefault();
    lastTouchEnd = now;
  }, { passive: false });
  on(canvas, "dblclick", (e) => e.preventDefault());
  on(canvas, "wheel", (e) => {
    const w = e as WheelEvent;
    w.preventDefault();
    const dy = w.deltaMode === 1 ? w.deltaY * 16 : w.deltaMode === 2 ? w.deltaY * 400 : w.deltaY;
    // ctrlKey wheel = trackpad pinch: steeper.
    hooks.zoom(Math.exp(Math.max(-200, Math.min(200, dy)) * (w.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });

  // ---- gestures on the canvas ---------------------------------------------------------------
  let rect: DOMRect | null = null;
  const measure = () => { rect = canvas.getBoundingClientRect(); };
  on(window, "resize", measure);
  let look = false;
  const machine = createGestureMachine(
    { phase: hooks.phase, canCharge: hooks.canCharge, lookMode: () => look },
    hooks
  );
  const sample = (e: PointerEvent) => ({ id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, pointerType: e.pointerType || "mouse", button: e.button, shift: e.shiftKey, alt: e.altKey });
  on(canvas, "pointerdown", (raw) => {
    const e = raw as PointerEvent;
    measure();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
    if (e.pointerType === "mouse") e.preventDefault();
    machine.down(sample(e));
  });
  on(canvas, "pointermove", (raw) => {
    const e = raw as PointerEvent;
    // Coalesced high-rate samples are summed by the deltas, so the last one per event is enough.
    machine.move(sample(e));
  });
  const end = (raw: Event) => {
    const e = raw as PointerEvent;
    machine.up(sample(e));
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  on(canvas, "pointerup", end);
  on(canvas, "pointercancel", () => machine.cancel());
  on(canvas, "lostpointercapture", (raw) => {
    const e = raw as PointerEvent;
    if (machine.contacts > 0 && e.pointerType !== "mouse") machine.up(sample(e));
  });
  on(window, "blur", () => machine.cancel());

  // ---- power meter --------------------------------------------------------------------------
  const meter = doc.createElement("div");
  meter.className = "bank-meter";
  meter.setAttribute("aria-hidden", "true");
  const fill = doc.createElement("i");
  const sweet = doc.createElement("b");
  sweet.style.bottom = `${SWEET_ZONE[0] * 100}%`;
  sweet.style.height = `${(SWEET_ZONE[1] - SWEET_ZONE[0]) * 100}%`;
  meter.append(fill, sweet);
  doc.body.appendChild(meter);
  disposers.push(() => meter.remove());

  // ---- touch extras: fine-aim strip, LOOK toggle, behind-cue ---------------------------------
  const strip = doc.createElement("div");
  strip.className = "bank-tc bank-strip";
  strip.setAttribute("role", "slider");
  strip.setAttribute("aria-label", "fine aim");
  const lookBtn = doc.createElement("button");
  lookBtn.type = "button";
  lookBtn.className = "bank-tc bank-btn bank-look";
  lookBtn.textContent = "LOOK";
  lookBtn.setAttribute("aria-pressed", "false");
  const behindBtn = doc.createElement("button");
  behindBtn.type = "button";
  behindBtn.className = "bank-tc bank-btn bank-behind";
  behindBtn.textContent = "CUE";
  behindBtn.setAttribute("aria-label", "camera behind the cue");
  doc.body.append(strip, lookBtn, behindBtn);
  disposers.push(() => { strip.remove(); lookBtn.remove(); behindBtn.remove(); });
  let stripId: number | null = null, stripX = 0;
  on(strip, "pointerdown", (raw) => {
    const e = raw as PointerEvent;
    e.preventDefault();
    stripId = e.pointerId; stripX = e.clientX;
    try { strip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  on(strip, "pointermove", (raw) => {
    const e = raw as PointerEvent;
    if (e.pointerId !== stripId) return;
    hooks.fineAim(e.clientX - stripX);
    stripX = e.clientX;
  });
  const stripEnd = (raw: Event) => { if ((raw as PointerEvent).pointerId === stripId) stripId = null; };
  on(strip, "pointerup", stripEnd);
  on(strip, "pointercancel", stripEnd);
  on(lookBtn, "click", () => {
    look = !look;
    lookBtn.classList.toggle("on", look);
    lookBtn.setAttribute("aria-pressed", String(look));
  });
  on(behindBtn, "click", () => {
    if (look) { look = false; lookBtn.classList.remove("on"); lookBtn.setAttribute("aria-pressed", "false"); }
    hooks.recenter();
  });

  // ---- STRIKE (engine touch preset button): drag off to cancel ------------------------------
  let strikeEl: HTMLElement | null = null;
  let strikeRect: DOMRect | null = null;
  let strikeCancelled = false;
  const bindStrike = () => {
    if (strikeEl) return;
    strikeEl = doc.querySelector<HTMLElement>('.a3g-tc[data-control="charge"]');
    if (!strikeEl) return;
    const el = strikeEl;
    on(el, "touchstart", () => { strikeRect = el.getBoundingClientRect(); strikeCancelled = false; el.classList.remove("bank-cancelled"); }, { passive: true });
    on(el, "touchmove", (raw) => {
      const t = (raw as TouchEvent).changedTouches[0];
      if (!t || !strikeRect || strikeCancelled) return;
      if (offControl(strikeRect, t.clientX, t.clientY)) {
        strikeCancelled = true;
        el.classList.add("bank-cancelled");
        hooks.strikeCancel();
      }
    }, { passive: true });
  };

  let lastFill = -1;
  let lastOn = false;
  let lastSweet = false;
  return {
    get lookMode() { return look; },
    get gestureMode() { return machine.mode; },
    canvasRect: () => rect ?? (measure(), rect),
    cancelPointerCharge: () => machine.cancelCharge(),
    update(now, charge, charging) {
      machine.tick(now);
      bindStrike();
      const show = charging;
      if (show !== lastOn) { meter.classList.toggle("on", show); lastOn = show; }
      const q = Math.round(charge * 200) / 200;
      if (q !== lastFill) { fill.style.transform = `scaleY(${q})`; lastFill = q; }
      const inSweet = charging && charge >= SWEET_ZONE[0] && charge <= SWEET_ZONE[1];
      if (inSweet !== lastSweet) { meter.classList.toggle("sweet", inSweet); lastSweet = inSweet; }
    },
    dispose() { for (const d of disposers.splice(0).reverse()) d(); }
  };
}

export { HOLD_MS };
