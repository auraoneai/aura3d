/**
 * Bank Shot pointer gestures: a pure state machine over pointer events, shared by
 * the route (DOM listeners in controls.ts feed it) and the unit tests.
 *
 * Mouse
 *   - left press that stays within HOLD_SLOP_PX for HOLD_MS starts a charge; release strikes;
 *   - left press that moves earlier is an aim drag (dx turns the cue and camera, dy pitches);
 *     Alt while dragging is fine aim;
 *   - Shift + left drag, or right drag, looks round without touching the aim;
 *   - right press (or `cancelCharge()`, the Esc key) during a charge cancels it.
 * Touch
 *   - one finger: aim drag (or look while the LOOK toggle is on). It never charges or strikes:
 *     touch strikes only come from the STRIKE hold button (dragging off it cancels: offControl);
 *   - two fingers: pinch distance zooms, centroid movement looks;
 *   - lifting one of two fingers ends the gesture until every finger is up (no jump).
 * Ball in hand: press/drag places the ghost (`place`), a tap or click confirms (`tap`).
 * `pointercancel` ends everything and cancels any charge.
 */

export const HOLD_SLOP_PX = 6;
export const HOLD_MS = 180;
export const TAP_SLOP_PX = 8;

export type GesturePhase = "aim" | "place" | "view";

export interface GestureContext {
  /** What a one-finger / left drag does now: aim (aiming), place (ball in hand), view (look only). */
  phase(): GesturePhase;
  /** A hold may start charging only when the table allows a strike. */
  canCharge(): boolean;
  /** Touch LOOK toggle. */
  lookMode(): boolean;
}

export interface GestureSink {
  aim(dxPx: number, dyPx: number, fine: boolean): void;
  look(dxPx: number, dyPx: number): void;
  zoom(factor: number): void;
  place(x: number, y: number): void;
  tap(x: number, y: number): void;
  chargeStart(): void;
  chargeRelease(): void;
  chargeCancel(): void;
}

export interface PointerSample {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly t: number;
  readonly pointerType: string;
  readonly button?: number;
  readonly shift?: boolean;
  readonly alt?: boolean;
}

type Mode = "idle" | "pending" | "aim" | "look" | "place" | "charging" | "pinch" | "ended";

interface Contact { id: number; x: number; y: number; x0: number; y0: number; t0: number; moved: boolean; right?: boolean }

export interface GestureMachine {
  down(p: PointerSample): void;
  move(p: PointerSample): void;
  up(p: PointerSample): void;
  cancel(p?: PointerSample): void;
  /** Advance time: a still mouse press turns into a charge after HOLD_MS. */
  tick(t: number): void;
  /** Esc: cancel a pointer charge. Returns true when one was cancelled. */
  cancelCharge(): boolean;
  readonly mode: Mode;
  readonly charging: boolean;
  readonly contacts: number;
}

export function createGestureMachine(ctx: GestureContext, sink: GestureSink): GestureMachine {
  let mode: Mode = "idle";
  let mouse = false;
  const contacts: Contact[] = [];
  let pinchDist = 0, pinchCx = 0, pinchCy = 0;

  const find = (id: number) => contacts.find((c) => c.id === id);
  const reset = () => { contacts.length = 0; mode = "idle"; mouse = false; };
  const startPinch = () => {
    const [a, b] = contacts as [Contact, Contact];
    pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    pinchCx = (a.x + b.x) / 2;
    pinchCy = (a.y + b.y) / 2;
    mode = "pinch";
  };

  const m: GestureMachine = {
    get mode() { return mode; },
    get charging() { return mode === "charging"; },
    get contacts() { return contacts.length; },
    down(p) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const isMouse = p.pointerType === "mouse" || p.pointerType === "pen";
      if (isMouse) {
        if (p.button === 2) {
          if (mode === "charging") { sink.chargeCancel(); mode = "ended"; return; }
          if (contacts.length === 0) {
            contacts.push({ id: p.id, x: p.x, y: p.y, x0: p.x, y0: p.y, t0: p.t, moved: false, right: true });
            mouse = true;
            mode = "look";
          }
          return;
        }
        if (p.button !== undefined && p.button !== 0) return;
        if (contacts.length > 0) return;
        contacts.push({ id: p.id, x: p.x, y: p.y, x0: p.x, y0: p.y, t0: p.t, moved: false });
        mouse = true;
        const phase = ctx.phase();
        if (p.shift) mode = "look";
        else if (phase === "place") { mode = "place"; sink.place(p.x, p.y); }
        else if (phase === "aim") mode = "pending";
        else mode = "look";
        return;
      }
      // touch
      if (mouse) return;
      if (contacts.length >= 2 || mode === "ended") {
        if (mode === "ended" && contacts.length === 0) mode = "idle";
        else return;
      }
      contacts.push({ id: p.id, x: p.x, y: p.y, x0: p.x, y0: p.y, t0: p.t, moved: false });
      if (contacts.length === 2) { startPinch(); return; }
      const phase = ctx.phase();
      if (ctx.lookMode() || phase === "view") mode = "look";
      else if (phase === "place") { mode = "place"; sink.place(p.x, p.y); }
      else mode = "aim";
    },
    move(p) {
      const c = find(p.id);
      if (!c || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const dx = p.x - c.x, dy = p.y - c.y;
      c.x = p.x; c.y = p.y;
      const travel = Math.hypot(p.x - c.x0, p.y - c.y0);
      if (travel > TAP_SLOP_PX) c.moved = true;
      switch (mode) {
        case "pending":
          if (travel > HOLD_SLOP_PX) {
            mode = "aim";
            c.moved = true;
            sink.aim(p.x - c.x0, p.y - c.y0, p.alt === true);
          }
          return;
        case "aim":
          if (!c.moved && travel <= HOLD_SLOP_PX) return; // a touch tap jitter is not a drag
          c.moved = true;
          sink.aim(dx, dy, p.alt === true);
          return;
        case "look":
          sink.look(dx, dy);
          return;
        case "place":
          sink.place(p.x, p.y);
          return;
        case "pinch": {
          if (contacts.length < 2) return;
          const [a, b] = contacts as [Contact, Contact];
          const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
          const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
          const factor = pinchDist / dist;
          if (Math.abs(factor - 1) > 1e-3) sink.zoom(factor);
          if (cx !== pinchCx || cy !== pinchCy) sink.look(cx - pinchCx, cy - pinchCy);
          pinchDist = dist; pinchCx = cx; pinchCy = cy;
          return;
        }
        default:
          return;
      }
    },
    up(p) {
      const c = find(p.id);
      if (!c) return;
      contacts.splice(contacts.indexOf(c), 1);
      const tapped = !c.moved && Math.hypot(p.x - c.x0, p.y - c.y0) <= TAP_SLOP_PX;
      if (mode === "charging") { sink.chargeRelease(); reset(); return; }
      if (mode === "pinch") { mode = contacts.length > 0 ? "ended" : "idle"; if (contacts.length === 0) mouse = false; return; }
      // A tap (no travel) confirms ball in hand or continues after a rack; a quick click while aiming is not a shot.
      if (tapped && !c.right && mode !== "ended") sink.tap(p.x, p.y);
      if (contacts.length === 0) reset();
    },
    cancel() {
      if (mode === "charging") sink.chargeCancel();
      reset();
    },
    tick(t) {
      if (mode !== "pending" || contacts.length !== 1) return;
      const c = contacts[0]!;
      if (t - c.t0 >= HOLD_MS && !c.moved && ctx.phase() === "aim" && ctx.canCharge()) {
        mode = "charging";
        sink.chargeStart();
      }
    },
    cancelCharge() {
      if (mode !== "charging") return false;
      sink.chargeCancel();
      mode = "ended";
      return true;
    }
  };
  return m;
}

// ---- touch STRIKE button: cancel by dragging off it -----------------------------------------------

/** Dragging this far (CSS px) outside the STRIKE button cancels the stroke. */
export const STRIKE_CANCEL_PX = 28;

export interface ControlRect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** True once a touch held on the STRIKE button has been dragged off it (plus a small margin). */
export function offControl(rect: ControlRect, x: number, y: number, margin = STRIKE_CANCEL_PX): boolean {
  return x < rect.left - margin || x > rect.left + rect.width + margin || y < rect.top - margin || y > rect.top + rect.height + margin;
}
